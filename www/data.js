/* Données : API publique Transitous (MOTIS), sans clé ni serveur. https://transitous.org/sources */
import { atLocal, DAY_START, dist, inFrance, serviceDate, store } from './core.js';
import { find, learnColor, network, networkLine, plainText } from './networks.js';
import { fold, publish, REPORT_TYPES, reports } from './reports.js';

const API = 'https://api.transitous.org/api/';
const NET = 'fr-reseau-urbain-et-interurbain-dile-de-france-mobilites_';
const PARIS = { lat: 48.8587, lon: 2.3474 };
export const nearParis = (p) => dist(p, PARIS) < 100e3;
const RANK = { blocking: 3, delay: 2, info: 0 };
const MODE = { SUBWAY: 'metro', TRAM: 'tram', BUS: 'bus', COACH: 'car', FUNICULAR: 'cable', AERIAL_LIFT: 'cable', FERRY: 'boat' };
const QUERY = { metro: ['SUBWAY'], tram: ['TRAM'], bus: ['BUS'], car: ['COACH'], train: ['REGIONAL_RAIL', 'SUBURBAN', 'REGIONAL_FAST_RAIL', 'LONG_DISTANCE', 'HIGHSPEED_RAIL', 'NIGHT_RAIL'], boat: ['FERRY'], cable: ['FUNICULAR', 'AERIAL_LIFT'] };
const RAIL = ['SUBWAY', 'TRAM', 'REGIONAL_RAIL', 'SUBURBAN', 'REGIONAL_FAST_RAIL'].join();

let table = {}; let byCode = null;
export const setLines = (t) => { table = t; byCode = null; };
const fromTable = (id) => { const l = Object.hasOwn(table, id) && table[id]; return l ? { id, code: l[0], mode: l[1], color: `#${l[2]}`, text: `#${l[3]}`, name: l[4] } : null; };
export const lineById = (id) => fromTable(id) || networkLine(id);

export const idfLines = () => { const o = ['metro', 'rer', 'train', 'tram', 'cable', 'bus', 'car']; return Object.keys(table).map(fromTable).sort((a, b) => o.indexOf(a.mode) - o.indexOf(b.mode) || a.code.localeCompare(b.code, 'fr', { numeric: true })); };

const cache = new Map();
async function call(path, params, ttl = 20e3) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''));
  const key = `${path}?${q}`; const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = (async () => {
    let r;
    try { r = await fetch(API + key, { signal: AbortSignal.timeout(20e3) }); }
    catch { throw new Error(navigator.onLine === false ? 'Vous êtes hors ligne. Le temps réel reviendra avec le réseau.' : 'Le service Transitous ne répond pas. Réessayez dans un instant.'); }
    if (r.status === 429) throw new Error('Trop de demandes. Patientez une minute.');
    if (!r.ok) throw new Error('Le service Transitous a renvoyé une erreur. Réessayez dans un instant.');
    return r.json();
  })();
  if (!ttl) return promise;
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  if (cache.size > 80) cache.delete(cache.keys().next().value);
  return promise;
}

const ms = (s) => { const t = Date.parse(s || ''); return Number.isNaN(t) ? null : t; };
const hex = (c, d) => `#${/^[0-9a-f]{6}$/i.test(c || '') ? c : d}`;
/** « TER 855363 », « TGV INOUI 8816 » : la SNCF donne un numéro de train, pas de ligne. */
const trainKind = (s) => { const m = /^(TER|TGV|OUIGO|INTERCIT[EÉ]S|EST|ICE|FR|FlixBus|NOMAD|TRAIN)\b.*\d{2,}/i.exec(s); return m ? { EST: 'Eurostar', FR: 'Trenitalia', FLIXBUS: 'Flix', 'INTERCITÉS': 'IC', INTERCITES: 'IC' }[m[1].toUpperCase()] || m[1] : s; };
export function lineOf(x) {
  const id = String(x.routeId || '').split('IDFM:').pop(); const known = networkLine(x.routeId); if (known && x.routeColor) learnColor(x.routeId, x.routeColor, x.routeTextColor);
  const own = /^[0-9a-f]{6}$/i.test(x.routeColor || '') && x.routeColor.toLowerCase() !== '4b5563';
  return fromTable(id) || {
    id: x.routeId || `${x.mode}:${x.displayName}`, code: trainKind(x.displayName || x.routeShortName || '?'), name: x.routeLongName || x.agencyName || '',
    mode: MODE[x.mode] || 'train', color: own || !known ? hex(x.routeColor, '4b5563') : known.color, text: own || !known ? hex(x.routeTextColor, 'ffffff') : known.text,
  };
}
export function decode(str, precision = 5) {
  const out = []; let i = 0; let lat = 0; let lon = 0; const f = 10 ** precision;
  const next = () => { let r = 0; let s = 0; let b; do { b = str.charCodeAt(i++) - 63; r += (b & 31) * 2 ** s; s += 5; } while (b >= 32); return r % 2 ? -(r + 1) / 2 : r / 2; };
  while (i < str.length) { lat += next(); lon += next(); out.push([lat / f, lon / f]); }
  return out;
}

/* ---------- Info trafic : accumulée au fil des réponses ---------- */
const seenAlerts = new Map();
const plain = (html) => { if (!html) return ''; const d = new DOMParser().parseFromString(String(html).replace(/<br\s*\/?>|<\/(p|li|div|h\d)>/gi, '\n'), 'text/html'); return d.body.textContent.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim(); };
export function severityOf(a) {
  const t = a.headerText || '';
  if (a.effect === 'NO_SERVICE' || /interrompu|interruption/i.test(t)) return 'blocking';
  if (['SIGNIFICANT_DELAYS', 'REDUCED_SERVICE', 'MODIFIED_SERVICE', 'DETOUR', 'STOP_MOVED'].includes(a.effect) || /perturb|ralenti|retard/i.test(t)) return 'delay';
  return 'info';
}
export function isActive(a, now = Date.now()) {
  const p = a.impactPeriod?.length ? a.impactPeriod : a.communicationPeriod || [];
  return !p.length || p.some((x) => (ms(x.start) ?? 0) <= now && (ms(x.end) ?? Infinity) >= now);
}
/** Un titre « Bus 38 : ... » ne concerne que le 38, même s'il est rattaché à un arrêt partagé. */
export function concerns(title, line) {
  const m = /^(?:métro|metro|rer|bus|tram(?:way)?|ligne|train|transilien|noctilien|car)s?\s+([a-z]?\d+[a-z]*|[a-z]\b)/i.exec(title || '');
  return !m || m[1].toLowerCase() === line.code.toLowerCase();
}
function note(alerts, line, stop) {
  const out = [];
  for (const a of alerts || []) {
    if (!isActive(a)) continue;
    const title = plain(a.headerText) || 'Information'; if (line && !concerns(title, line)) continue;
    const key = `${title}|${(a.descriptionText || '').slice(0, 200)}`;
    const d = seenAlerts.get(key) || { id: key, title, text: plain(a.descriptionText), severity: severityOf(a), works: /MAINTENANCE|CONSTRUCTION/.test(a.cause || '') || /travaux/i.test(title), stopsOnly: a.effect === 'ACCESSIBILITY_ISSUE' || (/non desservi/i.test(title) && !/interromp|interruption/i.test(title)), access: a.effect === 'ACCESSIBILITY_ISSUE', updated: null, lines: [], stops: [] };
    if (line && !d.lines.some((l) => l.id === line.id)) d.lines.push(line);
    if (stop && !d.stops.includes(stop)) d.stops.push(stop);
    d.at = Date.now(); seenAlerts.set(key, d); out.push(d);
  }
  return out;
}
/** Après un changement de région, les perturbations de l'ancienne n'ont plus d'intérêt. */
export const forgetAlerts = () => seenAlerts.clear();
const currentAlerts = () => { for (const [k, d] of seenAlerts) if (Date.now() - d.at > 20 * 60e3) seenAlerts.delete(k); return [...seenAlerts.values()].filter((d) => d.lines.length); };
/* Pôles couvrant ensemble le métro, le RER, les trains et les trams */
const HUBS = [[48.8600, 2.3470], [48.8800, 2.3560], [48.8757, 2.3258], [48.8484, 2.3959], [48.8421, 2.3215], [48.8448, 2.3735], [48.8918, 2.2379], [48.8620, 2.3140], [48.8490, 2.2980], [48.8770, 2.4060], [48.9180, 2.3440], [48.8230, 2.3260], [48.7250, 2.2600], [48.8960, 2.4590]];
async function sweep(p) {
  if (p && !nearParis(p)) { ingest(await call('v5/stoptimes', { center: `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`, radius: 6000, n: 250, language: 'fr' }, 5 * 60e3)); return; }
  const todo = [...HUBS]; let failed = null;
  await Promise.all([1, 2, 3].map(async () => { while (todo.length) { const [lat, lon] = todo.shift(); try { ingest(await call('v5/stoptimes', { center: `${lat},${lon}`, radius: 700, n: 90, mode: RAIL, language: 'fr' }, 5 * 60e3)); } catch (e) { failed = e; } } }));
  if (failed && !seenAlerts.size) throw failed;
}

/* ---------- Passages ---------- */
/** Nom affiché d'une destination, le même partout : au départ d'un arrêt, sur la ligne et dans la fiche horaire. */
const headed = (x) => {
  const end = x.tripTo?.name || ''; const sign = x.headsign || ''; if (!end || !sign) return sign || end;
  // Au terminus, certains réseaux laissent la girouette du trajet qui s'achève : « vers ici » n'a pas de sens
  return String(x.routeId || '').startsWith(NET) || !/[^\d\s]/.test(sign) || (x.place && plainText(x.place.name).startsWith(plainText(sign))) ? end : sign;
};
/** Ce que les passages disent de chaque course. Utile quand plusieurs courses nous reviennent collées (voir ownPart). */
const trips = new Map();
export function departure(x) {
  const p = x.place; const at = ms(p.departure) ?? ms(p.arrival); const aimed = ms(p.scheduledDeparture) ?? ms(p.scheduledArrival);
  const line = lineOf(x); const way = { destination: headed(x), dir: String(x.directionId ?? ''), end: x.tripTo?.name || '' };
  if (x.tripId && !trips.has(x.tripId)) { if (trips.size > 6000) trips.clear(); trips.set(x.tripId, { line, ...way }); }
  const cancelled = !!(x.cancelled || x.tripCancelled || p.cancelled); const rail = line.mode === 'rer' || line.mode === 'train';
  return {
    line, trip: x.tripId, ...way, mission: rail && /^[A-Z]{4}$/.test(x.headsign || '') ? x.headsign : '', at, aimed,
    delay: x.realTime && at && aimed ? Math.round((at - aimed) / 60e3) : null, realtime: !!x.realTime, cancelled, platform: rail ? p.track || '' : '',
    atStop: !!x.realTime && !cancelled && ms(p.arrival) != null && ms(p.arrival) <= Date.now() && ms(p.departure) > ms(p.arrival) && at >= Date.now(),
  };
}
function ingest(r) {
  const stops = new Map();
  for (const x of r.stopTimes || []) {
    const p = x.place; const id = p.parentId || p.stopId; const d = departure(x);
    note([...(p.alerts || []), ...(x.alerts || [])], d.line, id);
    if (p.pickupType === 'NOT_ALLOWED' || !d.at || d.at < Date.now() - 45e3) continue;
    const s = stops.get(id) || stops.set(id, { id, name: p.name, lat: p.lat, lon: p.lon, city: '', lines: new Map(), departures: [] }).get(id);
    s.lines.set(d.line.id, d.line); s.departures.push(d);
  }
  return [...stops.values()].map((s) => ({ ...s, lines: [...s.lines.values()], departures: s.departures.sort((a, b) => a.at - b.at) }));
}
async function nearby({ lat, lon }) {
  const la = Number(lat).toFixed(4); const lo = Number(lon).toFixed(4); let stops = [];
  for (const [radius, n] of [[600, 160], [1800, 120], [5000, 80]]) {
    stops = ingest(await call('v5/stoptimes', { center: `${la},${lo}`, radius, n, language: 'fr' }));
    if (stops.length > 1) break;
  }
  return stops.map((s) => ({ ...s, distance: Math.round(dist({ lat: +lat, lon: +lon }, s)) })).sort((a, b) => a.distance - b.distance);
}
async function departures({ stop, time }) {
  const spot = stop[0] === '@'; // gare connue par sa position
  const r = await call('v5/stoptimes', { ...(spot ? { center: stop.slice(1), radius: 300, mode: QUERY.train.join() } : { stopId: stop }), n: 120, time, language: 'fr' }, time ? 600e3 : undefined); const place = r.place || {};
  const groups = ingest(r); const id = place.parentId || place.stopId || groups[0]?.id || stop; const all = groups.flatMap((s) => s.departures).sort((a, b) => a.at - b.at);
  return { stop: { id, name: place.name || groups[0]?.name || 'Arrêt', lat: place.lat, lon: place.lon, city: '', lines: [...new Map(all.map((d) => [d.line.id, d.line])).values()] }, departures: all };
}

/* ---------- Journée complète d'un arrêt : fiches horaires, premiers et derniers départs, mode hors ligne ---------- */
const modesOf = (m) => (['bus', 'car'].includes(m) ? ['BUS', 'COACH'] : m === 'rer' ? QUERY.train : QUERY[m] || []);
/** Version compacte : { lines, ends, rows: [ligne, sens, heure, terminus, course, supprimé] }, sans les arrivées au terminus ni les doublons. */
export function boardOf(r, { from, to }, asked) {
  const lines = []; const ends = []; const rows = []; const seen = new Set(); const at = (list, k, v, key) => { let i = list.findIndex((x) => key(x) === k); if (i < 0) i = list.push(v) - 1; return i; };
  for (const x of r.stopTimes || []) {
    const p = x.place; const d = departure(x); const aimed = ms(p.scheduledDeparture) ?? d.at; if (p.pickupType === 'NOT_ALLOWED' || !d.at || aimed < from || aimed >= to) continue;
    const l = at(lines, d.line.id, d.line, (y) => y.id); const e = at(ends, d.destination, d.destination, (y) => y); const dir = x.directionId ?? ''; const k = `${l}|${dir}|${aimed}|${e}`; if (seen.has(k)) continue;
    seen.add(k); rows.push([l, String(dir), d.at, e, d.trip, d.cancelled ? 1 : 0]);
  }
  const place = r.place || {}; const first = r.stopTimes?.[0]?.place || {};
  return { stop: asked, name: place.name || first.name || 'Arrêt', lat: place.lat ?? first.lat, lon: place.lon ?? first.lon, seen: Date.now(), lines, ends, rows: rows.sort((a, b) => a[2] - b[2]) };
}
const boards = new Map();
/** Autour d'un point, un même véhicule passe à plusieurs arrêts : on ne garde, par ligne et par sens, que l'arrêt le plus proche. */
export function oneStop(r, near) {
  const [lat, lon] = near.split(',').map(Number); const best = new Map(); const k = (x) => `${departure(x).line.id}|${x.directionId ?? ''}`;
  r.stopTimes = (r.stopTimes || []).filter((x) => x.place.pickupType !== 'NOT_ALLOWED');
  for (const x of r.stopTimes) { const p = x.place; const d = dist({ lat, lon }, p); const b = best.get(k(x)); if (!b || d < b.d) best.set(k(x), { d, id: p.parentId || p.stopId, name: p.name }); }
  r.stopTimes = r.stopTimes.filter((x) => best.get(k(x)).id === (x.place.parentId || x.place.stopId)); return best;
}
async function day({ stop, date = serviceDate(), mode, near }) {
  const key = [stop, date, modesOf(mode).join(), near ? 1 : ''].join('|'); const hit = boards.get(key); if (hit && Date.now() - hit.at < 10 * 60e3) return hit.board;
  const next = new Date(`${date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1); const from = atLocal(date, DAY_START); const to = atLocal(next.toISOString().slice(0, 10), DAY_START); const spot = near || (stop[0] === '@' && stop.slice(1));
  const r = await call('v5/stoptimes', { ...(spot ? { center: spot, radius: near ? 400 : 300 } : { stopId: stop }), mode: modesOf(mode).join() || (spot && !near ? QUERY.train.join() : null), time: new Date(from).toISOString(), window: (to - from) / 1000, n: 1, withAlerts: 'false', language: 'fr' }, 0);
  const kept = near ? oneStop(r, near) : null; const board = boardOf(r, { from, to }, stop); if (kept) board.spots = kept; boards.set(key, { at: Date.now(), board }); if (boards.size > 12) boards.delete(boards.keys().next().value); return board;
}
/** Sens de circulation d'une ligne dans une journée : [{ dir, ends: [{ name, mark, count }], rows: [{ at, trip, mark, cancelled }] }]. La branche principale n'a pas de repère, les autres sont notées a, b, c… */
export function directionsOf(board, lineId) {
  const n = board.lines.findIndex((l) => l.id === lineId); const rows = board.rows.filter((r) => r[0] === n); const known = rows.some((r) => r[1] !== ''); const by = new Map();
  for (const r of rows) { const k = known ? r[1] : board.ends[r[3]]; (by.get(k) || by.set(k, []).get(k)).push(r); }
  return [...by].map(([dir, list]) => {
    const count = new Map(); for (const r of list) count.set(r[3], (count.get(r[3]) || 0) + 1);
    const ends = [...count].sort((a, b) => b[1] - a[1]).map(([e, c], i) => ({ e, name: board.ends[e], count: c, mark: i ? (i < 27 ? String.fromCharCode(96 + i) : '*') : '' })); const mark = new Map(ends.map((x) => [x.e, x.mark]));
    return { dir, ends: ends.map(({ e, ...x }) => x), rows: list.map((r) => ({ at: r[2], to: board.ends[r[3]], trip: r[4] || '', mark: mark.get(r[3]), cancelled: !!r[5] })) };
  }).sort((a, b) => a.dir.localeCompare(b.dir));
}
/** Journée d'une ligne à un arrêt, dans les deux sens : l'arrêt d'en face porte parfois un autre nom ou un autre numéro. */
async function timetable({ stop, line: l, date }) {
  const pick = (b) => directionsOf(b, b.lines.find((x) => x.id === l.id)?.id || b.lines.find((x) => sameLine(l, { line: x, destination: '' }) && plainText(x.code) === plainText(l.code))?.id);
  // Sans arrêt précisé, le premier de l'annuaire où la ligne passe ce jour-là
  const at = stop ? [stop] : networkLine(l.id)?.stops || []; if (!at.length) throw new Error('Aucun arrêt connu pour cette ligne.'); let board; let dirs = [];
  for (const s of at.slice(0, 3)) { board = await day({ stop: s, date, mode: l.mode }); dirs = pick(board); if (dirs.length) break; }
  if (dirs.length === 1 && board.lat) { const b = await day({ stop, date, mode: l.mode, near: `${board.lat.toFixed(5)},${board.lon.toFixed(5)}` }).catch(() => null); const other = b ? pick(b).filter((d) => d.dir !== dirs[0].dir).map((d) => { const s = [...b.spots].find(([k]) => k.endsWith(`|${d.dir}`) && b.lines.some((x) => x.code === l.code && k === `${x.id}|${d.dir}`))?.[1]; return { ...d, stop: s?.id, at: s?.name }; }) : []; if (dirs[0].dir !== '' && other.length) dirs = [...dirs, ...other].sort((x, y) => x.dir.localeCompare(y.dir)); }
  if (dirs.length === 1 && dirs[0].dir) {
    // L'autre sens passe plus loin : on prend son arrêt le plus proche, et on le dit
    const other = await (async () => {
      const r = await line({ id: l.id, stop: board.stop }); const v = [...r.variants, ...await opposite({ id: l.id, ...r })].find((x) => x.dir && x.dir !== dirs[0].dir); if (!v) return [];
      const near = (await run(v.trip)).stops.slice(0, -1).filter((s) => s.id).sort((a, b) => dist(a, board) - dist(b, board))[0]; if (!near) return [];
      return pick(await day({ stop: near.id, date, mode: l.mode })).filter((d) => d.dir !== dirs[0].dir).map((d) => ({ ...d, stop: near.id, at: near.name }));
    })().catch(() => []); dirs = [...dirs, ...other].sort((a, b) => a.dir.localeCompare(b.dir));
  }
  return { board, dirs };
}
/** Départs à venir tirés d'une journée enregistrée : même forme que departures(). */
export function departuresFrom(board, now = Date.now()) {
  const all = board.rows.filter((r) => r[2] >= now - 30e3).map((r) => ({ line: board.lines[r[0]], destination: board.ends[r[3]], at: r[2], trip: '', mission: '', delay: null, realtime: false, cancelled: false, platform: '', atStop: false }));
  return { stop: { id: board.stop, name: board.name, lat: board.lat, lon: board.lon, city: '', lines: board.lines }, departures: all };
}
/** Dernier passage de chaque ligne vers chaque terminus : « ligne|terminus » -> passage. */
export function lastOf(board) { const out = new Map(); for (const r of board.rows) if (!r[5]) out.set(`${board.lines[r[0]].id}|${board.ends[r[3]]}`, { at: r[2], trip: r[4] || '' }); return out; }

/* ---------- Ligne et course ---------- */
const placeOf = (p) => ({ id: p.parentId || p.stopId || null, name: p.name, lat: p.lat, lon: p.lon, arr: ms(p.arrival), dep: ms(p.departure), at: ms(p.arrival) ?? ms(p.departure), aimed: ms(p.scheduledArrival) ?? ms(p.scheduledDeparture), aimedDep: ms(p.scheduledDeparture), cancelled: !!p.cancelled, track: p.track || '' });
/** Rang, dans le tracé, du point le plus proche de chaque arrêt, sans jamais revenir en arrière. */
export function alongPath(path, stops) {
  let from = 0;
  return stops.map((s) => {
    let best = from; let d = Infinity;
    for (let k = from; k < path.length; k++) { const x = Math.hypot(path[k][0] - s.lat, (path[k][1] - s.lon) * 0.66); if (x < d) { d = x; best = k; } else if (d < 0.003 && x > d + 0.01) break; }
    from = best; return best;
  });
}
/** Certains réseaux décrivent la journée d'un bus comme une seule course : on garde le trajet en cours, entre deux pauses en terminus. */
export function currentPart(r, now = Date.now()) {
  if (r.stops.length <= 90) return r;
  const pause = r.stops.flatMap((s, i) => (i && i < r.stops.length - 1 && s.dep - s.arr >= 180e3 ? [i] : []));
  const a = pause.filter((i) => r.stops[i].arr <= now).at(-1) ?? 0; const b = pause.find((i) => i > a) ?? r.stops.length - 1;
  return cut(r, a, b);
}
/** Certains réseaux collent toutes les rotations d'un véhicule en une seule course. L'identifiant donne l'heure de départ de la bonne :
 *  on garde de là jusqu'à son terminus. Renvoie null si rien ne permet de la retrouver. */
export function ownPart(r, known) {
  const [, y, m, d, h, min] = /^(\d{4})(\d\d)(\d\d)_(\d\d):(\d\d)/.exec(r.id) || []; if (!y) return null;
  const start = atLocal(`${y}-${m}-${d}`, 12) + ((h - 12) * 60 + +min) * 60e3; const last = r.stops.length - 1;
  const a = r.stops.findIndex((s, i) => i < last && Math.abs((s.aimedDep ?? s.dep) - start) < 60e3); if (a < 0) return null;
  const rest = (i) => (r.stops[i].aimedDep ?? r.stops[i].dep) - (r.stops[i].aimed ?? r.stops[i].arr); const after = r.stops.map((s, i) => i).slice(a + 1); const inner = after.filter((i) => i < last);
  const ends = known?.end ? after.filter((i) => plainText(r.stops[i].name) === plainText(known.end)) : [];
  const b = ends.find((i) => i < last && rest(i) >= 60e3) ?? (a === 0 && ends.includes(last) ? last : ends[0]) ?? inner.find((i) => rest(i) >= 180e3) ?? last;
  if (!a && b === last) return { ...r, ...known }; return { ...cut(r, a, b), ...known };
}
function cut(r, a, b) {
  const at = alongPath(r.path, r.stops); const path = r.path.slice(at[a], at[b] + 1); const part = r.stops.slice(a, b + 1);
  return { ...r, stops: part, path: path.length > 2 ? path : part.map((s) => [s.lat, s.lon]), destination: r.stops[b].name, end: r.stops[b].name };
}
async function run(tripId) {
  const t = await call('v5/trip', { tripId, language: 'fr' }); const l = t.legs?.[0]; if (!l) throw new Error('Cette course n’est plus disponible.');
  const line = lineOf(l); const places = [l.from, ...(l.intermediateStops || []), l.to];
  note(l.alerts, line, null); places.forEach((p) => note(p.alerts, line, p.parentId || p.stopId));
  const path = decode(l.legGeometry.points, l.legGeometry.precision); const stops = places.map(placeOf); // tracé absent : ligne droite d'arrêt en arrêt
  const r = { id: tripId, line, destination: headed(l) || l.to.name, dir: String(l.directionId ?? ''), end: l.to.name, realtime: !!l.realTime, cancelled: !!l.cancelled, stops, path: path.length > 2 ? path : stops.map((s) => [s.lat, s.lon]) };
  return ownPart(r, trips.get(tripId)) || currentPart(r);
}
/* Une même course publiée par deux sources n'est gardée qu'une fois, parfois sous l'autre identifiant : on la reconnaît à son numéro et à son trajet. */
const kindOf = (m) => ({ rer: 'rail', train: 'rail', bus: 'road', car: 'road' })[m] || m;
const placeWords = (s) => plainText(s).split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !/^(gare|ville|sncf|saint|sainte|routiere|centre|cars?|ligne|vers|college|lycee)$/.test(w));
export function sameLine(l, d) {
  if (d.line.id === l.id) return true; if (kindOf(l.mode) !== kindOf(d.line.mode)) return false;
  const rail = kindOf(l.mode) === 'rail'; if (!rail && plainText(l.code) !== plainText(d.line.code)) return false;
  const known = new Set(placeWords(l.name)); return placeWords(`${d.destination} ${rail ? '' : d.line.name}`).some((w) => known.has(w));
}
/** Une entrée par sens et par destination. « GARE DE TOURS » et « Gare de Tours » n'en font qu'une. */
const sameWay = (a, b) => a.dir === b.dir && plainText(a.destination) === plainText(b.destination);
function waysOf(list, id, variants = []) {
  const wanted = networkLine(id); const exact = list.some((d) => d.line.id === id);
  for (const d of list) if ((exact || !wanted ? d.line.id === id : sameLine(wanted, d)) && !d.cancelled && d.trip && !variants.some((v) => sameWay(v, d))) variants.push({ trip: d.trip, destination: d.destination, dir: d.dir, end: d.end });
  return variants;
}
/** Le sens inverse, quand l'arrêt n'en dessert qu'un : on le cherche au terminus, où les véhicules repartent, puis en face et au départ. */
async function opposite({ id, run: r, variants }) {
  if (!r || new Set(variants.map((v) => v.dir)).size > 1 || (!r.dir && variants.length > 1)) return [];
  const spots = [r.stops.at(-1), r.stops[Math.floor(r.stops.length / 2)], r.stops[0]];
  for (const p of spots) {
    const x = await call('v5/stoptimes', { center: `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`, radius: 400, n: 150, mode: modesOf(r.line.mode).join(), language: 'fr' }, 60e3).catch(() => null); if (!x) continue;
    const found = waysOf(ingest(x).flatMap((s) => s.departures).sort((a, b) => a.at - b.at), id).filter((v) => (r.dir ? v.dir && v.dir !== r.dir : !sameWay(v, r) && plainText(v.end) !== plainText(r.end))); if (found.length) return found;
  }
  return [];
}
async function line({ id, stop, trip }) {
  const variants = []; const collect = (list) => waysOf(list, id, variants);
  const at = networkLine(id)?.stops || [];
  for (const s of new Set([stop, ...at].filter(Boolean))) {
    if (variants.length || (trip && s !== stop)) break;
    const r = await departures({ stop: s }).catch((e) => { if (at.length > 1 || trip) return null; throw e; });
    if (r) { collect(r.departures); if (variants.length) stop = r.stop.id; }
  }
  if (!variants.length && !trip && at.length) {
    // Ligne scolaire ou de semaine, ou arrêt trop fréquenté : on regarde le prochain mardi matin
    const d = new Date(Date.now() + 864e5); while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(5, 30, 0, 0);
    for (const s of at) { if (variants.length) break; const r = await departures({ stop: s, time: d.toISOString() }).catch(() => null); if (r) { collect(r.departures); stop = r.stop.id; } }
  }
  if (!variants.length && !trip && fromTable(id)) {
    // Aucun arrêt connu : l'open data donne ceux de la ligne
    const r = await fetch(`https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets/arrets-lignes/records?limit=40&select=stop_id&where=${encodeURIComponent(`id="IDFM:${id.replace(/\W/g, '')}"`)}`, { signal: AbortSignal.timeout(15e3) }).then((x) => x.json()).catch(() => null);
    const ids = (r?.results || []).map((x) => x.stop_id);
    for (const i of [Math.floor(ids.length / 2), Math.floor(ids.length / 4), Math.floor(ids.length * 0.75), 1]) {
      if (!ids[i] || variants.length) continue;
      const res = await departures({ stop: NET + ids[i] }).catch(() => null); if (res) { collect(res.departures); stop = res.stop.id; }
    }
  }
  const chosen = trip || variants[0]?.trip;
  const known = lineById(id) || store.get('favs', {}).lines?.find((l) => l.id === id);
  if (!chosen && !known) throw new Error('Aucun passage trouvé pour cette ligne en ce moment.');
  if (!chosen) return { line: known, run: null, variants: [], stop };
  const r = await run(chosen);
  const mine = variants.find((v) => v.trip === chosen) || variants.find((v) => sameWay(v, r)); if (mine) mine.trip = chosen; else variants.unshift({ trip: chosen, destination: r.destination, dir: r.dir, end: r.end });
  const named = networkLine(id); if (named && r.line.id !== id) r.line = { ...named, net: undefined };
  return { line: r.line, run: r, variants, stop: stop || r.stops[Math.floor(r.stops.length / 2)].id };
}

/** Véhicules visibles : tronçons en cours, avec leur vrai tracé et leurs heures. */
async function vehicles({ min, max }) {
  const now = Date.now(); const t = Math.floor(now / 15e3) * 15e3; const iso = (x) => new Date(x).toISOString();
  const rows = await call('v5/map/trips', { zoom: 16, min, max, startTime: iso(t - 30e3), endTime: iso(t + 120e3), precision: 5 }, 14e3);
  const out = new Map();
  for (const x of rows) {
    const trip = x.trips?.[0]; const start = ms(x.departure); const end = ms(x.arrival); if (!trip || !start || !end) continue;
    const v = out.get(trip.tripId) || out.set(trip.tripId, { id: trip.tripId, line: mapLine(x, trip), realtime: !!x.realTime, legs: [] }).get(trip.tripId);
    v.legs.push({ start, end, path: decode(x.polyline, 5), from: x.from.name, to: x.to.name, delay: Math.round((end - (ms(x.scheduledArrival) ?? end)) / 60e3) });
  }
  return [...out.values()].map((v) => ({ ...v, legs: v.legs.sort((a, b) => a.start - b.start) }));
}
function mapLine(x, trip) {
  // Cette réponse n'a pas d'identifiant de ligne : mode + indice + couleur le retrouvent
  if (!byCode) { byCode = new Map(); for (const id of Object.keys(table)) { const l = fromTable(id); const k = `${l.code}|${l.color}`; byCode.set(k, byCode.has(k) ? null : l); } }
  const base = lineOf({ mode: x.mode, displayName: trip.displayName || trip.routeShortName, routeColor: x.routeColor, routeTextColor: x.routeTextColor });
  const known = byCode.get(`${base.code}|${base.color.toLowerCase()}`);
  return known || base;
}

/* ---------- Vélos en libre-service ---------- */
const BIKES = new Set(['BICYCLE', 'CARGO_BICYCLE']); const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
/** Stations et vélos isolés. Les emplacements vides des vélos sans borne sont écartés : ils n'apprennent rien. */
export function bikesOf({ providers = [], stations = [], vehicles = [] }) {
  const brands = new Map(providers.map((p) => [p.id, { name: p.name === 'Paris' ? 'Vélib’' : String(p.name || '').replace(/ (Paris Proper|paris|lyon|Technology AB)$/i, ''), kinds: new Map((p.vehicleTypes || []).map((t) => [t.id, t])) }]));
  const loose = new Set(vehicles.map((v) => v.providerId)); const out = [];
  const isBike = (b, id) => !b.kinds.has(id) || BIKES.has(b.kinds.get(id).formFactor);
  for (const s of stations) {
    const b = brands.get(s.providerId); if (!b || !s.formFactors?.some((f) => BIKES.has(f))) continue;
    const kinds = Object.entries(s.vehicleTypesAvailable || {}).filter(([id]) => isBike(b, id)); const open = s.isRenting !== false;
    const count = !open ? 0 : kinds.length ? kinds.reduce((n, [, x]) => n + x, 0) : s.formFactors.every((f) => BIKES.has(f)) ? s.numVehiclesAvailable || 0 : 0;
    if (loose.has(s.providerId) && !count) continue;
    out.push({ id: `${s.providerId}|${s.id}`, lat: s.lat, lon: s.lon, station: true, brand: b.name, name: /^id_|^[\d\W]*$/.test(s.name || '') || loose.has(s.providerId) ? 'Emplacement de vélos' : s.name, count, open, electric: kinds.filter(([id]) => /ELECTRIC/.test(b.kinds.get(id)?.propulsionType || '')).reduce((n, [, x]) => n + x, 0), docks: Object.keys(s.vehicleDocksAvailable || {}).length ? sum(s.vehicleDocksAvailable) : null });
  }
  for (const v of vehicles) if (BIKES.has(v.formFactor) && !v.stationId && !v.isReserved && !v.isDisabled && brands.has(v.providerId)) out.push({ id: `${v.providerId}|${v.id}`, lat: v.lat, lon: v.lon, station: false, brand: brands.get(v.providerId).name, name: 'Vélo en libre-service', count: 1, open: true, electric: /ELECTRIC/.test(v.propulsionType || '') ? 1 : 0, docks: null });
  return out;
}
const bikes = async ({ min, max }) => bikesOf(await call('v1/rentals', { min, max, withZones: 'false' }, 60e3));

/* ---------- Recherche ---------- */
export function searchLines(q) {
  const kind = /^(métro|metro|rer|train|transilien|tram|bus|car)\b/i.exec(q)?.[1].toLowerCase().replace('é', 'e').replace('transilien', 'train');
  const n = q.toLowerCase().replace(/^(ligne|métro|metro|rer|train|transilien|tram|bus|car)\s+/, '').trim(); const order = ['metro', 'rer', 'train', 'tram', 'bus', 'car', 'cable'];
  if (!n || n.length > 12) return [];
  return Object.keys(table).map(fromTable).filter((l) => l.code.toLowerCase().startsWith(n) && (!kind || l.mode === kind)).sort((a, b) => a.code.length - b.code.length || order.indexOf(a.mode) - order.indexOf(b.mode)).slice(0, 6);
}
async function search({ q, lat, lon }) {
  const c = lat ? { lat, lon } : PARIS;
  const r = q.length < 2 ? [] : await call('v1/geocode', { text: q, language: 'fr', place: `${Number(c.lat).toFixed(2)},${Number(c.lon).toFixed(2)}`, placeBias: 5 }, 3600e3).catch((e) => { if (find(q, c).nets.length || find(q, c).lines.length || searchLines(q).length) return []; throw e; });
  const seen = new Set(); const local = find(q, c); const idf = nearParis(c) || /\b(paris|idf|ratp|transilien)\b/i.test(q) ? searchLines(q.replace(/\b(paris|idf|ratp)\b/gi, '').trim()) : [];
  return {
    nets: local.nets, lines: [...idf, ...local.lines].slice(0, 10),
    places: r.filter(inFrance).map((p) => {
      const city = p.areas?.find((a) => a.default)?.name || ''; const street = p.type === 'ADDRESS' && p.houseNumber ? `${p.houseNumber} ${p.street || p.name}` : p.name;
      return { type: p.type === 'STOP' ? 'stop' : 'place', id: p.type === 'STOP' ? p.id : null, name: city && !street.includes(city) ? `${street}, ${city}` : street, lat: p.lat, lon: p.lon };
    }).filter((p) => { const k = `${p.type}${p.name}`; return !seen.has(k) && seen.add(k); }).slice(0, 12),
  };
}

/* ---------- Itinéraires ---------- */
export function journeyOf(it, from, to) {
  const start = ms(it.startTime); const end = ms(it.endTime);
  const spot = (p) => ({ id: p.parentId || p.stopId || null, name: p.name === 'START' ? from : p.name === 'END' ? to : p.name, lat: p.lat, lon: p.lon });
  const sections = it.legs.map((l) => {
    const a = ms(l.startTime); const b = ms(l.endTime); const ride = !!l.routeId || !!l.tripId;
    const bike = l.mode === 'RENTAL' || l.mode === 'BIKE'; const r = l.rental || {};
    const s = { type: ride ? 'transit' : bike ? 'bike' : 'walk', from: spot(l.from), to: spot(l.to), departure: a, arrival: b, duration: Math.round((b - a) / 1000), delay: ride && l.realTime ? Math.round((a - (ms(l.scheduledStartTime) ?? a)) / 60e3) : 0, path: l.legGeometry ? decode(l.legGeometry.points, l.legGeometry.precision) : [] };
    if (bike) { s.brand = l.mode === 'BIKE' ? '' : r.systemName === 'Paris' ? 'Vélib’' : r.systemName || 'libre-service'; s.from.name = r.fromStationName || s.from.name || 'Vélo'; s.to.name = r.toStationName || s.to.name || to; }
    if (!ride) return s;
    const ln = lineOf(l); const places = [l.from, ...(l.intermediateStops || []), l.to];
    return { ...s, line: ln, trip: l.tripId, direction: l.tripTo?.name || l.headsign || '', platform: ['rer', 'train'].includes(ln.mode) ? l.from.track || '' : '', cancelled: !!l.cancelled, realtime: !!l.realTime, stops: places.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon, at: ms(p.arrival) ?? ms(p.departure) })), raw: { line: l.alerts, ends: [...(l.from.alerts || []), ...(l.to.alerts || [])] } };
  }).filter((s) => s.line || s.duration > 20);
  return { departure: start, arrival: end, duration: it.duration, transfers: Math.max(0, sections.filter((s) => s.line).length - 1), biking: sections.filter((s) => s.type === 'bike').reduce((t, s) => t + s.duration, 0), walking: sections.filter((s) => s.type === 'walk').reduce((t, s) => t + s.duration, 0), sections };
}
/** Croise un trajet avec l'info trafic et les signalements des voyageurs. */
export function annotate(journeys, live, arriveBy = false) {
  for (const j of journeys) {
    j.alerts = []; let risk = 0;
    for (const s of j.sections.filter((x) => x.line)) {
      const { line: all = [], ends = [] } = s.raw || {}; delete s.raw;
      const here = new Set(note(ends, s.line, null).map((d) => d.id));
      for (const d of [...note(all, s.line, null), ...note(ends, s.line, null)]) {
        if (!RANK[d.severity] || (d.stopsOnly && !here.has(d.id)) || j.alerts.some((a) => a.id === d.id)) continue;
        j.alerts.push({ id: d.id, kind: 'official', severity: d.severity, title: d.title, line: s.line }); risk += RANK[d.severity] * (d.stopsOnly ? 1 : 4);
      }
      for (const r of live) {
        if (r.line?.id !== s.line.id || r.type === 'clear') continue;
        j.alerts.push({ id: r.id, kind: 'rider', severity: 'delay', title: REPORT_TYPES[r.type].label + (r.stop ? ` à ${r.stop.name}` : ''), line: s.line });
        risk += r.type === 'heat' || r.type === 'access' ? 0.5 : Math.min(4, 1 + r.up);
      }
      if (s.delay >= 3) risk += s.delay / 3;
      if (s.cancelled) { risk += 60; j.alerts.unshift({ id: `x${s.trip}`, kind: 'official', severity: 'blocking', title: 'Passage supprimé', line: s.line }); }
    }
    j.risk = risk; j.alerts.sort((a, b) => RANK[b.severity] - RANK[a.severity]);
  }
  // « Conseillé » : arrivée la plus tôt une fois les risques convertis en minutes
  // Avec une heure d'arrivée imposée, c'est le départ le plus tardif qui compte
  const cost = (j) => (arriveBy ? -j.departure : j.arrival) + j.risk * 60e3; const best = journeys.reduce((b, j) => (!b || cost(j) < cost(b) ? j : b), null);
  for (const j of journeys) j.recommended = j === best;
  return journeys;
}
/** Options de trajet, dans les termes de l'API. L'alerte de départ les reprend telles quelles. */
export function planOptions(p) {
  const avoid = String(p.avoid || '').split(',').filter(Boolean); const m = { rental: 'WALK,RENTAL', own: 'WALK,BIKE' }[p.bike]; const near = p.lessWalking ? 480 : m ? 1200 : null;
  return {
    transitModes: avoid.length ? Object.entries(QUERY).filter(([k]) => !avoid.includes(k)).flatMap(([, v]) => v).join() : null,
    pedestrianProfile: p.wheelchair ? 'WHEELCHAIR' : null, maxPreTransitTime: near, maxPostTransitTime: p.bike === 'own' && !p.lessWalking ? null : near,
    ...(m && { preTransitModes: m, directModes: m, maxDirectTime: 2700 }), ...(p.bike === 'rental' && { postTransitModes: m, preTransitRentalFormFactors: 'BICYCLE', postTransitRentalFormFactors: 'BICYCLE', directRentalFormFactors: 'BICYCLE' }),
  };
}
async function journeys(p) {
  const r = await call('v5/plan', {
    fromPlace: `${p.fromLat},${p.fromLon}`, toPlace: `${p.toLat},${p.toLon}`, time: new Date(Number(p.at) || Date.now()).toISOString(), arriveBy: p.arriveBy ? 'true' : null, language: 'fr', numItineraries: 5, ...planOptions(p),
  }, 25e3);
  const names = [p.fromName || 'Départ', p.toName || 'Arrivée']; const walk = (r.direct || []).filter((i) => i.duration < 40 * 60);
  const list = structuredClone([...r.itineraries || [], ...walk]).map((i) => journeyOf(i, ...names)).filter((j) => j.sections.length);
  return annotate(list.sort((a, b) => (p.arriveBy ? b.departure - a.departure || a.arrival - b.arrival : a.arrival - b.arrival || b.departure - a.departure)).slice(0, 8), reports.active(), !!p.arriveBy);
}

const ROUTES = {
  nearby, departures, day, timetable, line, opposite, vehicles, bikes, search, journeys, trip: ({ id }) => run(id),
  disruptions: async ({ all, at }) => { if (all) await sweep(at); else for (const s of store.get('favs', {}).lines?.map((l) => l.stop).filter(Boolean).slice(0, 4) || []) await departures({ stop: s }).catch(() => {}); return currentAlerts(); },
};
export const api = (name, params = {}) => ROUTES[name](params);
export { fold, network, publish };
