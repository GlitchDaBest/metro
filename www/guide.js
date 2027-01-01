import { $, alertTitle, badge, buzz, dist, esc, freshGps, hush, icon, lineName, mins, native, notify, speak, startGps, store, time, toast } from './core.js';
import { api } from './data.js';
import { rode } from './stats.js';

/* Guidage pas à pas. Le GPS prime quand il est précis ; sous terre on suit l'horaire. */
let delegated = false; // vrai si le service Android se charge des alertes de descente
let g = null; let lock = null; let lastCheck = 0;
const hooks = { change() {} };
export const guide = { get active() { return g; }, hooks };
const save = () => store.set('guide', g);

export function startGuide(journey, dest) {
  g = { j: journey, dest, i: 0, since: Date.now(), alarmed: null, said: null, voice: store.get('voice', true), offer: null, warned: journey.alerts.map((a) => a.id), first: { duration: journey.duration, sections: journey.sections.filter((s) => s.line).map((s) => ({ line: s.line })) } };
  lastCheck = Date.now(); startGps(); keepAwake(); save(); render();
  native?.askNotifications(); background();
}
export function resumeGuide() {
  const old = store.get('guide');
  if (old && Date.now() < old.j.arrival + 10 * 60e3) { g = old; startGps(); keepAwake(); render(); background(); return true; }
  store.set('guide', null); return false;
}
export function stopGuide(done) {
  if (done && g?.first) rode(g.first);
  g = null; save(); lock?.release().catch(() => {}); lock = null; native?.stopRide(); $('#guide').hidden = true; document.body.classList.remove('guiding');
  if (done) toast('Vous êtes arrivé. Bonne journée !');
  hooks.change();
}
/** Confie les descentes au service Android : l'alerte part même écran éteint. */
function background() {
  if (!native || !g) return;
  const rides = g.j.sections.slice(g.i).filter((s) => s.line && s.stops?.length > 1).map((s) => { const p = s.stops[s.stops.length - 2]; return { line: lineName(s.line), stop: s.to.name, lat: s.to.lat, lon: s.to.lon, prevLat: p.lat, prevLon: p.lon, prevAt: p.at, departure: s.departure, arrival: s.arrival, stops: s.stops.length }; });
  delegated = native.startRide(JSON.stringify({ dest: g.dest.name, arrival: g.j.arrival, voice: g.voice, rides }));
}
async function keepAwake() { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* refusé */ } }
document.addEventListener('visibilitychange', () => { if (g && !document.hidden) keepAwake(); });

function say(key, text) {
  if (!g || g.said === key) return;
  g.said = key; save();
  if (g.voice && !document.hidden) speak(text);
}
/** Ce que reçoit le proche. L'application n'envoie rien elle-même : le voyageur choisit la messagerie. */
export const etaText = (j, dest, again) => `${again ? 'Mise à jour : j’arrive' : 'J’arrive'} à ${dest.name} vers ${time(j.arrival)}${again ? '' : ` (${j.sections.filter((s) => s.line).map((s) => lineName(s.line)).join(', ') || (j.sections.some((s) => s.type === 'bike') ? 'à vélo' : 'à pied')})`}.`;
export async function shareText(text) { try { if (native) native.share(text); else if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Message copié.'); } return true; } catch { return false; } }
const moved = () => !!g.shared && Math.abs(g.j.arrival - g.shared) >= 5 * 60e3;
export function guideAct(a) {
  if (!g) return;
  if (a === 'next') move(1); else if (a === 'prev') move(-1);
  else if (a === 'voice') { g.voice = !g.voice; store.set('voice', g.voice); if (!g.voice) hush(); background(); }
  else if (a === 'share') { shareText(etaText(g.j, g.dest, !!g.shared)); g.shared = g.j.arrival; }
  else if (a === 'unshare') g.shared = null;
  else if (a === 'stop') return stopGuide();
  else if (a === 'accept' && g.offer) { g.j = g.offer; g.i = 0; g.offer = null; g.said = g.alarmed = null; g.since = Date.now(); hooks.change(); background(); }
  else if (a === 'refuse') { g.offer = null; g.refusedUntil = Date.now() + 5 * 60e3; }
  save(); render();
}
function move(n) {
  g.i += n; g.since = Date.now(); g.alarmed = null;
  if (g.i >= g.j.sections.length) return stopGuide(true);
  g.i = Math.max(0, g.i); hooks.change(); background();
}

/** Nombre d'arrêts restants : par GPS si on est près du tracé, sinon par l'heure. */
export function remainingStops(section, pos, now) {
  const st = section.stops || []; if (st.length < 2) return null;
  if (pos) {
    let best = 0; st.forEach((s, i) => { if (dist(s, pos) < dist(st[best], pos)) best = i; });
    if (dist(st[best], pos) < 700) return st.length - 1 - best;
  }
  return st.filter((s, i) => i && s.at > now).length;
}
function tick() {
  if (!g) return;
  const s = g.j.sections[g.i]; const now = Date.now(); const pos = freshGps();
  if (now - g.since > 8000) { // évite les sauts en cascade
    if (s.type === 'transit') {
      const reached = pos && s.to.lat && dist(pos, s.to) < 150;
      if ((reached && now > s.departure) || (!pos && now > s.arrival + 20e3)) move(1);
    } else if ((s.type === 'walk' || s.type === 'bike') && s.to) {
      if (pos ? dist(pos, s.to) < 45 : now > s.arrival + 30e3 && g.i < g.j.sections.length - 1) move(1);
    } else if (now > s.arrival) move(1);
  }
  if (!g) return;
  if (now - lastCheck > 60e3 && !document.hidden) { lastCheck = now; recheck(); }
  render();
}
setInterval(tick, 1000);

const lineSeq = (sections) => sections.filter((s) => s.line).map((s) => s.line.id).join('>');
/** Toutes les minutes : nouveaux horaires, nouvelles perturbations, itinéraire plus rapide. */
async function recheck() {
  const cur = g; const rest = g.j.sections.slice(g.i); const pos = freshGps(300);
  if (!rest.some((s) => s.line)) return;
  try {
    const aboard = rest[0].type === 'transit';
    const from = aboard ? rest[0].to : pos || rest[0].from;
    const list = await api('journeys', { fromLat: from.lat, fromLon: from.lon, fromName: from.name, toLat: cur.dest.lat, toLon: cur.dest.lon, toName: cur.dest.name, at: aboard ? rest[0].arrival : Date.now(), ...store.get('tripParams', {}), ...(!rest.some((s) => s.type === 'bike') && { bike: '' }) }); // vélo déjà rendu ou garé
    if (g !== cur || cur.j.sections[cur.i] !== rest[0]) return;
    const pending = aboard ? rest.slice(1) : rest;
    const next = pending.find((s) => s.line);
    const same = next && list.filter((j) => lineSeq(j.sections) === lineSeq(pending)).map((j) => ({ j, d: j.sections.find((s) => s.line).departure })).filter((x) => next.departure < Date.now() || Math.abs(x.d - next.departure) < 8 * 60e3).sort((a, b) => Math.abs(a.d - next.departure) - Math.abs(b.d - next.departure))[0];
    if (same && Math.abs(same.j.arrival - cur.j.arrival) > 30e3) {
      const late = Math.round((same.j.arrival - cur.j.arrival) / 60e3);
      cur.j = { ...cur.j, ...same.j, sections: aboard ? [rest[0], ...same.j.sections] : same.j.sections }; cur.i = 0; cur.since = Date.now();
      if (late >= 2) toast(`Horaires mis à jour : arrivée à ${time(cur.j.arrival)}.`);
      hooks.change(); background();
    }
    const best = list.find((j) => j.recommended) || list[0];
    const gain = best ? cur.j.arrival - best.arrival : 0;
    if (!aboard && gain >= 4 * 60e3 && Date.now() > (cur.refusedUntil || 0) && !cur.offer) {
      cur.offer = best; say(`offer${best.arrival}`, `Un itinéraire plus rapide est disponible. Vous gagnez ${Math.round(gain / 60e3)} minutes.`);
    }
    for (const a of (same?.j.alerts || [])) if (!cur.warned.includes(a.id)) { cur.warned.push(a.id); toast(alertTitle(a)); buzz(200); }
    save();
  } catch { /* on garde le dernier horaire connu */ }
}

function render() {
  const el = $('#guide');
  if (!g) { el.hidden = true; return; }
  document.body.classList.add('guiding'); el.hidden = false;
  const s = g.j.sections[g.i]; const now = Date.now(); const pos = freshGps();
  const nextRide = g.j.sections.slice(g.i + (s.line ? 1 : 0)).find((x) => x.line);
  let title; let sub; let lead; let alarm = false;
  if (s.type === 'transit') {
    const left = remainingStops(s, pos, now); const wait = s.departure - now;
    if (wait > 0 && !(pos && dist(pos, s.from) > 500)) {
      title = `Prenez ${esc(lineName(s.line))} vers ${esc(s.direction)}`; sub = `Départ ${time(s.departure)} de ${esc(s.from.name)}${s.platform ? `, voie ${esc(s.platform)}` : ''}`;
      lead = `<span class="screen big">${wait < 60e3 ? '&lt;1' : Math.floor(wait / 60e3)}<small>min</small></span>`;
      say(`board${g.i}${s.from.name}`, `Prenez ${lineName(s.line)}, direction ${s.direction}.`);
    } else {
      alarm = left != null ? left <= 1 : s.arrival - now < 90e3;
      title = alarm ? `Descendez à ${esc(s.to.name)}` : `Restez à bord jusqu’à ${esc(s.to.name)}`;
      sub = alarm ? 'C’est le prochain arrêt' : `Arrivée ${time(s.arrival)}${pos ? '' : ', suivi d’après l’horaire'}`;
      lead = left != null ? `<span class="screen big">${left}<small>arrêt${left > 1 ? 's' : ''}</small></span>` : badge(s.line);
      const key = `off${g.i}${s.to.name}`;
      if (alarm && g.alarmed !== key) { g.alarmed = key; if (!delegated) { buzz(800); notify('Descendez au prochain arrêt', s.to.name); say(key, `Descendez au prochain arrêt : ${s.to.name}.`); } }
    }
  } else if (s.type === 'wait') { title = 'Attendez votre correspondance'; sub = nextRide ? `${esc(lineName(nextRide.line))} à ${time(nextRide.departure)}` : ''; lead = icon('delay'); }
  else {
    const to = s.to?.name || g.dest.name; const go = s.type === 'bike' ? 'Pédalez' : 'Marchez'; title = `${go} jusqu’à ${esc(to)}`;
    const m = pos && s.to?.lat ? dist(pos, s.to) * 1.25 : null;
    sub = m != null ? `Encore ${m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`}` : `Environ ${mins(s.duration)}`;
    if (nextRide) sub += `, puis ${esc(lineName(nextRide.line))} à ${time(nextRide.departure)}`;
    lead = icon(s.type); say(`walk${g.i}${to}`, `${go} jusqu’à ${to}.`);
  }
  const html = `<div class="now"><div>${lead}</div><div><h1>${title}</h1><p>${sub}</p></div></div>
    ${g.offer ? `<div class="offer"><span style="flex:1">Plus rapide : arrivée ${time(g.offer.arrival)} au lieu de ${time(g.j.arrival)}</span><button data-guide="refuse">Garder</button><button data-guide="accept">Changer</button></div>` : ''}
    ${moved() && !g.offer ? `<div class="offer"><span style="flex:1">Arrivée décalée à ${time(g.j.arrival)}</span><button data-guide="unshare">Ignorer</button><button data-guide="share">Prévenir</button></div>` : ''}
    <div class="bar"><button class="eta" data-guide="share" aria-label="Partager mon heure d’arrivée : ${time(g.j.arrival)}"><span>Arrivée</span><b>${time(g.j.arrival)}</b>${icon('share')}</button>
    <button data-guide="prev" aria-label="Étape précédente"${g.i ? '' : ' disabled style="opacity:.4"'}>${icon('prev')}</button><button data-guide="next" aria-label="Étape suivante">${icon('next')}</button>
    <button data-guide="voice" aria-label="${g.voice ? 'Couper la voix' : 'Activer la voix'}">${icon(g.voice ? 'voice' : 'mute')}</button><button data-guide="stop">Arrêter</button></div>`;
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
  el.classList.toggle('alarm', alarm);
}

