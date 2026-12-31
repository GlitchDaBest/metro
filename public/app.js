import { $, ago, alertTitle, api, badge, device, dist, dot, esc, gps, icon, lineName, meters, mins, MODES, notify, startGps, store, tickWaits, time, toast, waitHtml } from './core.js';
import { CHATELET, drawLines, drawReports, drawStops, fit, focus, map, track, vehiclesOn } from './map.js';
import { board, guide, guideAct, leave, onboard, resumeGuide, startGuide } from './guide.js';

const view = $('#view');
const state = { status: { reportTypes: {} }, reports: [], disruptions: [], disruptionsError: null, nearby: [], modes: new Set(), home: null, trip: { from: null, to: null, when: 'now', at: '', avoid: [], wheelchair: false, lessWalking: false, ...store.get('tripOptions', {}) }, journeys: null };
const favs = store.get('favs', { home: null, work: null, stops: [], lines: [] });
const saveFavs = () => store.set('favs', favs);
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
const TAB = { around: 'around', stop: 'around', trip: 'trip', journey: 'trip', traffic: 'traffic', favs: 'favs' };
function show(name, params) {
  current = { name, params }; const t = ++token; clearInterval(timer);
  for (const b of document.querySelectorAll('#tabs button')) b.toggleAttribute('aria-current', b.dataset.tab === TAB[name]);
  view.scrollTop = 0;
  VIEWS[name](params, () => t === token);
}
/** Rafraîchit la vue courante tant qu'elle est affichée et que l'écran est allumé. */
function every(ms, live, fn) { clearInterval(timer); timer = setInterval(() => { if (!live()) return; if (!document.hidden) fn(); }, ms); }
const skeleton = (n = 4) => '<div class="skel"></div>'.repeat(n);
const failure = (msg) => `<div class="empty">${esc(msg)}<br><button class="btn alt" data-act="retry">Réessayer</button></div>`;
const heading = (html, right = '') => `<div class="head"><button class="icon" data-act="back" aria-label="Retour">${icon('back')}</button><div class="grow">${html}</div>${right}</div>`;
const starBtn = (kind, on) => `<button class="icon${on ? ' on' : ''}" data-act="fav" data-kind="${kind}" aria-pressed="${on}" aria-label="${on ? 'Retirer des favoris' : 'Ajouter aux favoris'}">${icon('star')}</button>`;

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
function depRows(deps, max = Infinity) {
  const groups = groupDepartures(deps).filter((g) => !state.modes.size || current.name !== 'around' || state.modes.has(g[0].line.mode))
    .sort((a, b) => ORDER.indexOf(a[0].line.mode) - ORDER.indexOf(b[0].line.mode) || a[0].line.code.localeCompare(b[0].line.code, 'fr', { numeric: true }) || a[0].at - b[0].at);
  return groups.slice(0, max).map((g) => {
    const d = g[0]; const alert = worst(d.line.id); const extra = [];
    if (d.delay > 1) extra.push(`<span class="late">retard ${d.delay} min</span>`);
    if (d.platform) extra.push(`voie ${esc(d.platform)}`);
    if (d.mission) extra.push(esc(d.mission));
    if (alert) extra.push(`<span class="${alert.severity}">${alert.severity === 'blocking' ? 'interruption signalée' : 'perturbé'}</span>`);
    if (!d.realtime) extra.push('horaire théorique');
    return `<button class="row" data-act="line" data-id="${esc(d.line.id)}">${badge(d.line)}<span class="grow"><strong>${esc(d.destination || d.line.name)}</strong><span class="soft">${extra.join(', ')}</span></span><span class="waits">${g.slice(0, 2).map((x) => waitHtml(x.at, x)).join('')}</span></button>`;
  }).join('');
}
const RANK = { blocking: 2, delay: 1, info: 0 };
const alertsFor = (id) => state.disruptions.filter((d) => d.lines.some((l) => l.id === id)).sort((a, b) => RANK[b.severity] - RANK[a.severity]);
const worst = (id) => alertsFor(id).find((d) => d.severity !== 'info' && !d.stopsOnly);
/** État résumé d'une ligne : [classe, texte] */
const lineState = (id) => (worst(id) ? [worst(id).severity, 'Trafic perturbé'] : state.disruptionsError ? ['info', 'Info trafic indisponible'] : alertsFor(id).some((d) => d.stopsOnly) ? ['delay', 'Certains arrêts ne sont pas desservis'] : ['good', 'Aucune perturbation signalée']);
const disruptionHtml = (d, open) => `<details${open ? ' open' : ''}><summary><span class="badges">${d.lines.slice(0, 3).map((l) => badge(l)).join('')}</span><span class="grow ${d.severity}">${esc(d.title)}</span></summary><p>${esc(d.text || 'Pas de détail communiqué.')}${d.updated ? `\n<span class="soft">Mis à jour ${ago(d.updated)}${d.works ? ', travaux' : ''}</span>` : ''}</p></details>`;
const reportRow = (r) => `<div class="row">${dot(r.type)}<span class="grow"><strong>${esc(state.status.reportTypes[r.type])}</strong><span class="soft">${[r.line && esc(lineName(r.line)), r.stop && esc(r.stop.name), ago(r.at), r.up ? `confirmé ${r.up} fois` : ''].filter(Boolean).join(', ')}</span></span><span class="vote"><button data-act="vote" data-id="${r.id}" data-yes="1">Confirmer</button><button data-act="vote" data-id="${r.id}">Terminé</button></span></div>`;
const reportsHtml = (filter, title = 'Signalé par les voyageurs') => { const l = state.reports.filter(filter); return l.length ? `<h2>${title}</h2>${l.map(reportRow).join('')}` : ''; };

/* ---------- Écrans ---------- */
const VIEWS = {
  async around(_, live) {
    setSheet(1); drawLines([]);
    const load = async (first) => {
      const p = here(); let stops;
      if (first) view.innerHTML = chips() + skeleton(5);
      try { stops = await api('nearby', { lat: p.lat, lon: p.lon }); } catch (e) { if (live()) view.innerHTML = failure(e.message); return; }
      if (!live()) return;
      state.nearby = stops;
      const shown = stops.filter((s) => !state.modes.size || !s.lines.length || s.lines.some((l) => state.modes.has(l.mode))).slice(0, 10);
      drawStops(shown, (s) => go('stop', { id: s.id })); if (first) focus(p);
      if (!shown.length) { view.innerHTML = `${chips()}<p class="empty">Aucun arrêt ${state.modes.size ? 'de ce type ' : ''}à moins de 15 minutes à pied.${state.modes.size ? '' : ' Cherchez une adresse ou un arrêt en haut de l’écran.'}</p>`; return; }
      // Seuls les 3 arrêts les plus proches sont interrogés en continu, pour ménager le quota de l'API
      const old = first ? null : new Map([...view.querySelectorAll('[data-deps]')].map((x) => [x.dataset.deps, x.innerHTML]));
      view.innerHTML = chips() + shown.map((s, i) => `<section><button class="stophead" data-act="stop" data-id="${esc(s.id)}"><span class="clip">${esc(s.name)}</span><span class="soft">${meters(s.distance)}</span></button>${i < 3 ? `<div data-deps="${esc(s.id)}">${old?.get(s.id) || skeleton(2)}</div>` : `<div class="badges">${s.lines.slice(0, 14).map((l) => badge(l, true)).join('')}</div>`}</section>`).join('');
      const near = new Map();
      await Promise.all(shown.slice(0, 3).map(async (s) => {
        const box = view.querySelector(`[data-deps="${CSS.escape(s.id)}"]`);
        try {
          const r = await api('departures', { stop: s.id }); if (!live()) return;
          r.departures.forEach((d) => near.set(d.line.id, d.line));
          box.innerHTML = depRows(r.departures, 5) || '<p class="soft">Aucun passage prévu dans l’heure.</p>'; tickWaits();
        } catch (e) { if (live()) box.innerHTML = `<p class="soft">${esc(e.message)}</p>`; }
      }));
      if (!live()) return;
      const fav = new Set(favs.lines.map((l) => l.id));
      const lines = [...near.values()].filter((l) => (!state.modes.size || state.modes.has(l.mode))).sort((a, b) => fav.has(b.id) - fav.has(a.id) || ORDER.indexOf(a.mode) - ORDER.indexOf(b.mode)).slice(0, 2);
      track(onboard.line && !lines.some((l) => l.id === onboard.line.id) ? [onboard.line, ...lines] : lines);
    };
    await load(true); if (live()) every(45e3, live, () => load(false));
  },

  async stop({ id }, live) {
    setSheet(1); view.innerHTML = heading('<h1>Arrêt</h1>') + skeleton(5);
    const load = async (first) => {
      let r; try { r = await api('departures', { stop: id }); } catch (e) { if (live() && first) view.innerHTML = heading('<h1>Arrêt</h1>') + failure(e.message); return; }
      if (!live()) return;
      const s = r.stop; current.stop = s; current.lines = s.lines;
      if (first) { drawLines([]); drawStops([s], () => {}); focus(s, 16); track([...new Map(r.departures.map((d) => [d.line.id, d.line])).values()].sort((a, b) => ORDER.indexOf(a.mode) - ORDER.indexOf(b.mode)).slice(0, 2)); }
      view.innerHTML = `${heading(`<h1>${esc(s.name)}</h1><p class="soft">${[s.city, state.home && meters(dist(state.home, s))].filter(Boolean).map(esc).join(', ')}</p>`, starBtn('stop', favs.stops.some((x) => x.id === s.id)))}
        <div class="btns"><button class="btn" data-act="to">Y aller</button><button class="btn alt" data-act="from">Partir d’ici</button></div>
        ${depRows(r.departures) || '<p class="empty">Aucun passage prévu pour le moment. Le service est peut-être terminé.</p>'}
        ${r.theoretical && r.departures.length ? '<p class="soft">Le flux temps réel est vide pour cet arrêt : horaires du calculateur.</p>' : ''}
        ${reportsHtml((x) => x.stop?.id === s.id)}`;
      tickWaits();
    };
    await load(true); if (live()) every(30e3, live, () => load(false));
  },

  async line({ id, dir = 0 }, live) {
    setSheet(1); view.innerHTML = heading('<h1>Ligne</h1>') + skeleton(6);
    let r; try { r = await api('line', { id }); } catch (e) { if (live()) view.innerHTML = heading('<h1>Ligne</h1>') + failure(e.message); return; }
    if (!live()) return;
    const l = r.line; current.line = l; current.lines = [l]; let problem = null; let info = null;
    const route = r.routes[dir] || r.routes[0];
    const shape = r.shape.some((p) => p.length > 1) ? r.shape : r.routes.filter((x) => !x.unordered).map((x) => x.stops.map((s) => [s.lat, s.lon]));
    drawLines(shape.map((path) => ({ color: l.color, path }))); drawStops([], () => {});
    fit(shape.flat().length ? shape.flat() : route?.stops.map((s) => [s.lat, s.lon]) || []);
    const draw = () => {
      if (!live() || document.activeElement?.id === 'dir') return;
      const veh = vehiclesOn(id); const at = new Map();
      // Ne montre sur le schéma que les véhicules qui vont dans le sens affiché
      const pos = new Map(route?.stops.map((s, i) => [s.areaId, i]));
      for (const v of veh) { const n = pos.get(v.nextStopId); const after = v.upcoming.slice(1).find((u) => pos.has(u.id)); const prev = route.stops.findIndex((s) => s.name === v.previousStop); if (n == null || (after ? pos.get(after.id) < n : prev >= 0 ? prev > n : n !== pos.size - 1)) continue; (at.get(v.nextStopId) || at.set(v.nextStopId, []).get(v.nextStopId)).push(v); }
      const alerts = alertsFor(id);
      view.innerHTML = `${heading(`<div class="badges" style="margin-bottom:6px">${badge(l)}</div><h1>${esc(l.name && l.name !== l.code ? l.name : lineName(l))}</h1>`, starBtn('line', favs.lines.some((x) => x.id === id)))}
        <p class="${lineState(id)[0]}"><b>${lineState(id)[1]}</b></p>
        <p class="soft">${problem ? esc(problem) : info ? veh.length ? `${veh.length} véhicule${veh.length > 1 ? 's' : ''} suivi${veh.length > 1 ? 's' : ''}, positions estimées d’après les passages` : 'Aucun véhicule en circulation dans le flux temps réel' : 'Recherche des véhicules…'}${info?.riders.length ? `, ${info.riders.length} position GPS partagée` : ''}</p>
        <div class="btns"><button class="btn ${onboard.line?.id === id ? 'alt' : ''}" data-act="board">${onboard.line?.id === id ? 'Arrêter le partage' : 'Je suis à bord'}</button><button class="btn alt" data-act="report">Signaler</button></div>
        ${alerts.map((d) => disruptionHtml(d)).join('')}${reportsHtml((x) => x.line?.id === id)}
        ${route ? `<h2>Arrêts</h2>${r.routes.length > 1 ? `<label class="lab" style="margin:0 0 8px">Itinéraire<select class="field" id="dir">${r.routes.map((x, i) => `<option value="${i}"${x === route ? ' selected' : ''}>${esc(x.stops[0].name)} → ${esc(x.stops.at(-1).name)}</option>`).join('')}</select></label>` : ''}
        <ul class="line-list" style="--c:${esc(l.color)}">${route.stops.map((s) => `<li><button data-act="stop" data-id="${esc(s.areaId)}"><span>${esc(s.name)}</span>${(at.get(s.areaId) || []).slice(0, 1).map((v) => `<em>${v.atStop ? 'à quai' : `arrive ${time(v.end)}`}</em>`).join('')}</button></li>`).join('')}</ul>` : ''}`;
    };
    current.redraw = draw; draw();
    track([l], { error: (line, msg, data) => { if (line.id !== id || !live()) return; problem = msg || null; info = data || info; setTimeout(draw); } });
    every(20e3, live, draw);
  },

  search({ pick = 'any' }, live) {
    setSheet(2);
    const title = { home: 'Adresse du domicile', work: 'Adresse du travail', from: 'Départ', to: 'Destination', any: 'Adresse, arrêt ou ligne' }[pick];
    view.innerHTML = `${heading(`<input class="field" type="search" id="q" placeholder="${title}" aria-label="${title}" autocomplete="off" enterkeyhint="search">`)}<div id="results"></div>`;
    const box = $('#results'); const input = $('#q'); let n = 0; let wait;
    const items = []; const row = (it, sub, lead) => { items.push(it); return `<button class="row" data-act="pick" data-i="${items.length - 1}">${lead || dot('pin', true)}<span class="grow"><strong>${esc(it.name)}</strong><span class="soft">${esc(sub)}</span></span></button>`; };
    current.items = items; current.pick = pick;
    const idle = () => {
      items.length = 0;
      box.innerHTML = (pick === 'from' || pick === 'to' ? row({ type: 'here', name: 'Ma position' }, 'GPS') : '')
        + [favs.home && row(favs.home, 'Domicile'), favs.work && row(favs.work, 'Travail')].filter(Boolean).join('')
        + store.get('recent', []).map((x) => row(x, x.type === 'stop' ? 'Arrêt récent' : 'Lieu récent')).join('') || '<p class="empty">Tapez un nom d’arrêt, une adresse ou un numéro de ligne.</p>';
    };
    input.addEventListener('input', () => {
      clearTimeout(wait); const q = input.value.trim(); const mine = ++n;
      if (!q) { idle(); return; }
      wait = setTimeout(async () => {
        try {
          const r = await api('search', { q }); if (!live() || mine !== n) return;
          items.length = 0;
          box.innerHTML = (pick === 'any' ? r.lines.map((l) => row({ type: 'line', id: l.id, name: lineName(l) }, l.name, badge(l))).join('') : '')
            + r.places.map((p) => row(p, `${p.type === 'stop' ? 'Arrêt' : 'Adresse ou lieu'}, ${meters(dist(here(), p))}`)).join('') || `<p class="empty">Rien trouvé pour « ${esc(q)} ». Vérifiez l’orthographe ou ajoutez la ville.</p>`;
        } catch (e) { if (live() && mine === n) box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
      }, 280);
    });
    idle(); input.focus();
  },

  trip(_, live) {
    setSheet(state.trip.to ? 2 : 1); const t = state.trip; drawStops([], () => {}); track([]);
    const nameOf = (x) => (x ? esc(x.name) : null);
    view.innerHTML = `<div class="ends"><button class="row" data-act="search" data-pick="from"><span>De</span><strong class="grow">${nameOf(t.from) || 'Ma position'}</strong></button><button class="row" data-act="search" data-pick="to"><span>À</span><strong class="grow">${nameOf(t.to) || '<span class="soft">Choisir une destination</span>'}</strong></button><button class="icon swap" data-act="swap" aria-label="Inverser départ et arrivée">${icon('swap')}</button></div>
      <div class="chips" style="margin-top:12px">${[['now', 'Maintenant'], ['dep', 'Partir à'], ['arr', 'Arriver avant']].map(([k, v]) => `<button class="chip" aria-pressed="${t.when === k}" data-act="when" data-k="${k}">${v}</button>`).join('')}</div>
      ${t.when !== 'now' ? `<label class="lab">Date et heure<input class="field" type="datetime-local" id="when" value="${esc(t.at)}"></label>` : ''}
      <details><summary class="soft">Options${t.avoid.length || t.wheelchair || t.lessWalking ? ` (${t.avoid.length + t.wheelchair + t.lessWalking})` : ''}</summary>
      <div class="chips"><button class="chip" aria-pressed="${t.lessWalking}" data-act="opt" data-k="lessWalking">Moins de marche</button><button class="chip" aria-pressed="${t.wheelchair}" data-act="opt" data-k="wheelchair">Accès fauteuil</button></div>
      <p class="soft" style="margin:10px 0 4px;padding:0">Éviter</p><div class="chips" style="margin-bottom:10px">${Object.entries(MODES).filter(([k]) => k !== 'cable').map(([k, v]) => `<button class="chip" aria-pressed="${t.avoid.includes(k)}" data-act="avoid" data-k="${k}">${v}</button>`).join('')}</div></details><div id="results"></div>`;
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
    setSheet(1); view.innerHTML = `${heading(`<h1>${time(j.departure)} – ${time(j.arrival)}</h1><p class="soft">${mins(j.duration)}, ${mins(j.walking)} à pied${j.co2 != null ? `, ${Math.round(j.co2)} g CO₂` : ''}</p>`)}
      <div class="btns">${guide.active ? '' : '<button class="btn" data-act="start">Démarrer</button>'}<button class="btn alt" data-act="share">Partager l’arrivée</button></div>
      ${j.alerts.map((a) => `<p class="${a.severity}" style="margin-bottom:8px">${esc(alertTitle(a))}${a.kind === 'rider' ? ' (voyageurs)' : ''}</p>`).join('')}
      <div style="margin-top:18px">${stepsHtml(j)}</div>`;
    drawJourney(j); track(j.sections.filter((s) => s.line).map((s) => s.line).filter((l, k, a) => a.findIndex((x) => x.id === l.id) === k).slice(0, 3));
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
        ${state.disruptionsError ? failure(state.disruptionsError) : block('blocking', 'Interruptions') + block('delay', 'Perturbations') + block('stops', 'Arrêts non desservis') + block('info', 'À savoir') || '<p class="empty">Aucune perturbation en cours sur ces modes.</p>'}`;
      for (const s of view.querySelectorAll('summary')) if (open.has(s.textContent)) s.parentElement.open = true;
    };
    current.redraw = draw; draw(); loadDisruptions();
  },

  favs(_, live) {
    setSheet(2); void live;
    const place = (k, n) => `<div class="row"><button class="grow" data-act="${favs[k] ? 'quick' : 'search'}" data-k="${k}" data-pick="${k}"><strong>${n}</strong><span class="soft clip">${favs[k] ? esc(favs[k].name) : 'Ajouter une adresse'}</span></button>${favs[k] ? `<button class="btn alt" data-act="search" data-pick="${k}">Modifier</button>` : ''}</div>`;
    view.innerHTML = `<h1 style="margin-bottom:8px">Favoris</h1>${place('home', 'Domicile')}${place('work', 'Travail')}
      <h2>Lignes</h2>${favs.lines.map((l) => `<button class="row" data-act="line" data-id="${esc(l.id)}">${badge(l)}<span class="grow"><strong>${esc(l.name || lineName(l))}</strong><span class="${lineState(l.id)[0]}">${esc(worst(l.id)?.title || lineState(l.id)[1])}</span></span></button>`).join('') || '<p class="soft">Ouvrez une ligne et touchez l’étoile pour être alerté de ses perturbations.</p>'}
      <h2>Arrêts</h2>${favs.stops.map((s) => `<button class="row" data-act="stop" data-id="${esc(s.id)}"><span class="grow"><strong>${esc(s.name)}</strong></span></button>`).join('') || '<p class="soft">Ouvrez un arrêt et touchez l’étoile pour le retrouver ici.</p>'}
      ${'Notification' in window && Notification.permission === 'default' ? '<div class="btns"><button class="btn alt" data-act="notif">Activer les alertes</button></div><p class="soft">Alertes de descente et perturbations de vos lignes, tant que l’application est ouverte.</p>' : ''}`;
    current.redraw = () => VIEWS.favs(_, live);
  },
};
const chips = () => `<div class="chips">${Object.entries(MODES).map(([k, v]) => `<button class="chip" aria-pressed="${state.modes.has(k)}" data-act="mode" data-k="${k}">${v}</button>`).join('')}</div>`;

/* ---------- Trajets ---------- */
async function compute(live) {
  const t = state.trip; const box = $('#results'); const from = t.from || (state.home && { ...state.home, name: 'Ma position' });
  if (!from) { box.innerHTML = '<p class="empty">Position inconnue. Autorisez la localisation ou choisissez un point de départ.</p>'; return; }
  if (t.when !== 'now' && !t.at) { box.innerHTML = '<p class="empty">Indiquez la date et l’heure.</p>'; return; }
  box.innerHTML = skeleton(4); const mine = (compute.n = (compute.n || 0) + 1);
  const params = { avoid: t.avoid.join(), wheelchair: t.wheelchair ? 1 : '', lessWalking: t.lessWalking ? 1 : '' }; store.set('tripParams', params);
  try {
    const list = await api('journeys', { fromLat: from.lat, fromLon: from.lon, fromName: from.name, toLat: t.to.lat, toLon: t.to.lon, toName: t.to.name, at: t.when === 'now' ? '' : new Date(t.at).getTime(), arriveBy: t.when === 'arr' ? 1 : '', ...params });
    if (!live() || mine !== compute.n) return;
    state.journeys = list; state.dest = t.to;
    if (!list.length) { drawLines([]); box.innerHTML = '<p class="empty">Aucun trajet trouvé. Essayez une autre heure ou retirez une option.</p>'; return; }
    drawJourney(list.find((j) => j.recommended) || list[0]);
    box.innerHTML = list.map((j, i) => {
      const a = j.alerts[0];
      return `<button class="journey" data-act="journey" data-i="${i}">${j.recommended && list.length > 1 ? '<span class="tag">Conseillé</span>' : ''}<div class="times"><span>${time(j.departure)} – ${time(j.arrival)}</span><span>${mins(j.duration)}</span></div><div class="path">${j.sections.filter((s) => s.line || (s.type === 'walk' && s.duration > 90)).map((s) => (s.line ? badge(s.line) : `${icon('walk')}${mins(s.duration)}`)).join(' ')}</div><span class="soft">${j.transfers ? `${j.transfers} correspondance${j.transfers > 1 ? 's' : ''}` : 'Direct'}</span>${a ? `<span class="${a.severity} clip">${esc(alertTitle(a))}${j.alerts.length > 1 ? ` (+${j.alerts.length - 1})` : ''}</span>` : ''}</button>`;
    }).join('');
  } catch (e) { if (live() && mine === compute.n) box.innerHTML = failure(e.message); }
}
function stepsHtml(j) {
  return j.sections.filter((s) => s.type !== 'wait').map((s) => (s.line
    ? `<div class="step" style="--c:${esc(s.line.color)}"><b>${esc(s.from.name)}<span>${time(s.departure)}</span></b><div class="badges">${badge(s.line)}<span>vers ${esc(s.direction)}</span></div>${s.delay > 1 ? `<span class="late">retard ${s.delay} min</span>` : ''}<details><summary>${s.stops.length - 1} arrêt${s.stops.length > 2 ? 's' : ''}, ${mins(s.duration)}</summary>${s.stops.slice(1).map((x) => `<div class="soft">${time(x.at)} ${esc(x.name)}</div>`).join('')}</details><b style="margin-top:4px">Descendre à ${esc(s.to.name)}<span>${time(s.arrival)}</span></b></div>`
    : `<div class="step walk"><b>${esc(s.from?.name)}<span>${time(s.departure)}</span></b><span class="soft">Marcher ${mins(s.duration)} jusqu’à ${esc(s.to?.name)}</span></div>`)).join('') + `<div class="step" style="border-color:transparent;padding-bottom:0"><b>${esc(state.dest?.name)}<span>${time(j.arrival)}</span></b></div>`;
}
function drawJourney(j) {
  drawLines(j.sections.filter((s) => s.path?.length > 1).map((s) => ({ color: s.line?.color, path: s.path, walk: !s.line })));
  drawStops([], () => {}); fit(j.sections.flatMap((s) => s.path || []));
}
function pick(it) {
  const p = current.pick;
  if (it.type === 'line') { go('line', { id: it.id }, { replace: true }); return; }
  const place = it.type === 'here' ? null : { type: it.type, id: it.id, name: it.name, lat: it.lat, lon: it.lon };
  if (place) store.set('recent', [place, ...store.get('recent', []).filter((x) => x.name !== place.name)].slice(0, 6));
  if (p === 'home' || p === 'work') { favs[p] = place; saveFavs(); back('favs'); return; }
  if (p === 'any' && it.type === 'stop' && it.id) { go('stop', { id: it.id }, { replace: true }); return; }
  if (p === 'from') state.trip.from = place;
  else if (place) state.trip.to = place;
  else { if (!state.home) { toast('Position inconnue. Autorisez la localisation.'); return; } state.trip.to = { ...state.home, name: 'Ma position' }; }
  if (p === 'any') go('trip', {}, { replace: true }); else back('trip');
}

/* ---------- Signalement ---------- */
function openReport() {
  const g = guide.active?.j.sections[guide.active.i];
  const lines = new Map(); const stops = new Map();
  const addL = (l) => l && lines.set(l.id, l); const addS = (s) => s?.id && stops.set(s.id, s);
  addL(onboard.line); addL(g?.line); if (g?.line) { addS(g.from); addS(g.to); }
  addL(current.line); (current.lines || []).forEach(addL); addS(current.stop);
  state.nearby.slice(0, 4).forEach((s) => { addS(s); s.lines.slice(0, 12).forEach(addL); }); favs.lines.forEach(addL);
  const line = onboard.line || g?.line || current.line; const stop = current.name === 'stop' ? current.stop : null;
  const d = $('#dialog');
  d.innerHTML = `<div class="head"><h1 class="grow">Que se passe-t-il ?</h1><button class="icon" data-act="closedlg" aria-label="Fermer">${icon('close')}</button></div>
    <label class="lab">Ligne<select class="field" id="r-line"><option value="">Toutes ou aucune</option>${[...lines.values()].map((l) => `<option value="${esc(l.id)}"${l.id === line?.id ? ' selected' : ''}>${esc(lineName(l))}</option>`).join('')}</select></label>
    <label class="lab">Arrêt<select class="field" id="r-stop"><option value="">${line ? 'Dans le véhicule (ma position)' : 'Non précisé'}</option>${[...stops.values()].map((s) => `<option value="${esc(s.id)}"${s.id === stop?.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    <div class="kinds">${Object.entries(state.status.reportTypes).map(([k, v]) => `<button data-act="sendreport" data-k="${k}">${dot(k)}${esc(v)}</button>`).join('')}</div>`;
  d.showModal();
}
async function sendReport(type) {
  const lineId = $('#r-line').value; const stopId = $('#r-stop').value;
  if (!lineId && !stopId) { toast('Choisissez une ligne ou un arrêt.'); $('#r-line').focus(); return; }
  try {
    const p = gps.pos && Date.now() - gps.pos.at < 120e3 ? gps.pos : null;
    const r = await api('reports', null, { device, type, lineId, stopId, ...(p && !stopId && { lat: p.lat, lon: p.lon }) });
    setReports([r, ...state.reports.filter((x) => x.id !== r.id)]); $('#dialog').close(); toast('Merci, les autres voyageurs sont prévenus.');
  } catch (e) { toast(e.message); }
}
function setReports(list) {
  state.reports = list; drawReports(list, (r) => { const d = $('#dialog'); d.innerHTML = `<div class="head"><h1 class="grow">Toujours d’actualité ?</h1><button class="icon" data-act="closedlg" aria-label="Fermer">${icon('close')}</button></div>${reportRow(r)}`; d.showModal(); });
  if (['traffic', 'line'].includes(current?.name)) current.redraw?.();
}

/* ---------- Info trafic, avec alerte sur les lignes favorites ---------- */
async function loadDisruptions() {
  try {
    const list = await api('disruptions'); const fav = new Set(favs.lines.map((l) => l.id)); const seen = new Set(store.get('seen', [])); const first = !loadDisruptions.done;
    state.disruptions = list; state.disruptionsError = null; loadDisruptions.done = true;
    const news = list.filter((d) => d.severity !== 'info' && !d.stopsOnly && !seen.has(d.id) && d.lines.some((l) => fav.has(l.id)));
    if (news.length) { const l = news[0].lines.find((x) => fav.has(x.id)); if (!first) toast(alertTitle({ line: l, title: news[0].title })); notify(`${lineName(l)} perturbé`, news[0].title); }
    store.set('seen', list.map((d) => d.id));
  } catch (e) { if (!state.disruptions.length) state.disruptionsError = e.message; }
  if (['traffic', 'line', 'favs'].includes(current?.name)) current.redraw?.();
}

function notices() {
  $('#notices').innerHTML = `${state.status.demo ? '<div class="notice"><b>Démo</b> Horaires et trafic simulés</div>' : ''}${onboard.line ? `<div class="notice">${badge(onboard.line, true)} Position partagée <button data-act="leave">Arrêter</button></div>` : ''}${gps.error === 'denied' && !state.home ? '<div class="notice">Localisation refusée : carte centrée sur Châtelet</div>' : ''}`;
}
onboard.changed = () => { notices(); if (current?.name === 'line') current.redraw?.(); };

/* ---------- Actions ---------- */
const toggle = (set, k) => (set.has(k) ? set.delete(k) : set.add(k));
const saveTrip = () => { const { avoid, wheelchair, lessWalking } = state.trip; store.set('tripOptions', { avoid, wheelchair, lessWalking }); };
const refreshTrip = () => { const open = view.querySelector('details')?.open; show('trip', {}); if (open) view.querySelector('details').open = true; };
const ACT = {
  back: () => back(), retry: () => { if (current.name === 'traffic') loadDisruptions(); else show(current.name, current.params); },
  search: (d) => go('search', { pick: d.pick || 'any' }), pick: (d) => pick(current.items[d.i]),
  stop: (d) => go('stop', { id: d.id }), line: (d) => go('line', { id: d.id }), 
  mode: (d) => { toggle(state.modes, d.k); if (current.redraw && current.name === 'traffic') current.redraw(); else show(current.name, current.params); },
  locate: () => { startGps(); if (gps.pos) { const p = usable(gps.pos); if (!p) { toast('Vous êtes hors d’Île-de-France : la carte reste sur Paris.'); return; } state.home = p; focus(p); if (current.name === 'around') show('around', {}); } else toast(gps.error === 'denied' ? 'Autorisez la localisation dans les réglages du navigateur.' : 'Recherche de votre position…'); },
  report: openReport, closedlg: () => $('#dialog').close(), sendreport: (d) => sendReport(d.k),
  vote: async (d) => { try { const { report } = await api('vote', null, { device, id: d.id, yes: d.yes === '1' }); setReports(report ? state.reports.map((r) => (r.id === report.id ? report : r)) : state.reports.filter((r) => r.id !== d.id)); toast('Merci, c’est noté.'); if (current.name === 'stop') show('stop', current.params); } catch (e) { toast(e.message); } if ($('#dialog').open) $('#dialog').close(); },
  fav: (d) => { const it = d.kind === 'stop' ? current.stop : current.line; const key = `${d.kind}s`; const i = favs[key].findIndex((x) => x.id === it.id); if (i < 0) favs[key].push(d.kind === 'stop' ? { id: it.id, name: it.name, lat: it.lat, lon: it.lon } : it); else favs[key].splice(i, 1); saveFavs(); const b = view.querySelector('[data-act=fav]'); b.outerHTML = starBtn(d.kind, i < 0); toast(i < 0 ? 'Ajouté aux favoris.' : 'Retiré des favoris.'); },
  to: () => { state.trip.to = current.stop; state.trip.from = null; go('trip'); }, from: () => { state.trip.from = current.stop; state.trip.to = null; go('trip'); },
  swap: () => { const t = state.trip; const me = state.home && { ...state.home, name: 'Ma position' }; [t.from, t.to] = [t.to, t.from || me]; refreshTrip(); },
  when: (d) => { state.trip.when = d.k; if (d.k !== 'now' && !state.trip.at) { const n = new Date(Date.now() + 15 * 60e3); state.trip.at = new Date(n - n.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); } refreshTrip(); },
  opt: (d) => { state.trip[d.k] = !state.trip[d.k]; saveTrip(); refreshTrip(); },
  avoid: (d) => { const s = new Set(state.trip.avoid); toggle(s, d.k); state.trip.avoid = [...s]; saveTrip(); refreshTrip(); },
  quick: (d) => { state.trip.to = favs[d.k]; state.trip.from = null; if (current.name === 'trip') refreshTrip(); else go('trip'); },
  journey: (d) => go('journey', { i: +d.i }),
  start: () => { startGuide(structuredClone(state.journeys[current.params.i]), state.dest); show('journey', current.params); setSheet(0); },
  share: async () => { const j = state.journeys[current.params.i]; const text = `J’arrive à ${state.dest.name} vers ${time(j.arrival)} (${j.sections.filter((s) => s.line).map((s) => lineName(s.line)).join(', ') || 'à pied'}).`; try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Message copié.'); } } catch { /* partage annulé */ } },
  board: () => { if (onboard.line?.id === current.line.id) leave(); else if (!navigator.geolocation || gps.error === 'denied') toast('Autorisez la localisation pour partager la position du véhicule.'); else { leave(); board(current.line); toast('Position partagée anonymement tant que l’app est ouverte.'); } },
  leave, notif: () => Notification.requestPermission().then(() => show('favs', {})),
};
document.addEventListener('change', (e) => { if (e.target.id === 'dir') go('line', { ...current.params, dir: +e.target.value }, { replace: true }); });
document.addEventListener('click', (e) => {
  const gd = e.target.closest('[data-guide]'); if (gd) { guideAct(gd.dataset.guide); return; }
  const tab = e.target.closest('[data-tab]'); if (tab) { go(tab.dataset.tab); return; }
  const a = e.target.closest('[data-act]'); if (a) ACT[a.dataset.act]?.(a.dataset);
  else if (e.target === $('#dialog')) $('#dialog').close();
});
guide.hooks.change = () => { if (guide.active) drawJourney({ sections: guide.active.j.sections.slice(guide.active.i) }); if (!guide.active && current?.name === 'journey') show('journey', current.params); else setSheet(snap); };

/* ---------- Démarrage ---------- */
const usable = (p) => (dist(p, CHATELET) < 100e3 ? { lat: p.lat, lon: p.lon } : null);
gps.listeners.add((p) => {
  const ok = p && usable(p); const first = ok && !state.home;
  // On ne recharge « Autour » qu'après un vrai déplacement
  if (ok && (first || dist(state.home, ok) > 150)) { state.home = ok; if (current?.name === 'around' && !guide.active) show('around', {}); }
  notices();
});
setInterval(tickWaits, 5000);
setInterval(() => { if (!document.hidden) loadDisruptions(); }, 180e3);
const start = location.hash.slice(1);
history.replaceState({ name: TAB[start] === start ? start : 'around', params: {}, depth: 0 }, '', '/');
api('status').then((s) => { state.status = s; notices(); if (current.redraw) current.redraw(); }, (e) => toast(e.message));
show(history.state.name, {}); loadDisruptions(); startGps(); if (resumeGuide()) { guide.hooks.change(); setSheet(0); }
(function listen() {
  const s = new EventSource('/api/events');
  s.addEventListener('reports', (e) => setReports(JSON.parse(e.data)));
  // Le navigateur abandonne si le serveur répond une erreur (redémarrage, réveil) : on relance
  s.addEventListener('error', () => { if (s.readyState === EventSource.CLOSED) setTimeout(listen, 10e3); });
}());
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
map.invalidateSize();
