import { $, ago, alertTitle, badge, buzz, day, dist, dot, esc, gps, icon, inFrance, lineName, localHour, meters, mins, MODES, native, notify, serviceDate, setPlace, startGps, store, tickWaits, time, toast, waitHtml } from './core.js';
import { api, departuresFrom, directionsOf, forgetAlerts, idfLines, lastOf, lineById, nearParis, planOptions, setLines } from './data.js';
import { discover, keep, loadDirectory, loadTables, refreshData, saved, syncedAt, tidyDays } from './sync.js';
import { forget, LATE, observe, summary } from './stats.js';
import { linesOf, netKey, network, networkByKey, networks, plainText } from './networks.js';
import { connect, publish, REPORT_TYPES, vote } from './reports.js';
import { CHATELET, drawLines, drawReports, drawStops, fit, focus, follow, mapPrefs, onBike, onVehicle, recenter, setMapPref, track } from './map.js';
import { etaText, guide, guideAct, resumeGuide, shareText, startGuide } from './guide.js';

const view = $('#view');
const state = { known: new Map(), reports: [], disruptions: [], disruptionsError: null, nearby: [], modes: new Set(), home: null, trip: { from: null, to: null, when: 'now', at: '', avoid: [], wheelchair: false, lessWalking: false, bike: '', ...store.get('tripOptions', {}) }, journeys: null };
const favs = { home: null, work: null, stops: [], lines: [], nets: [], ...store.get('favs', {}) };
const alarm = { on: false, at: '07:30', days: [1, 2, 3, 4, 5], ...store.get('alarm', {}) };
/* Le widget et l'alerte du matin tournent sans l'interface : Android garde sa propre copie des favoris. */
const commutes = store.get('commutes', []); // trajets réguliers : « Partez maintenant »
let lasts = store.get('lasts', []).filter((x) => x.at > Date.now()); // rappels de dernier départ, pour une soirée
const spotOf = (p) => p && { name: p.name, lat: p.lat, lon: p.lon };
const placeName = (p) => (favs.home && dist(favs.home, p) < 50 ? 'Domicile' : favs.work && dist(favs.work, p) < 50 ? 'Travail' : p.name);
const named = (c) => ({ ...c, from: { ...c.from, name: placeName(c.from) }, to: { ...c.to, name: placeName(c.to) } });
const shareFavs = () => native?.setFavorites(JSON.stringify({ stops: favs.stops.map(({ id, name }) => ({ id, name })), lines: favs.lines.filter((l) => l.stop).map((l) => ({ id: l.id, code: l.code, name: lineName(l), stop: l.stop })), alarm, commutes: commutes.map(named), lasts, places: { home: spotOf(favs.home), work: spotOf(favs.work) } }));
const saveFavs = () => { store.set('favs', favs); shareFavs(); saveDays(); };
const followed = () => new Set(favs.lines.map((l) => l.id));
/* Hors ligne : la journée en cours et la suivante de chaque arrêt favori restent sur le téléphone. */
const dayKey = (stop, date) => `jour-${stop}-${date}`;
async function saveDays() {
  const dates = [serviceDate(), serviceDate(1)]; const stops = favs.stops.slice(0, 10); await tidyDays(new Set(stops.flatMap((s) => dates.map((d) => dayKey(s.id, d)))));
  if (navigator.onLine === false || navigator.connection?.saveData) return;
  for (const s of stops) for (const date of dates) { const old = await saved(dayKey(s.id, date)); if (old && Date.now() - old.seen < 20 * 3600e3) continue; try { await api('day', { stop: s.id, date }).then((b) => keep(dayKey(s.id, date), { ...b, rows: b.rows.map((r) => [...r.slice(0, 4), '', r[5]]) })); } catch { return; } }
}
const savedDay = async (stop, date = serviceDate()) => saved(dayKey(stop, date));
const offlineNote = (b) => `<p class="delay" style="margin:6px 0 10px"><b>Hors ligne</b> : horaires prévus, enregistrés ${ago(b.seen)}.</p>`;
const IDF = { id: 'idf', logo: 'idf.webp', name: 'Île-de-France Mobilités', region: 'Île-de-France', city: 'Paris', key: 'ile de france mobilites paris idf ratp transilien rer metro' };
const favNets = () => favs.nets.map((f) => (f.id === netKey(IDF) ? IDF : networkByKey(f.id))).filter(Boolean);
const here = () => state.home || CHATELET;

/* ---------- Panneau ---------- */
const sheet = $('#sheet'); const grip = $('#grip');
const snaps = () => { const h = innerHeight - $('#tabs').offsetHeight; return [Math.round(h * 0.24), Math.round(h * 0.52), h - (guide.active ? $('#guide').offsetHeight + 8 : 70)]; };
let snap = 1;
function setSheet(i, px) {
  snap = i; const h = px ?? snaps()[i];
  document.documentElement.style.setProperty('--shown', `${h}px`); document.body.classList.toggle('full', px == null && i === 2);
}
{
  let start = null;
  grip.addEventListener('pointerdown', (e) => { start = { y: e.clientY, h: sheet.offsetHeight, moved: false }; grip.setPointerCapture(e.pointerId); sheet.classList.add('drag'); });
  grip.addEventListener('pointermove', (e) => { if (!start) return; const d = start.y - e.clientY; if (Math.abs(d) > 4) start.moved = true; const [lo, , hi] = snaps(); setSheet(snap, Math.min(hi, Math.max(lo * 0.6, start.h + d))); });
  const end = () => {
    if (!start) return; const moved = start.moved; start = null; sheet.classList.remove('drag');
    const h = sheet.offsetHeight; const s = snaps();
    if (moved) { grip.dataset.moved = 1; setSheet(s.reduce((b, x, i) => (Math.abs(x - h) < Math.abs(s[b] - h) ? i : b), 0)); } else setSheet(snap);
  };
  grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
  grip.addEventListener('click', () => { if (grip.dataset.moved) { delete grip.dataset.moved; return; } setSheet((snap + 1) % 3); });
}
addEventListener('resize', () => setSheet(snap));

/* ---------- Navigation : le bouton retour du téléphone fonctionne ---------- */
let current = null; let token = 0; let timer = null;
function go(name, params = {}, { replace = false } = {}) {
  history[replace ? 'replaceState' : 'pushState']({ name, params, depth: replace ? history.state?.depth || 0 : (history.state?.depth || 0) + 1 }, '');
  show(name, params);
}
addEventListener('popstate', (e) => { if ($('#dialog').open) $('#dialog').close(); show(e.state?.name || 'around', e.state?.params || {}); });
const back = (fallback = 'around') => (history.state?.depth ? history.back() : go(fallback, {}, { replace: true }));
const TAB = { around: 'around', stop: 'around', trip: 'trip', journey: 'trip', traffic: 'traffic', nets: 'nets', net: 'nets', favs: 'favs', updates: 'favs', times: 'around', stats: 'favs', commute: 'favs' };
function show(name, params) {
  current = { name, params }; const t = ++token; clearInterval(timer);
  for (const b of document.querySelectorAll('#tabs button')) b.toggleAttribute('aria-current', b.dataset.tab === TAB[name]);
  view.scrollTop = 0; quick(); notices();
  VIEWS[name](params, () => t === token);
}
/** Rafraîchit la vue courante tant qu'elle est affichée et que l'écran est allumé. */
function every(ms, live, fn) { clearInterval(timer); timer = setInterval(() => { if (!live()) return; if (!document.hidden) fn(); }, ms); }
const skeleton = (n = 4) => '<div class="skel"></div>'.repeat(n);
const failure = (msg) => `<div class="empty">${esc(msg)}<br><button class="btn alt" data-act="retry">Réessayer</button></div>`;
const heading = (html, right = '') => `<div class="head"><button class="icon" data-act="back" aria-label="Retour">${icon('back')}</button><div class="grow">${html}</div>${right}</div>`;
const starBtn = (kind, on) => `<button class="icon${on ? ' on' : ''}" data-act="fav" data-kind="${kind}" aria-pressed="${on}" aria-label="${on ? 'Retirer des favoris' : 'Ajouter aux favoris'}">${icon('star')}</button>`;

/** Choix de direction : rangé par sens quand la ligne a plusieurs branches, et le terminus départage deux destinations de même nom. */
function wayOptions(list, on) {
  const one = (v) => `<option value="${esc(v.trip)}"${v.trip === on ? ' selected' : ''}>${esc(v.destination)}${v.end && list.some((x) => x !== v && x.destination.toLowerCase() === v.destination.toLowerCase()) ? ` (${esc(v.end)})` : ''}</option>`;
  const dirs = [...new Set(list.map((v) => v.dir))].sort(); if (dirs.length !== 2 || list.length < 3) return list.map(one).join('');
  return dirs.map((d, i) => `<optgroup label="${i ? 'Retour' : 'Aller'}">${list.filter((v) => v.dir === d).map(one).join('')}</optgroup>`).join('');
}

/* ---------- Départs ---------- */
function groupDepartures(deps) {
  const groups = new Map();
  for (const d of deps) {
    if (d.at < Date.now() - 30e3 && !d.atStop) continue;
    const k = `${d.line.id}|${d.destination}`; (groups.get(k) || groups.set(k, []).get(k)).push(d);
  }
  return [...groups.values()];
}
const ORDER = Object.keys(MODES);
function depRows(deps, stopId, max = Infinity, last = null) {
  const groups = groupDepartures(deps).filter((g) => !state.modes.size || current.name !== 'around' || state.modes.has(g[0].line.mode))
    .sort((a, b) => ORDER.indexOf(a[0].line.mode) - ORDER.indexOf(b[0].line.mode) || a[0].line.code.localeCompare(b[0].line.code, 'fr', { numeric: true }) || a[0].at - b[0].at);
  const lines = new Map(); for (const g of groups.slice(0, max)) { const k = g[0].line.id; (lines.get(k) || lines.set(k, []).get(k)).push(g); }
  return [...lines.values()].map((list) => `<div class="dep">${badge(list[0][0].line)}<div>${list.map(direction).join('')}</div></div>`).join('');
  function direction(g) {
    const d = g[0]; const alert = worst(d.line.id); const extra = [];
    if (d.delay > 1) extra.push(`<span class="late">retard ${d.delay} min</span>`);
    if (d.platform) extra.push(`voie ${esc(d.platform)}`);
    if (d.cancelled) extra.push('<span class="blocking">prochain supprimé</span>');
    if (d.mission) extra.push(esc(d.mission));
    if (alert) extra.push(`<span class="${alert.severity}">${alert.severity === 'blocking' ? 'interruption signalée' : 'perturbé'}</span>`);
    if (!d.realtime) extra.push('horaire théorique');
    const end = last?.get(`${d.line.id}|${d.destination}`); if (end) extra.push(g.length === 1 || end.trip === d.trip ? '<span class="late">dernier départ</span>' : `dernier à ${time(end.at)}`);
    return `<button class="row" data-act="line" data-id="${esc(d.line.id)}" data-trip="${esc(g.find((x) => !x.cancelled)?.trip || '')}" data-stop="${esc(stopId || '')}" aria-label="${esc(lineName(d.line))} vers ${esc(d.destination || d.line.name)}"><span class="grow"><strong>${esc(d.destination || d.line.name)}</strong><span class="soft">${extra.join(', ')}</span></span><span class="waits">${g.slice(0, 2).map((x) => waitHtml(x.at, x)).join('')}</span></button>`;
  }
}
const RANK = { blocking: 2, delay: 1, info: 0 };
const alertsFor = (id) => state.disruptions.filter((d) => d.lines.some((l) => l.id === id)).sort((a, b) => RANK[b.severity] - RANK[a.severity]);
const worst = (id) => alertsFor(id).find((d) => d.severity !== 'info' && !d.stopsOnly);
/** État résumé d'une ligne : [classe, texte] */
const lineState = (id) => (worst(id) ? [worst(id).severity, 'Trafic perturbé'] : state.disruptionsError ? ['info', 'Info trafic indisponible'] : alertsFor(id).some((d) => d.stopsOnly) ? ['delay', 'Certains arrêts ne sont pas desservis'] : ['good', 'Aucune perturbation signalée']);
const disruptionHtml = (d, open) => `<details${open ? ' open' : ''}><summary><span class="badges">${d.lines.slice(0, 3).map((l) => badge(l)).join('')}</span><span class="grow ${d.severity}">${esc(d.title)}</span></summary><p>${esc(d.text || 'Pas de détail communiqué.')}${d.updated ? `\n<span class="soft">Mis à jour ${ago(d.updated)}${d.works ? ', travaux' : ''}</span>` : ''}</p></details>`;
const reportRow = (r) => `<div class="row">${dot(r.type)}<span class="grow"><strong>${esc(REPORT_TYPES[r.type].label)}</strong><span class="soft">${[r.line && esc(lineName(r.line)), r.stop && esc(r.stop.name), ago(r.at), r.up ? `confirmé ${r.up} fois` : ''].filter(Boolean).join(', ')}</span></span><span class="vote"><button data-act="vote" data-id="${r.id}" data-yes="1">Confirmer</button><button data-act="vote" data-id="${r.id}">Terminé</button></span></div>`;
const reportsHtml = (filter, title = 'Signalé par les voyageurs') => { const l = state.reports.filter(filter); return l.length ? `<h2>${title}</h2>${l.map(reportRow).join('')}` : ''; };

/* ---------- Écrans ---------- */
const VIEWS = {
  async around(_, live) {
    let count = 0; const showGps = () => { const el = $('#gpsinfo'); if (el && live()) { el.hidden = !count; el.textContent = `${count} véhicule${count > 1 ? 's' : ''} en GPS direct sur la carte`; } };
    setSheet(1); drawLines([]);
    const load = async (first) => {
      const p = here(); let stops; setPlace(p);
      if (first) { view.innerHTML = chips() + skeleton(5); focus(p); track({ filter: state.modes, status: (x) => { count = x.gps; showGps(); } }); }
      try { stops = await api('nearby', { lat: p.lat, lon: p.lon }); } catch (e) { if (live() && first) { const b = (await Promise.all(favs.stops.map((s) => savedDay(s.id)))).filter(Boolean); if (live()) view.innerHTML = b.length ? offlineNote(b[0]) + b.map((x) => `<section><button class="stophead" data-act="stop" data-id="${esc(x.stop)}"><span class="clip">${esc(x.name)}</span></button>${depRows(departuresFrom(x).departures, x.stop, 6)}</section>`).join('') + '<div class="btns"><button class="btn alt" data-act="retry">Réessayer</button></div>' : failure(e.message); } return; }
      if (!live()) return; for (const s of stops) observe(s.departures, followed());
      state.nearby = stops;
      const shown = stops.map((s) => [s, depRows(s.departures, s.id, 8)]).filter(([, rows]) => rows).slice(0, 12);
      drawStops(shown.map(([s]) => s), (s) => go('stop', { id: s.id }));
      view.innerHTML = `${chips()}<p class="soft gpsdot" id="gpsinfo" hidden></p>` + (shown.map(([s, rows]) => `<section><button class="stophead" data-act="stop" data-id="${esc(s.id)}"><span class="clip">${esc(s.name)}</span><span class="soft foot">${icon('walk')}${mins(s.distance)}</span></button>${rows}</section>`).join('')
        || `<p class="empty">Aucun passage ${state.modes.size ? 'de ce type ' : ''}prévu près d’ici.${state.modes.size ? '' : ' Cherchez une adresse ou un arrêt en haut de l’écran.'}</p>`);
      tickWaits(); showGps();
    };
    await load(true); if (live()) every(30e3, live, () => load(false));
  },

  async stop({ id }, live) {
    setSheet(1); view.innerHTML = heading('<h1>Arrêt</h1>') + skeleton(5); let last = null; let board = null;
    // En soirée, on affiche l'heure du dernier départ de chaque ligne
    const evening = () => { const h = localHour(Date.now()); return h >= 20 || h < 4; };
    const load = async (first) => {
      let r; board = null; try { r = await api('departures', { stop: id }); } catch (e) { board = await savedDay(id); if (!live() || (!first && !board)) return; if (!board) { view.innerHTML = heading('<h1>Arrêt</h1>') + failure(e.message); return; } r = departuresFrom(board); }
      if (!live()) return; observe(r.departures, followed());
      const s = r.stop; current.stop = s; current.lines = s.lines; for (const x of s.lines) state.known.set(x.id, x);
      if (first) { drawLines([]); drawStops([s], () => {}); setPlace(s); focus(s, 15.4); track({ lines: s.lines }); }
      view.innerHTML = `${heading(`<h1>${esc(s.name)}</h1><p class="soft">${[s.city, state.home && meters(dist(state.home, s))].filter(Boolean).map(esc).join(', ')}</p>`, starBtn('stop', favs.stops.some((x) => x.id === s.id)))}
        ${board ? offlineNote(board) : '<div class="btns"><button class="btn" data-act="to">Y aller</button><button class="btn alt" data-act="from">Partir d’ici</button></div>'}
        <div class="btns"><button class="btn alt" data-act="times" data-stop="${esc(id)}">${icon('clock')}Horaires et derniers départs</button></div>
        ${depRows(r.departures, s.id, Infinity, last) || '<p class="empty">Aucun passage prévu pour le moment. Le service est peut-être terminé.</p>'}
        ${state.disruptions.filter((d) => d.stops.includes(s.id)).map((d) => disruptionHtml(d)).join('')}
        ${reportsHtml((x) => x.stop?.id === s.id)}`;
      tickWaits(); if (first && !board && evening()) api('day', { stop: id }).then((b) => { last = lastOf(b); if (live()) load(false); }).catch(() => {});
    };
    await load(true); if (live()) every(30e3, live, () => load(false));
  },

  async line({ id, trip, stop }, live) {
    setSheet(1); view.innerHTML = heading('<h1>Ligne</h1>') + skeleton(6); drawStops([], () => {});
    let r; try { r = await api('line', { id, trip, stop }); } catch (e) { if (live()) view.innerHTML = heading('<h1>Ligne</h1>') + failure(e.message); return; }
    if (!live()) return;
    const l = { ...r.line, stop: r.stop }; current.line = l; state.known.set(l.id, l); current.lines = [l]; let around = null; let { run } = r;
    if (!run) { track(); drawLines([]); }
    else { setPlace(run.stops[0]); drawLines([{ color: l.color, path: run.path }]); fit(run.path); track({ line: l, run, status: (x) => { around = x; setTimeout(() => draw()); } }); }
    const draw = () => {
      if (!live() || document.activeElement?.id === 'dir') return;
      const now = Date.now(); const next = run ? run.stops.findIndex((x) => (x.dep ?? x.at) >= now) : -1;
      const where = !run ? 'Aucun passage prévu prochainement. Cette ligne est peut-être saisonnière, scolaire ou sur réservation.' : run.cancelled ? 'Ce passage est supprimé.' : next < 0 ? 'Ce véhicule est arrivé à son terminus.' : next === 0 ? `Départ de ${esc(run.stops[0].name)}${day(run.stops[0].dep) ? ` ${day(run.stops[0].dep)}` : ''} à ${time(run.stops[0].dep)}` : `Prochain arrêt : ${esc(run.stops[next].name)} à ${time(run.stops[next].at)}`;
      const late = run && next >= 0 ? Math.round((run.stops[next].at - (run.stops[next].aimed ?? run.stops[next].at)) / 60e3) : 0;
      view.innerHTML = `${heading(`<div class="badges" style="margin-bottom:6px">${badge(l)}</div><h1>${run ? `Vers ${esc(run.destination)}` : esc(lineName(l))}</h1>`, starBtn('line', favs.lines.some((x) => x.id === l.id)))}
        <p><b>${where}</b>${late > 1 ? ` <span class="late">retard ${late} min</span>` : ''}</p>
        <p class="soft">${run ? `${around?.followed && now - around.followed < 180e3 ? '<span class="gpsdot"></span>Position GPS en direct' : run.realtime ? 'Position estimée d’après les heures en temps réel' : 'Horaires théoriques, pas de temps réel pour ce passage'}${around?.error ? `. ${esc(around.error)}` : around?.zoom ? '. Zoomez sur la carte pour voir les autres véhicules' : ''}` : ''}</p>
        <div class="btns"><button class="btn" data-act="times" data-stop="${esc(r.stop || '')}" data-line="${esc(l.id)}">${icon('clock')}Horaires</button><button class="btn alt" data-act="report">Signaler</button></div>
        <p class="${lineState(l.id)[0]}"><b>${lineState(l.id)[1]}</b></p>
        ${alertsFor(l.id).map((d) => disruptionHtml(d)).join('')}${reportsHtml((x) => x.line?.id === l.id)}
        ${r.variants.length > 1 ? `<label class="lab">Direction<select class="field" id="dir">${wayOptions(r.variants, r.run?.id)}</select></label>` : ''}
        ${run ? `<h2>Arrêts</h2><ul class="line-list" style="--c:${esc(l.color)}">${run.stops.map((x, i) => `<li${next < 0 || i < next ? ' class="past"' : ''}><button data-act="stop" data-id="${esc(x.id)}"><span>${x.cancelled ? `<s>${esc(x.name)}</s>` : esc(x.name)}</span>${x.cancelled ? '<span class="blocking">non desservi</span>' : i === next ? `<em>${time(x.at)}</em>` : `<span>${time(x.at)}</span>`}</button></li>`).join('')}</ul>` : ''}`;
    };
    current.redraw = draw; draw();
    if (run) api('opposite', { id, run, variants: r.variants }).then((more) => { if (live() && more.length) { r.variants.push(...more); draw(); } }).catch(() => {});
    if (run) every(30e3, live, async () => { try { const x = await api('trip', { id: run.id }); if (live()) { run = x; draw(); } } catch { draw(); } });
  },

  search({ pick = 'any' }, live) {
    setSheet(2);
    const title = { home: 'Adresse du domicile', work: 'Adresse du travail', from: 'Départ', to: 'Destination', cfrom: 'Départ du trajet régulier', cto: 'Destination du trajet régulier', any: 'Adresse, arrêt ou ligne' }[pick];
    view.innerHTML = `${heading(`<input class="field" type="search" id="q" placeholder="${title}" aria-label="${title}" autocomplete="off" enterkeyhint="search">`)}<div id="results"></div>`;
    const box = $('#results'); const input = $('#q'); let n = 0; let wait;
    const items = []; const row = (it, sub, lead) => { items.push(it); return `<button class="row" data-act="pick" data-i="${items.length - 1}">${lead || dot('pin', true)}<span class="grow"><strong>${esc(it.name)}</strong><span class="soft">${esc(sub)}</span></span></button>`; };
    current.items = items; current.pick = pick;
    const idle = () => {
      items.length = 0;
      box.innerHTML = (pick === 'from' || pick === 'to' ? row({ type: 'here', name: 'Ma position' }, 'GPS') : '')
        + [favs.home && row(favs.home, 'Domicile'), favs.work && row(favs.work, 'Travail')].filter(Boolean).join('')
        + store.get('recent', []).map((x) => row(x, x.type === 'stop' ? 'Arrêt récent' : 'Lieu récent')).join('') || '<p class="empty">Tapez un arrêt, une adresse, une ligne ou un réseau. Exemples : « Rennes C3 », « BreizhGo ».</p>';
    };
    input.addEventListener('input', () => {
      clearTimeout(wait); const q = input.value.trim(); const mine = ++n;
      if (!q) { idle(); return; }
      wait = setTimeout(async () => {
        try {
          const r = await api('search', { q, ...(state.home && { lat: state.home.lat, lon: state.home.lon }) }); if (!live() || mine !== n) return;
          items.length = 0;
          box.innerHTML = (pick === 'any' ? r.nets.map((x) => row({ type: 'net', id: x.id, name: x.name }, netInfo(x), netLogo(x))).join('') + r.lines.map((l) => row({ type: 'line', id: l.id, name: lineName(l), stop: l.stops?.[0] }, [l.net?.name, l.name].filter(Boolean).join(', '), badge(l))).join('') : '')
            + r.places.map((p) => row(p, `${p.type === 'stop' ? 'Arrêt' : 'Adresse ou lieu'}, ${meters(dist(here(), p))}`)).join('') || `<p class="empty">Rien trouvé pour « ${esc(q)} ». Vérifiez l’orthographe ou ajoutez la ville.</p>`;
        } catch (e) { if (live() && mine === n) box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
      }, 280);
    });
    idle(); input.focus();
  },

  trip(_, live) {
    setSheet(state.trip.to ? 2 : 1); const t = state.trip; drawStops([], () => {}); track({ line: {} });
    const nameOf = (x) => (x ? esc(x.name) : null);
    view.innerHTML = `<div class="ends"><button class="row" data-act="search" data-pick="from"><span>De</span><strong class="grow">${nameOf(t.from) || 'Ma position'}</strong></button><button class="row" data-act="search" data-pick="to"><span>À</span><strong class="grow">${nameOf(t.to) || '<span class="soft">Choisir une destination</span>'}</strong></button><button class="icon swap" data-act="swap" aria-label="Inverser départ et arrivée">${icon('swap')}</button></div>
      <div class="chips" style="margin-top:12px">${[['now', 'Maintenant'], ['dep', 'Partir à'], ['arr', 'Arriver avant']].map(([k, v]) => `<button class="chip" aria-pressed="${t.when === k}" data-act="when" data-k="${k}">${v}</button>`).join('')}</div>
      ${t.when !== 'now' ? `<label class="lab">Date et heure<input class="field" type="datetime-local" id="when" value="${esc(t.at)}"></label>` : ''}
      <details><summary class="soft">Options${t.avoid.length || t.wheelchair || t.lessWalking || t.bike ? ` (${t.avoid.length + t.wheelchair + t.lessWalking + !!t.bike})` : ''}</summary>
      <div class="chips"><button class="chip" aria-pressed="${t.lessWalking}" data-act="opt" data-k="lessWalking">Moins de marche</button><button class="chip" aria-pressed="${t.wheelchair}" data-act="opt" data-k="wheelchair">Accès fauteuil</button></div>
      <p class="soft" style="margin:10px 0 4px;padding:0">À vélo</p><div class="chips">${[['rental', 'Libre-service'], ['own', 'Mon vélo']].map(([k, v]) => `<button class="chip" aria-pressed="${t.bike === k}" data-act="bike" data-k="${k}">${icon('bike')}${v}</button>`).join('')}</div>
      <p class="soft" style="margin:10px 0 4px;padding:0">Éviter</p><div class="chips" style="margin-bottom:10px">${[['metro', 'Métro'], ['train', 'RER et train'], ['tram', 'Tram'], ['bus', 'Bus'], ['car', 'Car'], ['boat', 'Bateau']].map(([k, v]) => `<button class="chip" aria-pressed="${t.avoid.includes(k)}" data-act="avoid" data-k="${k}">${v}</button>`).join('')}</div></details><div id="results"></div>`;
    $('#when')?.addEventListener('change', (e) => { t.at = e.target.value; compute(live); });
    if (t.to) compute(live);
    else {
      drawLines([]);
      const quick = [favs.home && ['home', 'Domicile', favs.home], favs.work && ['work', 'Travail', favs.work]].filter(Boolean);
      $('#results').innerHTML = quick.length ? quick.map(([k, n, p]) => `<button class="row" data-act="quick" data-k="${k}"><span class="grow"><strong>${n}</strong><span class="soft">${esc(p.name)}</span></span></button>`).join('') : '<p class="empty">Choisissez une destination : les trajets tiennent compte des perturbations et des signalements en cours.</p>';
    }
  },

  journey({ i }, live) {
    const j = state.journeys?.[i]; if (!j) { go('trip', {}, { replace: true }); return; }
    setSheet(1); view.innerHTML = `${heading(`<h1>${time(j.departure)} – ${time(j.arrival)}</h1><p class="soft">${day(j.departure) ? `${day(j.departure)}, ` : ''}${mins(j.duration)}${j.walking ? `, ${mins(j.walking)} à pied` : ''}${j.biking ? `, ${mins(j.biking)} à vélo` : ''}</p>`)}
      <div class="btns">${guide.active ? '' : '<button class="btn" data-act="start">Démarrer</button>'}<button class="btn alt" data-act="share">Partager l’arrivée</button></div>
      ${j.alerts.map((a) => `<p class="${a.severity}" style="margin-bottom:8px">${esc(alertTitle(a))}${a.kind === 'rider' ? ' (voyageurs)' : ''}</p>`).join('')}
      ${ribbon(j)}<div style="margin-top:20px">${stepsHtml(j)}</div>`;
    drawJourney(j); track({ lines: j.sections.filter((s) => s.line).map((s) => s.line) });
    current.lines = j.sections.filter((s) => s.line).map((s) => s.line);
    void live;
  },

  traffic(_, live) {
    setSheet(2);
    const draw = () => {
      if (!live()) return; const fav = new Set(favs.lines.map((l) => l.id));
      const list = state.disruptions.filter((d) => !state.modes.size || d.lines.some((l) => state.modes.has(l.mode))).sort((a, b) => b.lines.some((l) => fav.has(l.id)) - a.lines.some((l) => fav.has(l.id)) || RANK[b.severity] - RANK[a.severity] || Math.min(...a.lines.map((l) => ORDER.indexOf(l.mode))) - Math.min(...b.lines.map((l) => ORDER.indexOf(l.mode))) || a.works - b.works);
      const open = new Set([...view.querySelectorAll('details[open] summary')].map((x) => x.textContent));
      const block = (sev, title) => { const l = list.filter((d) => (d.stopsOnly ? 'stops' : d.severity) === sev); return l.length ? `<h2>${title} (${l.length})</h2>${l.slice(0, 60).map((d) => disruptionHtml(d)).join('')}` : ''; };
      view.innerHTML = `<h1 style="margin-bottom:12px">Trafic</h1>${chips()}${reportsHtml((r) => !state.modes.size || state.modes.has(r.line?.mode), 'Les voyageurs signalent')}
        ${state.disruptionsError ? failure(state.disruptionsError) : block('blocking', 'Interruptions') + block('delay', 'Perturbations') + block('stops', 'Arrêts et ascenseurs') + block('info', 'À savoir') || `<p class="empty">${loadDisruptions.swept ? 'Aucune perturbation en cours sur ces modes.' : 'Recherche des perturbations…'}</p>`}
        <p class="soft" style="margin-top:16px">${state.home && !nearParis(state.home) ? 'Lignes autour de vous et des arrêts que vous avez consultés.' : 'Métro, RER, trains et trams, plus les bus et cars des arrêts que vous avez consultés.'}</p>`;
      for (const s of view.querySelectorAll('summary')) if (open.has(s.textContent)) s.parentElement.open = true;
    };
    current.redraw = draw; draw(); loadDisruptions(true);
  },

  nets(_, live) {
    setSheet(2); drawStops([], () => {}); view.innerHTML = `<h1 style="margin-bottom:10px">Réseaux</h1><input class="field" type="search" id="nq" placeholder="Réseau, ville ou région" aria-label="Chercher un réseau" autocomplete="off"><div id="results"></div>`;
    const box = $('#results'); const input = $('#nq'); input.value = state.netQuery || '';
    const draw = () => {
      if (!live()) return; const all = networks(here()); const words = plainText(input.value).split(/[^a-z0-9]+/).filter(Boolean); state.netQuery = input.value;
      const row = (n) => `<button class="row" data-act="net" data-id="${esc(n.id)}">${netLogo(n)}<span class="grow"><strong>${esc(n.name)}</strong><span class="soft">${esc(netInfo(n))}</span></span></button>`;
      const hits = [IDF, ...all].filter((n) => words.every((w) => n.key.includes(w)));
      if (!all.length) { box.innerHTML = '<p class="empty">Chargement de l’annuaire…</p>'; return; }
      if (words.length) { box.innerHTML = hits.slice(0, 80).map(row).join('') || '<p class="empty">Aucun réseau à ce nom. Essayez une ville ou une région.</p>'; return; }
      const regions = Map.groupBy ? Map.groupBy(hits, (n) => n.region || 'Autres') : hits.reduce((m, n) => m.set(n.region || 'Autres', [...(m.get(n.region || 'Autres') || []), n]), new Map());
      const mine = favNets();
      box.innerHTML = `${mine.length ? `<h2>Mes réseaux</h2>${mine.map(row).join('')}` : ''}<h2>Près de vous</h2>${(nearParis(here()) ? [IDF] : []).concat(all.filter((n) => n.region !== 'National').slice(0, 5)).map(row).join('')}<h2>Par région</h2>${[...regions].sort((a, b) => (b[0] === 'National') - (a[0] === 'National') || a[0].localeCompare(b[0], 'fr')).map(([r, l]) => `<details class="region"><summary>${esc(r)} (${l.length})</summary>${l.sort((a, b) => a.name.localeCompare(b.name, 'fr')).map(row).join('')}</details>`).join('')}`;
    };
    input.addEventListener('input', draw); draw(); if (!networks(here()).length) directory.then(draw);
  },

  async net({ id }, live) {
    setSheet(1); drawStops([], () => {}); drawLines([]); await directory; if (!live()) return;
    const n = id === 'idf' ? { ...IDF, city: '', ...CHATELET } : network(id); const lines = id === 'idf' ? idfLines() : linesOf(id);
    if (!n) { view.innerHTML = heading('<h1>Réseau</h1>') + failure('Ce réseau n’est plus dans l’annuaire.'); return; }
    current.net = id === 'idf' ? IDF : n; setPlace(n); if (n.region !== 'National') focus(n, 12); track();
    view.innerHTML = `${heading(`<h1>${esc(n.name)}</h1><p class="soft">${esc(netInfo({ ...n, count: lines.length }))}</p>`, netLogo(n, true) + starBtn('net', favs.nets.some((x) => x.id === netKey(current.net))))}${lines.length > 12 ? '<input class="field" type="search" id="lq" placeholder="Numéro ou destination" aria-label="Chercher une ligne" autocomplete="off">' : ''}<div id="results"></div>`;
    const draw = () => {
      const w = plainText($('#lq')?.value || '').split(/\s+/).filter(Boolean); const l = lines.filter((x) => w.every((k) => plainText(`${lineName(x)} ${x.name}`).includes(k)));
      $('#results').innerHTML = l.slice(0, 100).map((x) => `<button class="row" data-act="line" data-id="${esc(x.id)}" data-stop="${esc(x.stops?.[0] || '')}">${badge(x)}<span class="grow"><strong class="clip">${esc(x.name || lineName(x))}</strong></span></button>`).join('') + (l.length > 100 ? `<p class="soft">${l.length - 100} autres lignes : précisez la recherche.</p>` : '') || '<p class="empty">Aucune ligne trouvée.</p>';
    };
    $('#lq')?.addEventListener('input', draw); draw();
    // L'API complète l'annuaire : une ligne ouverte hier apparaît ici sans mise à jour de l'application
    if (id !== 'idf' && n.region !== 'National') { const before = lines.length; await discover(n).catch(() => 0); if (live() && lines.length > before) { draw(); toast(`${lines.length - before} ligne${lines.length - before > 1 ? 's' : ''} ajoutée${lines.length - before > 1 ? 's' : ''} depuis l’API.`); } }
  },

  favs(_, live) {
    setSheet(2); void live;
    const place = (k, n) => `<div class="row"><button class="grow" data-act="${favs[k] ? 'quick' : 'search'}" data-k="${k}" data-pick="${k}"><strong>${n}</strong><span class="soft clip">${favs[k] ? esc(favs[k].name) : 'Ajouter une adresse'}</span></button>${favs[k] ? `<button class="btn alt" data-act="search" data-pick="${k}">Modifier</button>` : ''}</div>`;
    view.innerHTML = `<div class="head"><h1 class="grow">Favoris</h1><button class="btn alt small" data-act="updates">Mises à jour${state.update?.state === 'available' ? '<i class="new" aria-label="nouvelle version disponible"></i>' : ''}</button></div>${place('home', 'Domicile')}${place('work', 'Travail')}
      <h2>Trajets réguliers</h2>${commutes.map(named).map((c) => `<div class="row"><button class="grow" data-act="commute" data-id="${esc(c.id)}"><strong>${esc(c.from.name)} → ${esc(c.to.name)}</strong><span class="soft">${c.arr ? 'Arriver avant' : 'Partir après'} ${esc(c.at)}, ${daysText(c.days)}</span></button><button data-act="commuteon" data-id="${esc(c.id)}" role="switch" aria-checked="${c.on}" aria-label="Alerte de départ"><i class="switch"></i></button></div>`).join('') || '<p class="soft">Enregistrez un trajet du quotidien : votre téléphone vous dit quand partir, retards compris.</p>'}<div class="btns"><button class="btn alt" data-act="commute">Ajouter un trajet</button></div>
      <h2>Lignes</h2>${favs.lines.map((l) => `<button class="row" data-act="line" data-id="${esc(l.id)}" data-stop="${esc(l.stop || '')}">${badge(l)}<span class="grow"><strong>${esc(lineName(l))}</strong><span class="${lineState(l.id)[0]}">${esc(worst(l.id)?.title || lineState(l.id)[1])}</span></span></button>`).join('') || '<p class="soft">Ouvrez une ligne et touchez l’étoile pour être alerté de ses perturbations.</p>'}
      <h2>Arrêts</h2>${favs.stops.map((s) => `<button class="row" data-act="stop" data-id="${esc(s.id)}"><span class="grow"><strong>${esc(s.name)}</strong></span></button>`).join('') || '<p class="soft">Ouvrez un arrêt et touchez l’étoile pour le retrouver ici.</p>'}
      <h2>Réseaux</h2>${favNets().map((n) => `<button class="row" data-act="net" data-id="${esc(n.id)}">${netLogo(n)}<span class="grow"><strong>${esc(n.name)}</strong><span class="soft">${esc(netInfo(n))}</span></span></button>`).join('') || '<p class="soft">Ouvrez un réseau et touchez l’étoile pour l’épingler en haut de la liste.</p>'}
      <button class="row" data-act="stats" style="margin-top:16px"><span class="grow"><strong>Ponctualité de mes lignes</strong><span class="soft">Les retards que vous avez réellement rencontrés.</span></span><span class="link">Voir</span></button>
      ${native?.setFavorites ? alarmHtml() : ''}
      <p class="soft" style="margin-top:24px"><button class="link" data-act="welcome">Revoir la présentation</button></p>
      <p class="soft" style="margin-top:10px">Données : <a href="https://transitous.org/sources">Transitous</a>, transport.data.gouv.fr (GPS), Île-de-France Mobilités, IGN, OpenStreetMap. Les signalements passent par le canal public ntfy.sh.</p>`;
    current.redraw = () => VIEWS.favs(_, live);
  },

  /** Fiche horaire d'une ligne à un arrêt, ou premiers et derniers départs de toutes ses lignes. */
  async times({ stop, line, date = serviceDate(), dir }, live) {
    setSheet(2); drawStops([], () => {}); const l = line && (lineById(line) || favs.lines.find((x) => x.id === line) || state.known.get(line)); const title = l ? `<div class="badges" style="margin-bottom:6px">${badge(l)}</div><h1>Horaires</h1>` : '<h1>Premiers et derniers départs</h1>';
    const dates = [...Array(7)].map((_, i) => serviceDate(i)); const label = (d, i) => (i ? (i === 1 ? 'Demain' : new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })) : 'Aujourd’hui');
    const top = (name) => `${heading(`${title}<p class="soft">${esc(name)}</p>`)}<div class="chips">${dates.map((d, i) => `<button class="chip" aria-pressed="${d === date}" data-act="time" data-date="${d}">${label(d, i)}</button>`).join('')}</div>`;
    view.innerHTML = top('') + skeleton(6); let board; let dirs; let note = ''; let stops = (line && state.timeStops?.line === line && state.timeStops.list) || [];
    try {
      if (l && !stop) stop = (await api('line', { id: line }).catch(() => ({}))).stop;
      if (l) { ({ board, dirs } = await api('timetable', { stop, line: l, date })); ({ stop } = board); } else board = await api('day', { stop, date });
    } catch (e) { board = stop && await savedDay(stop, date); if (!live()) return; if (!board) { view.innerHTML = top('') + failure(e.message); return; } note = offlineNote(board); if (l) dirs = directionsOf(board, l.id); }
    if (!live()) return; if (l && !stops.some((s) => s.id === stop)) stops = [{ id: stop, name: board.name }, ...stops.filter((s) => s.name !== board.name)];
    const draw = () => {
      const now = Date.now();
      if (!l) {
        for (const x of board.lines) state.known.set(x.id, x);
        current.lasts = new Map(); const all = board.lines.map((x) => ({ x, d: directionsOf(board, x.id) })).sort((a, b) => ORDER.indexOf(a.x.mode) - ORDER.indexOf(b.x.mode) || a.x.code.localeCompare(b.x.code, 'fr', { numeric: true }));
        view.innerHTML = top(board.name) + note + (all.map(({ x, d }) => `<div class="dep">${badge(x)}<div>${d.map((v) => {
          const ok = v.rows.filter((r) => !r.cancelled); if (!ok.length) return ''; const end = ok.at(-1); const key = `${x.id}|${v.dir}|${date}`; const on = lasts.some((y) => y.key === key);
          current.lasts.set(key, { key, stop, name: board.name, line: lineName(x), to: end.to, at: end.at, trip: end.trip });
          return `<div class="row"><button class="grow" data-act="times" data-stop="${esc(stop)}" data-line="${esc(x.id)}"><strong>${esc(v.ends[0].name)}</strong><span class="soft">premier ${time(ok[0].at)}${end.to !== v.ends[0].name ? `, le dernier va à ${esc(end.to)}` : ''}</span></button><span class="endtime${end.at < now ? ' past' : ''}">${time(end.at)}</span>${native?.setFavorites && end.at - 31 * 60e3 > now ? `<button class="icon${on ? ' on' : ''}" style="margin-top:0" data-act="last" data-key="${esc(key)}" aria-pressed="${on}" aria-label="Me prévenir 30 minutes avant le dernier départ">${icon('bell')}</button>` : ''}</div>`;
        }).join('')}</div></div>`).join('') || '<p class="empty">Aucun passage ce jour-là.</p>'); return;
      }
      const v = dirs.find((x) => x.dir === (current.params.dir ?? dir)) || dirs[0]; const next = v?.rows.find((r) => r.at >= now && !r.cancelled); const hours = new Map(); for (const r of v?.rows || []) { const h = time(r.at).slice(0, 2); (hours.get(h) || hours.set(h, []).get(h)).push(r); }
      const ran = (v?.rows || []).filter((r) => !r.cancelled);
      view.innerHTML = `${top(board.name)}${note}${stops.length > 1 ? `<label class="lab">Arrêt<select class="field" id="tstop">${stops.map((s) => `<option value="${esc(s.id)}"${s.id === stop ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
        ${dirs.length ? `<div class="ways" role="group" aria-label="Sens">${dirs.map((x) => `<button aria-pressed="${x === v}" data-act="time" data-dir="${esc(x.dir)}"><small>${dirs.length === 2 ? (x === dirs[0] ? 'Aller' : 'Retour') : 'Sens'}</small>${esc(x.ends[0].name)}</button>`).join('')}</div>` : ''}
        ${v?.at && v.at !== board.name ? `<p style="margin:10px 0 0"><b>Dans ce sens, l’arrêt est ${esc(v.at)}.</b></p>` : ''}
        ${ran.length ? `<p class="soft" style="margin:10px 0">Premier ${time(ran[0].at)}, dernier ${time(ran.at(-1).at)}, ${ran.length} passage${ran.length > 1 ? 's' : ''}. Touchez une heure pour voir tous les arrêts du parcours.</p>
        <div class="sheet-hours" style="--c:${esc(l.color)}">${[...hours].map(([h, list]) => `<div><b>${h}<small> h</small></b><span>${list.map((r) => `<button data-act="line" data-id="${esc(l.id)}" data-trip="${esc(r.trip)}" data-stop="${esc(v.stop || stop)}" class="${r === next ? 'next' : r.at < now ? 'past' : ''}"${r.trip ? '' : ' disabled'} aria-label="${time(r.at)}${r.cancelled ? ', supprimé' : ''}, vers ${esc(r.to)}">${r.cancelled ? `<s>${time(r.at).slice(-2)}</s>` : time(r.at).slice(-2)}${r.mark ? `<sup>${r.mark}</sup>` : ''}</button>`).join('')}</span></div>`).join('')}</div>
        ${v.ends.length > 1 ? `<p class="soft" style="margin-top:12px">${v.ends.slice(1, 27).map((e) => `<b>${e.mark}</b> : vers ${esc(e.name)}`).join('<br>')}</p>` : ''}${dirs.length === 1 ? '<p class="soft" style="margin-top:12px">À cet arrêt, un seul sens est desservi ce jour-là. Changez d’arrêt pour voir l’autre.</p>' : ''}` : '<p class="empty">Cette ligne ne passe pas à cet arrêt ce jour-là.</p>'}`;
    };
    current.redraw = draw; draw();
    if (l && !note && stops.length < 2) { const r = await api('line', { id: line, stop }).catch(() => null); if (live() && r?.run) { const list = r.run.stops.filter((s) => s.id).map(({ id, name }) => ({ id, name })); state.timeStops = { line, list }; const same = list.find((s) => s.id === stop || s.name === board.name); stops = same ? list.map((s) => (s === same ? { ...s, id: stop } : s)) : [{ id: stop, name: board.name }, ...list]; draw(); } }
  },

  /** Trajet régulier : réglages de « Partez maintenant ». */
  commute(_, live) {
    setSheet(2); void live; const c = state.draft; if (!c) { go('favs', {}, { replace: true }); return; }
    const draw = () => {
      const chip = (k, v, on, t) => `<button class="chip" aria-pressed="${on}" data-act="commuteset" data-k="${k}" data-v="${v}">${t}</button>`;
      view.innerHTML = `${heading('<h1>Trajet régulier</h1><p class="soft">Une notification vous dit quand partir, selon les horaires réels du jour.</p>')}
        <div class="ends"><button class="row" data-act="search" data-pick="cfrom"><span>De</span><strong class="grow">${c.from ? esc(c.from.name) : '<span class="soft">Choisir le départ</span>'}</strong></button><button class="row" data-act="search" data-pick="cto"><span>À</span><strong class="grow">${c.to ? esc(c.to.name) : '<span class="soft">Choisir la destination</span>'}</strong></button><button class="icon swap" data-act="commuteset" data-k="swap" aria-label="Inverser">${icon('swap')}</button></div>
        <div class="chips" style="margin-top:14px">${chip('arr', 1, c.arr, 'Arriver avant')}${chip('arr', 0, !c.arr, 'Partir après')}</div>
        <label class="lab">Heure<input class="field" type="time" id="cat" value="${esc(c.at)}"></label>
        <div class="days">${DAYS.map((d, i) => `<button class="chip" aria-pressed="${c.days.includes(i + 1)}" data-act="commuteset" data-k="day" data-v="${i + 1}" aria-label="${d}">${d[0]}</button>`).join('')}</div>
        <p class="soft" style="margin:16px 0 6px">Me prévenir avant le départ</p><div class="chips">${[5, 10, 15, 20, 30].map((m) => chip('lead', m, c.lead === m, `${m} min`)).join('')}</div>
        <div class="btns" style="margin-top:20px"><button class="btn" data-act="commutesave">Enregistrer</button>${c.id ? '<button class="btn alt" data-act="commutedel">Supprimer</button>' : ''}</div>
        ${c.id && native?.testCommute ? `<div class="btns"><button class="btn alt" data-act="commutetest" data-id="${esc(c.id)}">Vérifier maintenant</button></div>` : ''}
        ${native ? native.canNotify() ? '' : '<p class="delay">Les notifications de Voie Libre sont bloquées. Autorisez-les dans les réglages du téléphone.</p>' : '<p class="delay">Les notifications demandent l’application Android.</p>'}
        <p class="soft">Vos options de trajet (marche, vélo, modes évités) sont reprises à l’enregistrement.</p>`;
    };
    current.redraw = draw; draw();
  },

  stats() {
    setSheet(2); const s = summary();
    const row = (x) => `<button class="row" data-act="line" data-id="${esc(x.line.id)}">${badge(x.line)}<span class="grow"><strong>${!x.known ? esc(lineName(x.line)) : x.share ? `En retard ${Math.round(x.share * 100)} % du temps` : 'Toujours à l’heure'}</strong><span class="soft">${x.known ? '' : 'Encore trop peu de passages : '}${x.count} passage${x.count > 1 ? 's' : ''} observé${x.count > 1 ? 's' : ''}${x.late ? `, ${x.mean} min de retard en moyenne` : ''}${x.cancelled ? `, ${x.cancelled} supprimé${x.cancelled > 1 ? 's' : ''}` : ''}</span>${x.known ? `<i class="gauge"><i style="width:${Math.round(x.share * 100)}%"></i></i>` : ''}</span></button>`;
    view.innerHTML = `${heading('<h1>Ponctualité de mes lignes</h1><p class="soft">Sur 90 jours, d’après ce que votre téléphone a vu.</p>')}
      ${s.rides ? `<p><b>${s.rides} trajet${s.rides > 1 ? 's' : ''} guidé${s.rides > 1 ? 's' : ''}</b> ces 30 derniers jours, ${mins(s.minutes * 60)} de transport.</p>` : ''}
      ${s.lines.map(row).join('') || '<p class="empty">Rien pour l’instant. Ajoutez une ligne en favori ou utilisez le guidage : chaque passage affiché en temps réel sera compté.</p>'}
      <p class="soft" style="margin-top:16px">Un passage compte en retard à partir de ${LATE} minutes, ou s’il est supprimé. Seuls les passages affichés quand l’application est ouverte sont observés : ce n’est pas une statistique officielle. Rien ne quitte votre téléphone.</p>
      ${s.lines.length || s.rides ? '<div class="btns"><button class="btn alt" data-act="forget">Effacer l’historique</button></div>' : ''}`;
  },

  updates(_, live) {
    setSheet(2);
    const draw = () => {
      if (!live()) return; const u = state.update || {}; const v = esc(u.version || ''); const size = u.size ? `, ${(u.size / 1e6).toFixed(1).replace('.', ',')} Mo` : ''; const when = u.date ? ` du ${new Date(u.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}` : '';
      const news = u.notes ? `<h2>Nouveautés</h2><p class="notes">${esc(u.notes.replace(/\r/g, '').replace(/^#+ */gm, '').replace(/^[*-] /gm, '• ').replace(/\*\*/g, ''))}</p>` : '';
      const check = '<div class="btns"><button class="btn" data-act="checkapp">Vérifier les mises à jour</button></div>';
      const box = !native ? '<p class="soft">Les mises à jour de l’application se font depuis la version Android.</p>' : {
        checking: '<p><b>Recherche d’une nouvelle version…</b></p><div class="progress wait"><i></i></div>',
        available: `<p><b>La version ${v} est disponible</b></p><p class="soft">Version${when}${size}</p><div class="btns"><button class="btn" data-act="update">Télécharger et installer</button></div>${news}`,
        downloading: `<p><b>Téléchargement de la version ${v}</b> ${esc(u.detail || '0')} %</p><div class="progress" role="progressbar" aria-valuenow="${esc(u.detail || '0')}"><i style="width:${esc(u.detail || '0')}%"></i></div>`,
        installing: `<p><b>Installation de la version ${v}…</b></p><p class="soft">Si Android le demande, touchez « Mettre à jour ». L’application se fermera ensuite.</p><div class="progress wait"><i></i></div>`,
        permission: '<p><b>Une autorisation est nécessaire</b></p><p class="soft">Activez « Autoriser cette source » pour Voie Libre, puis revenez ici : le téléchargement démarrera.</p><div class="btns"><button class="btn" data-act="update">Ouvrir le réglage</button></div>',
        error: `<p class="blocking"><b>${esc(u.detail || 'La mise à jour a échoué.')}</b></p><div class="btns"><button class="btn" data-act="update">Réessayer</button></div>`,
        current: `<p class="good"><b>L’application est à jour</b></p>${check}`,
        none: `<p><b>Aucune version n’est encore publiée</b></p><p class="soft">Rien n’est proposé en téléchargement pour le moment.</p>${check}`,
        offline: `<p class="delay"><b>Vérification impossible</b></p><p class="soft">Contrôlez votre connexion, puis réessayez.</p>${check}`,
      }[u.state] || check;
      view.innerHTML = `${heading(`<h1>Mises à jour</h1>${native ? `<p class="soft">Version installée : ${esc(native.version())}</p>` : ''}`)}
        <h2>Application</h2>${box}
        <h2>Lignes et réseaux</h2><p class="soft">${syncedAt() ? `Actualisés ${ago(syncedAt())}` : 'Fournis avec l’application'}, puis chaque semaine automatiquement. Les horaires sont toujours en direct.</p>
        <div class="btns"><button class="btn alt" data-act="checkdata"${state.syncing ? ' disabled' : ''}>${state.syncing ? 'Actualisation…' : 'Actualiser les lignes'}</button></div>`;
    };
    current.redraw = draw; draw(); if (native && !['available', 'downloading', 'installing', 'permission'].includes(state.update?.state)) ACT.checkapp();
  },
};
const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
function alarmHtml() {
  const n = favs.lines.filter((l) => l.stop).length;
  return `<h2>Sur votre téléphone</h2>
    <button class="row" data-act="alarm" role="switch" aria-checked="${alarm.on}"><span class="grow"><strong>Alerte avant de partir</strong><span class="soft">Une notification si une de vos lignes favorites est perturbée, rien sinon.</span></span><i class="switch"></i></button>
    ${alarm.on ? `<label class="lab">Vérifier vers<input class="field" type="time" id="alarmat" value="${esc(alarm.at)}"></label>
    <div class="days">${DAYS.map((d, i) => `<button class="chip" aria-pressed="${alarm.days.includes(i + 1)}" data-act="alarmday" data-d="${i + 1}" aria-label="${d}">${d[0]}</button>`).join('')}</div>
    ${n ? `<div class="btns"><button class="btn alt" data-act="alarmtest">Vérifier maintenant</button></div>` : '<p class="delay" style="margin-top:10px">Ajoutez d’abord une ligne en favori : c’est elle qui sera surveillée.</p>'}
    ${native.canNotify() ? '' : '<p class="delay" style="margin-top:10px">Les notifications de Voie Libre sont bloquées. Autorisez-les dans les réglages du téléphone.</p>'}` : ''}
    <button class="row" data-act="widget"><span class="grow"><strong>Widget des prochains départs</strong><span class="soft">Vos arrêts favoris sur l’écran d’accueil.</span></span><span class="link">Ajouter</span></button>
    <button class="row" data-act="tripwidget"><span class="grow"><strong>Widget « Rentrer chez moi »</strong><span class="soft">L’heure d’arrivée au domicile et au travail en partant maintenant.</span></span><span class="link">Ajouter</span></button>`;
}
const daysText = (d) => (d.join() === '1,2,3,4,5' ? 'en semaine' : d.length === 7 ? 'tous les jours' : d.join() === '6,7' ? 'le week-end' : d.map((x) => DAYS[x - 1].slice(0, 3).toLowerCase()).join(', '));
const saveCommutes = () => { store.set('commutes', commutes); shareFavs(); };
async function saveCommute() {
  const c = state.draft; if (!c.from || !c.to) { toast('Choisissez le départ et la destination.'); return; } if (!c.days.length) { toast('Choisissez au moins un jour.'); return; } if (dist(c.from, c.to) < 200) { toast('Le départ et la destination sont au même endroit.'); return; }
  const btn = view.querySelector('[data-act=commutesave]'); btn.disabled = true; btn.textContent = 'Calcul du trajet…';
  // La durée habituelle fixe l'heure de la première vérification
  const params = { avoid: state.trip.avoid.join(), wheelchair: state.trip.wheelchair ? 1 : '', lessWalking: state.trip.lessWalking ? 1 : '', bike: state.trip.bike };
  const t = new Date(); t.setHours(+c.at.slice(0, 2), +c.at.slice(3), 0, 0); do t.setDate(t.getDate() + 1); while (!c.days.includes(t.getDay() || 7));
  const list = await api('journeys', { fromLat: c.from.lat, fromLon: c.from.lon, toLat: c.to.lat, toLon: c.to.lon, at: t.getTime(), arriveBy: c.arr ? 1 : '', ...params }).catch(() => []);
  const best = list.find((j) => j.recommended); c.dur = best ? Math.ceil((c.arr ? t - best.departure : best.arrival - t) / 60e3) : Math.min(180, Math.round(20 + dist(c.from, c.to) / 400));
  c.q = new URLSearchParams(Object.entries(planOptions(params)).filter(([, v]) => v != null)).toString(); c.id ||= Date.now().toString(36); c.on = true;
  const i = commutes.findIndex((x) => x.id === c.id); if (i < 0) commutes.push(c); else commutes[i] = c; saveCommutes(); native?.askNotifications();
  if (current.name === 'commute') back('favs'); toast(best ? `Enregistré. Trajet habituel : ${mins(best.duration)}, départ vers ${time(best.departure)}.` : 'Trajet enregistré.');
}
/* ---------- Première ouverture ---------- */
function welcome(first) {
  const d = $('#dialog'); const point = (i, t, x) => `<div class="row">${dot(i)}<span class="grow"><strong>${t}</strong><span class="soft">${x}</span></span></div>`;
  d.innerHTML = `<div class="head"><h1 class="grow">Bienvenue dans Voie Libre</h1></div><p class="soft">Métro, RER, trains, trams, bus et cars partout en France, en temps réel.</p>
    ${point('pin', 'Votre position', 'Elle sert à trouver les arrêts proches et à vous guider. Elle n’est envoyée que pour calculer vos trajets.')}
    ${point('star', 'Les favoris', 'Touchez l’étoile d’une ligne, d’un arrêt ou d’un réseau. Vos arrêts favoris marchent aussi sans réseau.')}
    ${point('bell', 'Les alertes', 'Dans Favoris : quand partir, lignes perturbées, et widgets pour l’écran d’accueil.')}
    ${point('crowd', 'L’entraide', 'Le bouton Signaler prévient les autres voyageurs. Ces messages sont publics et anonymes.')}
    <div class="btns"><button class="btn" data-act="closedlg">${first ? 'Commencer' : 'Fermer'}</button></div>`;
  d.showModal(); return new Promise((r) => { d.addEventListener('close', r, { once: true }); });
}
const saveAlarm = () => { store.set('alarm', alarm); shareFavs(); current.redraw?.(); };
// Logo du réseau ou, à défaut, ses initiales. Un logo plus récent que l'application est pris dans le dépôt.
const LOGOS = 'https://raw.githubusercontent.com/GlitchDaBest/metro/main/www/logos/';
const initials = (name) => { const w = name.replace(/\(.*?\)/g, '').split(/[^\p{L}\p{N}]+/u).filter((x) => x.length > 2 || /^[\p{Lu}\p{N}]/u.test(x)); return (w.length > 1 ? w.slice(0, 3).map((x) => x[0]).join('') : (w[0] || name).slice(0, 3)).toUpperCase(); };
const netLogo = (n, big) => `<span class="logo${big ? ' big' : ''}${n.logo ? '' : ' none'}" data-in="${esc(initials(n.name))}" aria-hidden="true">${n.logo ? `<img src="logos/${esc(n.logo)}" alt="" loading="lazy" decoding="async">` : ''}</span>`;
document.addEventListener('error', (e) => { const i = e.target; if (!i.closest?.('.logo')) return; if (i.src.startsWith(LOGOS)) { i.parentElement.classList.add('none'); i.remove(); } else i.src = LOGOS + i.src.split('/').pop(); }, true);
const netInfo = (n) => [n.city !== n.region && n.city, n.region, n.count && `${n.count} ligne${n.count > 1 ? 's' : ''}`].filter(Boolean).join(', ');
const chips = () => `<div class="chips">${Object.entries(MODES).map(([k, v]) => `<button class="chip" aria-pressed="${state.modes.has(k)}" data-act="mode" data-k="${k}">${v}</button>`).join('')}</div>`;

/* ---------- Trajets ---------- */
async function compute(live) {
  const t = state.trip; const box = $('#results'); const from = t.from || (state.home && { ...state.home, name: 'Ma position' });
  if (!from) { box.innerHTML = '<p class="empty">Position inconnue. Autorisez la localisation ou choisissez un point de départ.</p>'; return; }
  if (t.when !== 'now' && !t.at) { box.innerHTML = '<p class="empty">Indiquez la date et l’heure.</p>'; return; }
  box.innerHTML = skeleton(4); const mine = (compute.n = (compute.n || 0) + 1);
  const params = { avoid: t.avoid.join(), wheelchair: t.wheelchair ? 1 : '', lessWalking: t.lessWalking ? 1 : '', bike: t.bike }; store.set('tripParams', params);
  try {
    const list = await api('journeys', { fromLat: from.lat, fromLon: from.lon, fromName: from.name, toLat: t.to.lat, toLon: t.to.lon, toName: t.to.name, at: t.when === 'now' ? '' : new Date(t.at).getTime(), arriveBy: t.when === 'arr' ? 1 : '', ...params });
    if (!live() || mine !== compute.n) return;
    state.journeys = list; state.dest = t.to;
    if (!list.length) { drawLines([]); box.innerHTML = '<p class="empty">Aucun trajet trouvé. Essayez une autre heure ou retirez une option.</p>'; return; }
    drawJourney(list.find((j) => j.recommended) || list[0]);
    const noBike = t.bike && !list.some((j) => j.biking);
    box.innerHTML = (noBike ? `<p class="delay" style="margin-top:12px">${t.bike === 'rental' ? 'Aucun vélo en libre-service utile pour ce trajet, ou service des vélos indisponible. Voici les trajets sans vélo.' : 'Le vélo ne fait rien gagner sur ce trajet.'}</p>` : '') + list.map((j, i) => {
      const a = j.alerts[0];
      return `<button class="journey" data-act="journey" data-i="${i}">${j.recommended && list.length > 1 ? '<span class="tag">Conseillé</span>' : ''}<div class="times"><span>${time(j.departure)} – ${time(j.arrival)}</span><span>${mins(j.duration)}</span></div>${ribbon(j)}<span class="soft">${j.transfers ? `${j.transfers} correspondance${j.transfers > 1 ? 's' : ''}` : j.sections.some((s) => s.line) ? 'Direct' : j.biking ? 'À vélo' : 'À pied'}</span>${a ? `<span class="${a.severity} clip">${esc(alertTitle(a))}${j.alerts.length > 1 ? ` (+${j.alerts.length - 1})` : ''}</span>` : ''}</button>`;
    }).join('');
  } catch (e) { if (live() && mine === compute.n) box.innerHTML = failure(e.message); }
}
/** Frise du trajet : chaque tronçon occupe la place de sa durée. */
const ribbon = (j) => `<div class="ribbon">${j.sections.filter((s) => s.line || s.duration > 60).map((s) => (s.line ? `<span class="${esc(s.line.mode)}" style="flex-grow:${Math.round(s.duration)};--c:${esc(s.line.color)};--t:${esc(s.line.text)}" aria-label="${esc(lineName(s.line))}">${esc(s.line.code)}</span>` : s.type !== 'wait' ? `<i${s.type === 'bike' ? ' class="bike"' : ''} style="flex-grow:${Math.round(s.duration)}" aria-label="${mins(s.duration)} à ${s.type === 'bike' ? 'vélo' : 'pied'}">${icon(s.type)}${Math.round(s.duration / 60)}</i>` : `<i class="wait" style="flex-grow:${Math.round(s.duration)}"></i>`)).join('')}</div>`;
function stepsHtml(j) {
  return j.sections.filter((s) => s.type !== 'wait').map((s) => (s.line
    ? `<div class="step" style="--c:${esc(s.line.color)}"><b>${esc(s.from.name)}<span>${time(s.departure)}</span></b><div class="badges">${badge(s.line)}<span>vers ${esc(s.direction)}${s.platform ? `, voie ${esc(s.platform)}` : ''}</span></div>${s.delay > 1 ? `<span class="late">retard ${s.delay} min</span>` : ''}<details><summary>${s.stops.length - 1} arrêt${s.stops.length > 2 ? 's' : ''}, ${mins(s.duration)}</summary>${s.stops.slice(1).map((x) => `<div class="soft">${time(x.at)} ${esc(x.name)}</div>`).join('')}</details><b style="margin-top:4px">Descendre à ${esc(s.to.name)}<span>${time(s.arrival)}</span></b></div>`
    : s.type === 'bike' ? `<div class="step" style="--c:var(--green)"><b>${esc(s.from?.name)}<span>${time(s.departure)}</span></b><span class="soft">${s.brand ? `Prendre un vélo ${esc(s.brand)}, pédaler ${mins(s.duration)} et le rendre à ${esc(s.to?.name)}` : `Pédaler ${mins(s.duration)} jusqu’à ${esc(s.to?.name)}`}</span></div>` : `<div class="step walk"><b>${esc(s.from?.name)}<span>${time(s.departure)}</span></b><span class="soft">Marcher ${mins(s.duration)} jusqu’à ${esc(s.to?.name)}</span></div>`)).join('') + `<div class="step" style="border-color:transparent;padding-bottom:0"><b>${esc(state.dest?.name)}<span>${time(j.arrival)}</span></b></div>`;
}
function drawJourney(j) {
  drawLines(j.sections.filter((s) => s.path?.length > 1).map((s) => ({ color: s.line?.color || (s.type === 'bike' ? '#0c7a4a' : undefined), path: s.path, walk: s.type === 'walk' })));
  drawStops([], () => {}); fit(j.sections.flatMap((s) => s.path || []));
}
function pick(it) {
  const p = current.pick;
  if (it.type === 'net') { go('net', { id: it.id }, { replace: true }); return; }
  if (it.type === 'line') { go('line', { id: it.id, stop: it.stop }, { replace: true }); return; }
  const place = it.type === 'here' ? null : { type: it.type, id: it.id, name: it.name, lat: it.lat, lon: it.lon };
  if (place) store.set('recent', [place, ...store.get('recent', []).filter((x) => x.name !== place.name)].slice(0, 6));
  if (p === 'home' || p === 'work') { favs[p] = place; saveFavs(); back('favs'); return; }
  if (p === 'cfrom' || p === 'cto') { if (place) state.draft[p.slice(1)] = spotOf(place); back('favs'); return; }
  if (p === 'any' && it.type === 'stop' && it.id) { go('stop', { id: it.id }, { replace: true }); return; }
  if (p === 'from') state.trip.from = place;
  else if (place) state.trip.to = place;
  else { if (!state.home) { toast('Position inconnue. Autorisez la localisation.'); return; } state.trip.to = { ...state.home, name: 'Ma position' }; }
  if (p === 'any') go('trip', {}, { replace: true }); else back('trip');
}

/* ---------- Apparence de la carte et raccourcis ---------- */
function openLayers() {
  const p = mapPrefs(); const d = $('#dialog'); const tile = (k, v, on, art, name) => `<button class="look" data-act="layer" data-k="${k}" data-v="${v}" aria-pressed="${on}"><i class="${art}"></i>${name}</button>`;
  d.innerHTML = `<div class="head"><h1 class="grow">Carte</h1><button class="icon" data-act="closedlg" aria-label="Fermer">${icon('close')}</button></div>
    <div class="looks">${tile('photo', 0, !p.photo, 'plan', 'Plan')}${tile('photo', 1, p.photo, 'photo', 'Satellite')}</div>
    <button class="row" data-act="layer" data-k="relief" data-v="${p.relief ? 0 : 1}" role="switch" aria-checked="${p.relief}"><span class="grow"><strong>Vue en 3D</strong><span class="soft">Bâtiments à leur vraie hauteur. À couper si la carte est lente.</span></span><i class="switch"></i></button>
    <button class="row" data-act="layer" data-k="bikes" data-v="${p.bikes ? 0 : 1}" role="switch" aria-checked="${!!p.bikes}"><span class="grow"><strong>Vélos en libre-service</strong><span class="soft">Stations et vélos disponibles, visibles en zoomant.</span></span><i class="switch"></i></button>
    <p class="soft" style="margin-top:12px">Les couleurs passent en mode nuit avec le thème sombre du téléphone. Deux doigts pour tourner et incliner la carte.</p>`;
  if (!d.open) d.showModal();
}
function quick() {
  const list = [['home', 'Domicile', favs.home], ['work', 'Travail', favs.work]].filter((x) => x[2]); const el = $('#quick'); el.hidden = current.name !== 'around' || !list.length;
  el.innerHTML = list.map(([k, n]) => `<button data-act="quick" data-k="${k}">${n}</button>`).join('');
}

/* ---------- Signalement ---------- */
function openReport() {
  const g = guide.active?.j.sections[guide.active.i];
  const lines = new Map(); const stops = new Map();
  const addL = (l) => l && lines.set(l.id, l); const addS = (s) => s?.id && stops.set(s.id, s);
  addL(g?.line); if (g?.line) { addS(g.from); addS(g.to); }
  addL(current.line); (current.lines || []).forEach(addL); addS(current.stop);
  state.nearby.slice(0, 4).forEach((s) => { addS(s); s.lines.slice(0, 12).forEach(addL); }); favs.lines.forEach(addL);
  openReport.stops = stops; for (const k of [...lines.keys()]) if (!lineById(k)) lines.delete(k);
  const line = g?.line || current.line; const stop = current.name === 'stop' ? current.stop : null;
  const d = $('#dialog');
  d.innerHTML = `<div class="head"><h1 class="grow">Que se passe-t-il ?</h1><button class="icon" data-act="closedlg" aria-label="Fermer">${icon('close')}</button></div>
    <label class="lab">Ligne<select class="field" id="r-line"><option value="">Toutes ou aucune</option>${[...lines.values()].map((l) => `<option value="${esc(l.id)}"${l.id === line?.id ? ' selected' : ''}>${esc(lineName(l))}</option>`).join('')}</select></label>
    <label class="lab">Arrêt<select class="field" id="r-stop"><option value="">${line ? 'Dans le véhicule (ma position)' : 'Non précisé'}</option>${[...stops.values()].map((s) => `<option value="${esc(s.id)}"${s.id === stop?.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    <div class="kinds">${Object.entries(REPORT_TYPES).map(([k, v]) => `<button data-act="sendreport" data-k="${k}">${dot(k)}${esc(v.label)}</button>`).join('')}</div>`;
  d.showModal();
}
async function sendReport(type) {
  const lineId = $('#r-line').value; const stop = openReport.stops.get($('#r-stop').value);
  if (!lineId && !stop) { toast('Choisissez une ligne ou un arrêt.'); $('#r-line').focus(); return; }
  try {
    const p = gps.pos && Date.now() - gps.pos.at < 120e3 ? gps.pos : null;
    await publish({ type, line: lineById(lineId), stop: stop && { id: stop.id, name: stop.name, lat: stop.lat, lon: stop.lon }, pos: stop ? null : p });
    $('#dialog').close(); buzz(40); toast('Merci, les autres voyageurs sont prévenus.');
  } catch (e) { toast(e.message); }
}
function setReports(list) {
  state.reports = list; drawReports(list, (r) => { const d = $('#dialog'); d.innerHTML = `<div class="head"><h1 class="grow">Toujours d’actualité ?</h1><button class="icon" data-act="closedlg" aria-label="Fermer">${icon('close')}</button></div>${reportRow(r)}`; d.showModal(); });
  if (['traffic', 'line'].includes(current?.name)) current.redraw?.();
}

/* ---------- Info trafic, avec alerte sur les lignes favorites ---------- */
async function loadDisruptions(all = false) {
  try {
    const list = await api('disruptions', { all, at: state.home }); const fav = new Set(favs.lines.map((l) => l.id)); const seen = new Set(store.get('seen', [])); const first = !loadDisruptions.done;
    state.disruptions = list; state.disruptionsError = null; loadDisruptions.done = true; if (all) loadDisruptions.swept = true;
    const news = list.filter((d) => d.severity !== 'info' && !d.stopsOnly && !seen.has(d.id) && d.lines.some((l) => fav.has(l.id)));
    if (news.length) { const l = news[0].lines.find((x) => fav.has(x.id)); if (!first) toast(alertTitle({ line: l, title: news[0].title })); notify(`${lineName(l)} perturbé`, news[0].title); }
    store.set('seen', list.map((d) => d.id));
  } catch (e) { if (!state.disruptions.length) state.disruptionsError = e.message; }
  if (['traffic', 'line', 'favs'].includes(current?.name)) current.redraw?.();
}

function notices() {
  const u = state.update; const v = esc(u?.version || ''); const shown = u?.state === 'available' && !u.hidden && current?.name !== 'updates';
  $('#notices').innerHTML = (gps.error === 'denied' && !state.home ? '<div class="notice">Localisation refusée : carte centrée sur Châtelet</div>' : '')
    + (shown ? `<div class="notice">Version ${v} disponible <button data-act="updates">Voir</button><button data-act="updatelater">Plus tard</button></div>` : '');
}
/* Mises à jour : Updater.java interroge l'API GitHub, télécharge et installe ; il nous dit où il en est. */
window.vlUpdate = (u) => {
  if (u.state === 'available' && store.get('later', '') === u.version) u.hidden = true; // bandeau déjà refusé ; l'écran dédié la propose toujours
  state.update = u; notices(); if (['updates', 'favs'].includes(current?.name)) current.redraw?.();
};
onBike((b) => { state.trip.to = { type: 'place', id: null, name: b.station && b.name !== 'Emplacement de vélos' ? `${b.name} (${b.brand})` : `${b.name} ${b.brand}`, lat: b.lat, lon: b.lon }; state.trip.from = null; go('trip'); });
onVehicle((v) => go('line', { id: v.line.id, trip: v.id }));

/* ---------- Actions ---------- */
const toggle = (set, k) => (set.has(k) ? set.delete(k) : set.add(k));
const saveTrip = () => { const { avoid, wheelchair, lessWalking, bike } = state.trip; store.set('tripOptions', { avoid, wheelchair, lessWalking, bike }); };
const refreshTrip = () => { const open = view.querySelector('details')?.open; show('trip', {}); if (open) view.querySelector('details').open = true; };
const ACT = {
  back: () => back(), retry: () => { if (current.name === 'traffic') loadDisruptions(true); else show(current.name, current.params); },
  search: (d) => go('search', { pick: d.pick || 'any' }), pick: (d) => pick(current.items[d.i]),
  stop: (d) => go('stop', { id: d.id }), line: (d) => go('line', { id: d.id, trip: d.trip || undefined, stop: d.stop || undefined }), 
  mode: (d) => { toggle(state.modes, d.k); if (current.redraw && current.name === 'traffic') current.redraw(); else show(current.name, current.params); },
  updates: () => go('updates'), stats: () => go('stats'), welcome: () => welcome(),
  forget: () => { forget(); show('stats', {}); toast('Historique effacé.'); },
  times: (d) => go('times', { stop: d.stop, line: d.line || undefined }),
  time: (d) => { Object.assign(current.params, d.date ? { date: d.date } : { dir: d.dir }); history.replaceState({ ...history.state, params: current.params }, ''); if (d.date) show('times', current.params); else current.redraw(); },
  last: (d) => { const k = d.key; const i = lasts.findIndex((x) => x.key === k); if (i >= 0) lasts.splice(i, 1); else { lasts.push(current.lasts.get(k)); native.askNotifications(); } store.set('lasts', lasts); shareFavs(); current.redraw(); toast(i < 0 ? 'Rappel prévu 30 minutes avant ce départ.' : 'Rappel annulé.'); },
  commute: (d) => { const c = commutes.find((x) => x.id === d.id); state.draft = c ? structuredClone(c) : { id: '', from: spotOf(favs.home), to: spotOf(favs.work), arr: true, at: '09:00', days: [1, 2, 3, 4, 5], lead: 10, on: true }; go('commute'); },
  commuteset: (d) => { const c = state.draft; if (d.k === 'day') { const s = new Set(c.days); toggle(s, +d.v); c.days = [...s].sort(); } else if (d.k === 'swap') [c.from, c.to] = [c.to, c.from]; else c[d.k] = d.k === 'lead' ? +d.v : d.v === '1'; current.redraw(); },
  commuteon: (d) => { const c = commutes.find((x) => x.id === d.id); c.on = !c.on; if (c.on) native?.askNotifications(); saveCommutes(); current.redraw(); },
  commutesave: saveCommute, commutedel: () => { commutes.splice(commutes.findIndex((x) => x.id === state.draft.id), 1); saveCommutes(); back('favs'); toast('Trajet supprimé.'); },
  commutetest: (d) => { native.askNotifications(); native.testCommute(d.id); toast('Calcul en cours : la réponse arrive en notification.'); },
  tripwidget: () => { if (!favs.home && !favs.work) { toast('Ajoutez d’abord votre domicile ou votre travail.'); return; } if (!native.addTripWidget()) toast('Appuyez longuement sur l’écran d’accueil, puis Widgets, puis Voie Libre.'); },
  checkapp: () => { state.update = { state: 'checking' }; if (current.name === 'updates') current.redraw?.(); native.checkUpdate(); },
  checkdata: async () => { state.syncing = true; current.redraw?.(); const ok = await refreshData(setLines, true).catch(() => false); state.syncing = false; toast(ok ? 'Lignes et réseaux à jour.' : 'Certaines données n’ont pas pu être mises à jour. Réessayez plus tard.'); if (current.name === 'updates') current.redraw?.(); },
  update: () => native.installUpdate(),
  updatelater: () => { store.set('later', state.update.version); state.update.hidden = true; notices(); },
  net: (d) => go('net', { id: d.id }),
  locate: () => { startGps(); if (guide.active && recenter()) return; if (gps.pos) { const p = usable(gps.pos); if (!p) { toast('Vous êtes hors de France : la carte reste sur Paris.'); return; } state.home = p; focus(p); if (current.name === 'around') show('around', {}); } else toast(gps.error === 'denied' ? 'Autorisez la localisation dans les réglages du téléphone.' : 'Recherche de votre position…'); },
  layers: openLayers, layer: (d) => { setMapPref(d.k, d.v === '1'); openLayers(); },
  report: openReport, closedlg: () => $('#dialog').close(), sendreport: (d) => sendReport(d.k),
  vote: async (d) => { try { await vote(d.id, d.yes === '1'); toast('Merci, c’est noté.'); if (current.name === 'stop') show('stop', current.params); } catch (e) { toast(e.message); } if ($('#dialog').open) $('#dialog').close(); },
  fav: (d) => { const it = d.kind === 'stop' ? current.stop : d.kind === 'net' ? { id: netKey(current.net), name: current.net.name } : current.line; const key = `${d.kind}s`; const i = favs[key].findIndex((x) => x.id === it.id); if (i < 0) favs[key].push(d.kind === 'stop' ? { id: it.id, name: it.name, lat: it.lat, lon: it.lon } : it); else favs[key].splice(i, 1); saveFavs(); const b = view.querySelector('[data-act=fav]'); b.outerHTML = starBtn(d.kind, i < 0); toast(i < 0 ? 'Ajouté aux favoris.' : 'Retiré des favoris.'); },
  to: () => { state.trip.to = current.stop; state.trip.from = null; go('trip'); }, from: () => { state.trip.from = current.stop; state.trip.to = null; go('trip'); },
  swap: () => { const t = state.trip; const me = state.home && { ...state.home, name: 'Ma position' }; [t.from, t.to] = [t.to, t.from || me]; refreshTrip(); },
  when: (d) => { state.trip.when = d.k; if (d.k !== 'now' && !state.trip.at) { const n = new Date(Date.now() + 15 * 60e3); state.trip.at = new Date(n - n.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); } refreshTrip(); },
  opt: (d) => { state.trip[d.k] = !state.trip[d.k]; saveTrip(); refreshTrip(); },
  bike: (d) => { state.trip.bike = state.trip.bike === d.k ? '' : d.k; saveTrip(); refreshTrip(); },
  avoid: (d) => { const s = new Set(state.trip.avoid); toggle(s, d.k); state.trip.avoid = [...s]; saveTrip(); refreshTrip(); },
  quick: (d) => { state.trip.to = favs[d.k]; state.trip.from = null; if (current.name === 'trip') refreshTrip(); else go('trip'); },
  journey: (d) => go('journey', { i: +d.i }),
  start: () => { follow(true); startGuide(structuredClone(state.journeys[current.params.i]), state.dest); show('journey', current.params); setSheet(0); },
  share: () => { if (guide.active) guideAct('share'); else shareText(etaText(state.journeys[current.params.i], state.dest)); },
  alarm: () => { alarm.on = !alarm.on; if (alarm.on) native.askNotifications(); saveAlarm(); },
  alarmday: (d) => { const s = new Set(alarm.days); toggle(s, +d.d); alarm.days = [...s].sort(); if (!s.size) alarm.on = false; saveAlarm(); if (!s.size) { alarm.days = [1, 2, 3, 4, 5]; store.set('alarm', alarm); } },
  alarmtest: () => { native.askNotifications(); native.testAlarm(); toast('Vérification en cours : la réponse arrive en notification.'); },
  widget: () => { if (!favs.stops.length) { toast('Ajoutez d’abord un arrêt en favori : le widget affichera ses départs.'); return; } if (!native.addWidget()) toast('Appuyez longuement sur l’écran d’accueil, puis Widgets, puis Voie Libre.'); },
};
document.addEventListener('change', (e) => { if (e.target.id === 'cat' && e.target.value) state.draft.at = e.target.value; if (e.target.id === 'tstop') go('times', { ...current.params, stop: e.target.value, dir: undefined }, { replace: true }); if (e.target.id === 'alarmat' && e.target.value) { alarm.at = e.target.value; store.set('alarm', alarm); shareFavs(); } if (e.target.id === 'dir') { const trip = e.target.value; e.target.blur(); go('line', { id: current.line.id, stop: current.line.stop, trip }, { replace: true }); }; });
document.addEventListener('click', (e) => {
  const gd = e.target.closest('[data-guide]'); if (gd) { guideAct(gd.dataset.guide); return; }
  const tab = e.target.closest('[data-tab]'); if (tab) { go(tab.dataset.tab); return; }
  const a = e.target.closest('[data-act]'); if (a) ACT[a.dataset.act]?.(a.dataset, a);
  else if (e.target === $('#dialog')) $('#dialog').close();
});
guide.hooks.change = () => { follow(!!guide.active); if (guide.active) drawJourney({ sections: guide.active.j.sections.slice(guide.active.i) }); if (!guide.active && current?.name === 'journey') show('journey', current.params); else setSheet(snap); };

/* ---------- Démarrage ---------- */
const usable = (p) => (inFrance(p) ? { lat: p.lat, lon: p.lon } : null);
gps.listeners.add((p) => {
  const ok = p && usable(p); const first = ok && !state.home;
  if (ok && native?.setPosition && Date.now() - (state.told || 0) > 60e3) { state.told = Date.now(); native.setPosition(ok.lat, ok.lon); }
  // On ne recharge « Autour » qu'après un vrai déplacement
  if (ok && (first || dist(state.home, ok) > 150)) {
    if (dist(here(), ok) > 100e3) { forgetAlerts(); state.disruptions = []; loadDisruptions.swept = false; }
    state.home = ok; setPlace(ok); store.set('home', ok); if (current?.name === 'around' && !guide.active) show('around', {}); }
  notices();
});
setInterval(tickWaits, 5000);
/* Bouton retour d'Android : ferme d'abord la fenêtre ouverte */
window.vlBack = () => { if ($('#dialog').open) { $('#dialog').close(); return true; } if (history.state?.depth) { history.back(); return true; } return false; };
setInterval(() => { if (!document.hidden) loadDisruptions(current?.name === 'traffic'); }, 300e3);
history.replaceState({ name: 'around', params: {}, depth: 0 }, '');
await loadTables(setLines).catch(() => toast('Référentiel des lignes illisible : couleurs approximatives.'));
// On rouvre là où on était, sinon on laisse au GPS le temps de répondre avant de se rabattre sur Paris
state.home = store.get('home', null); if (state.home) setPlace(state.home);
if (!state.home && !store.get('welcome', 0)) { await welcome(true); } store.set('welcome', 1); startGps(); // on explique avant de demander la position
const directory = loadDirectory().catch(() => toast('Annuaire des réseaux illisible.')); void directory;
if (!state.home) await Promise.race([new Promise((r) => { gps.listeners.add(r); }), new Promise((r) => { setTimeout(r, 2500); })]);
show('around', {}); if (resumeGuide()) { guide.hooks.change(); setSheet(0); }
/* Ouvert depuis le widget ou l'alerte du matin : on va droit à l'écran concerné */
window.vlAllowed = () => { if (current?.name === 'favs') current.redraw?.(); };
window.vlOpen = () => { const t = String(native?.opened?.() || ''); if (t === 'traffic') go('traffic'); else if (t === 'go:home' || t === 'go:work') { if (favs[t.slice(3)]) ACT.quick({ k: t.slice(3) }); } else if (t.startsWith('commute:')) { const c = commutes.find((x) => x.id === t.slice(8)); if (c) { Object.assign(state.trip, { to: { type: 'place', id: null, ...c.to }, from: null, when: 'now' }); if (current.name === 'trip') refreshTrip(); else go('trip'); } } else if (t.startsWith('stop:')) go('stop', { id: t.slice(5) }); };
shareFavs(); window.vlOpen();
connect(lineById, setReports);
setTimeout(saveDays, 15000); setTimeout(loadDisruptions, 4000); setTimeout(() => native?.checkUpdate(), 6000);
/* Données : une actualisation par semaine, puis les lignes nouvelles autour de soi */
setTimeout(async () => { await directory; await refreshData(setLines).catch(() => {}); if (state.home) await discover(state.home).catch(() => {}); }, 9000);
