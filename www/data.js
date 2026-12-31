/* Données : API publique Transitous (MOTIS), sans clé ni serveur. https://transitous.org/sources */
import { dist, store } from './core.js';
import { fold, publish, REPORT_TYPES, reports } from './reports.js';

const API = 'https://api.transitous.org/api/';
const NET = 'fr-reseau-urbain-et-interurbain-dile-de-france-mobilites_';
const PARIS = { lat: 48.8587, lon: 2.3474 };
export const inFrance = (p) => p.lat > 41.2 && p.lat < 51.2 && p.lon > -5.3 && p.lon < 9.7;
export const nearParis = (p) => dist(p, PARIS) < 100e3;
const RANK = { blocking: 3, delay: 2, info: 0 };
const MODE = { SUBWAY: 'metro', TRAM: 'tram', BUS: 'bus', COACH: 'car', FUNICULAR: 'cable', AERIAL_LIFT: 'cable' };
const QUERY = { metro: ['SUBWAY'], tram: ['TRAM'], bus: ['BUS'], car: ['COACH'], train: ['REGIONAL_RAIL', 'SUBURBAN', 'REGIONAL_FAST_RAIL', 'LONG_DISTANCE', 'HIGHSPEED_RAIL', 'NIGHT_RAIL'], cable: ['FUNICULAR', 'AERIAL_LIFT'] };
const RAIL = ['SUBWAY', 'TRAM', 'REGIONAL_RAIL', 'SUBURBAN', 'REGIONAL_FAST_RAIL'].join();

let table = {};
export async function loadLines() { table = await (await fetch('lines.json')).json(); }
export const setLines = (t) => { table = t; };
const fromTable = (id) => { const l = Object.hasOwn(table, id) && table[id]; return l ? { id, code: l[0], mode: l[1], color: `#${l[2]}`, text: `#${l[3]}`, name: l[4] } : null; };
export const lineById = fromTable;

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
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  if (cache.size > 80) cache.delete(cache.keys().next().value);
  return promise;
}

const ms = (s) => { const t = Date.parse(s || ''); return Number.isNaN(t) ? null : t; };
const hex = (c, d) => `#${/^[0-9a-f]{6}$/i.test(c || '') ? c : d}`;
export function lineOf(x) {
  const id = String(x.routeId || '').split('IDFM:').pop();
  return fromTable(id) || {
    id: x.routeId || `${x.mode}:${x.displayName}`, code: (x.displayName || x.routeShortName || '?').replace(/^TGV INOUI.*/, 'TGV'), name: x.routeLongName || x.agencyName || '',
    mode: MODE[x.mode] || 'train', color: hex(x.routeColor, '4b5563'), text: hex(x.routeTextColor, 'ffffff'),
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
export function departure(x) {
  const p = x.place; const at = ms(p.departure) ?? ms(p.arrival); const aimed = ms(p.scheduledDeparture) ?? ms(p.scheduledArrival);
  const line = lineOf(x); const cancelled = !!(x.cancelled || x.tripCancelled || p.cancelled); const rail = line.mode === 'rer' || line.mode === 'train';
  return {
    line, trip: x.tripId, destination: (String(x.routeId || '').startsWith(NET) ? x.tripTo?.name || x.headsign : x.headsign || x.tripTo?.name) || '', mission: rail && /^[A-Z]{4}$/.test(x.headsign || '') ? x.headsign : '', at, aimed,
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
async function departures({ stop }) {
  const r = await call('v5/stoptimes', { stopId: stop, n: 120, language: 'fr' }); const place = r.place || {};
  const id = place.parentId || place.stopId || stop; const groups = ingest(r); const all = groups.flatMap((s) => s.departures).sort((a, b) => a.at - b.at);
  return { stop: { id, name: place.name || groups[0]?.name || 'Arrêt', lat: place.lat, lon: place.lon, city: '', lines: [...new Map(all.map((d) => [d.line.id, d.line])).values()] }, departures: all };
}

/* ---------- Ligne et course ---------- */
const placeOf = (p) => ({ id: p.parentId || p.stopId || null, name: p.name, lat: p.lat, lon: p.lon, arr: ms(p.arrival), dep: ms(p.departure), at: ms(p.arrival) ?? ms(p.departure), aimed: ms(p.scheduledArrival) ?? ms(p.scheduledDeparture), cancelled: !!p.cancelled, track: p.track || '' });
/** Rang, dans le tracé, du point le plus proche de chaque arrêt, sans jamais revenir en arrière. */
export function alongPath(path, stops) {
  let from = 0;
  return stops.map((s) => {
    let best = from; let d = Infinity;
    for (let k = from; k < path.length; k++) { const x = Math.hypot(path[k][0] - s.lat, (path[k][1] - s.lon) * 0.66); if (x < d) { d = x; best = k; } else if (d < 0.0008 && x > d + 0.01) break; }
    from = best; return best;
  });
}
/** Certains réseaux décrivent la journée d'un bus comme une seule course : on garde le trajet en cours, entre deux pauses en terminus. */
export function currentPart(r, now = Date.now()) {
  if (r.stops.length <= 90) return r;
  const pause = r.stops.flatMap((s, i) => (i && i < r.stops.length - 1 && s.dep - s.arr >= 180e3 ? [i] : []));
  const a = pause.filter((i) => r.stops[i].arr <= now).at(-1) ?? 0; const b = pause.find((i) => i > a) ?? r.stops.length - 1;
  const at = alongPath(r.path, r.stops);
  return { ...r, stops: r.stops.slice(a, b + 1), path: r.path.slice(at[a], at[b] + 1), destination: r.stops[b].name };
}
async function run(tripId) {
  const t = await call('v5/trip', { tripId, language: 'fr' }); const l = t.legs?.[0]; if (!l) throw new Error('Cette course n’est plus disponible.');
  const line = lineOf(l); const places = [l.from, ...(l.intermediateStops || []), l.to];
  note(l.alerts, line, null); places.forEach((p) => note(p.alerts, line, p.parentId || p.stopId));
  return currentPart({ id: tripId, line, destination: l.to.name, realtime: !!l.realTime, cancelled: !!l.cancelled, stops: places.map(placeOf), path: decode(l.legGeometry.points, l.legGeometry.precision) });
}
async function line({ id, stop, trip }) {
  let variants = []; const collect = (list) => { for (const d of list) if (d.line.id === id && !d.cancelled && !variants.some((v) => v.destination === d.destination)) variants.push({ trip: d.trip, destination: d.destination }); };
  if (stop) collect((await departures({ stop })).departures);
  if (!variants.length && !trip) {
    // Aucun arrêt connu : l'open data donne ceux de la ligne
    const r = await fetch(`https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets/arrets-lignes/records?limit=40&select=stop_id&where=${encodeURIComponent(`id="IDFM:${id.replace(/\W/g, '')}"`)}`, { signal: AbortSignal.timeout(15e3) }).then((x) => x.json()).catch(() => null);
    const ids = (r?.results || []).map((x) => x.stop_id);
    for (const i of [Math.floor(ids.length / 2), Math.floor(ids.length / 4), Math.floor(ids.length * 0.75), 1]) {
      if (!ids[i] || variants.length) continue;
      const res = await departures({ stop: NET + ids[i] }).catch(() => null); if (res) { collect(res.departures); stop = res.stop.id; }
    }
  }
  const chosen = trip || variants[0]?.trip;
  const known = fromTable(id) || store.get('favs', {}).lines?.find((l) => l.id === id);
  if (!chosen && !known) throw new Error('Aucun passage trouvé pour cette ligne en ce moment.');
  if (!chosen) return { line: known, run: null, variants: [], stop };
  const r = await run(chosen);
  if (!variants.some((v) => v.destination === r.destination)) variants.unshift({ trip: chosen, destination: r.destination });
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
let byCode = null;
function mapLine(x, trip) {
  // Cette réponse n'a pas d'identifiant de ligne : mode + indice + couleur le retrouvent
  if (!byCode) { byCode = new Map(); for (const id of Object.keys(table)) { const l = fromTable(id); const k = `${l.code}|${l.color}`; byCode.set(k, byCode.has(k) ? null : l); } }
  const base = lineOf({ mode: x.mode, displayName: trip.displayName || trip.routeShortName, routeColor: x.routeColor, routeTextColor: x.routeTextColor });
  const known = byCode.get(`${base.code}|${base.color.toLowerCase()}`);
  return known || base;
}

/* ---------- Recherche ---------- */
export function searchLines(q) {
  const kind = /^(métro|metro|rer|train|transilien|tram|bus|car)\b/i.exec(q)?.[1].toLowerCase().replace('é', 'e').replace('transilien', 'train');
  const n = q.toLowerCase().replace(/^(ligne|métro|metro|rer|train|transilien|tram|bus|car)\s+/, '').trim(); const order = ['metro', 'rer', 'train', 'tram', 'bus', 'car', 'cable'];
  if (!n || n.length > 12) return [];
  return Object.keys(table).map(fromTable).filter((l) => l.code.toLowerCase().startsWith(n) && (!kind || l.mode === kind)).sort((a, b) => a.code.length - b.code.length || order.indexOf(a.mode) - order.indexOf(b.mode)).slice(0, 6);
}
async function search({ q, lat, lon }) {
  const c = lat ? { lat, lon } : PARIS;
  const r = q.length < 2 ? [] : await call('v1/geocode', { text: q, language: 'fr', place: `${Number(c.lat).toFixed(2)},${Number(c.lon).toFixed(2)}`, placeBias: 5 }, 3600e3).catch((e) => { if (searchLines(q).length) return []; throw e; });
  const seen = new Set();
  return {
    lines: nearParis(c) ? searchLines(q) : [],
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
    const s = { type: ride ? 'transit' : 'walk', from: spot(l.from), to: spot(l.to), departure: a, arrival: b, duration: Math.round((b - a) / 1000), delay: ride && l.realTime ? Math.round((a - (ms(l.scheduledStartTime) ?? a)) / 60e3) : 0, path: l.legGeometry ? decode(l.legGeometry.points, l.legGeometry.precision) : [] };
    if (!ride) return s;
    const ln = lineOf(l); const places = [l.from, ...(l.intermediateStops || []), l.to];
    return { ...s, line: ln, trip: l.tripId, direction: l.tripTo?.name || l.headsign || '', platform: ['rer', 'train'].includes(ln.mode) ? l.from.track || '' : '', cancelled: !!l.cancelled, realtime: !!l.realTime, stops: places.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon, at: ms(p.arrival) ?? ms(p.departure) })), raw: { line: l.alerts, ends: [...(l.from.alerts || []), ...(l.to.alerts || [])] } };
  }).filter((s) => s.line || s.duration > 20);
  return { departure: start, arrival: end, duration: it.duration, transfers: Math.max(0, sections.filter((s) => s.line).length - 1), walking: sections.filter((s) => !s.line).reduce((t, s) => t + s.duration, 0), sections };
}
/** Croise un trajet avec l'info trafic et les signalements des voyageurs. */
export function annotate(journeys, live) {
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
  const best = journeys.reduce((b, j) => (!b || j.arrival + j.risk * 60e3 < b.arrival + b.risk * 60e3 ? j : b), null);
  for (const j of journeys) j.recommended = j === best;
  return journeys;
}
async function journeys(p) {
  const avoid = String(p.avoid || '').split(',').filter(Boolean);
  const r = await call('v5/plan', {
    fromPlace: `${p.fromLat},${p.fromLon}`, toPlace: `${p.toLat},${p.toLon}`, time: new Date(Number(p.at) || Date.now()).toISOString(), arriveBy: p.arriveBy ? 'true' : null, language: 'fr', numItineraries: 5,
    transitModes: avoid.length ? Object.entries(QUERY).filter(([k]) => !avoid.includes(k)).flatMap(([, v]) => v).join() : null,
    pedestrianProfile: p.wheelchair ? 'WHEELCHAIR' : null, maxPreTransitTime: p.lessWalking ? 480 : null, maxPostTransitTime: p.lessWalking ? 480 : null,
  }, 25e3);
  const names = [p.fromName || 'Départ', p.toName || 'Arrivée']; const walk = (r.direct || []).filter((i) => i.duration < 40 * 60);
  const list = structuredClone([...r.itineraries || [], ...walk]).map((i) => journeyOf(i, ...names)).filter((j) => j.sections.length);
  return annotate(list.sort((a, b) => a.arrival - b.arrival || b.departure - a.departure).slice(0, 8), reports.active());
}

const ROUTES = {
  nearby, departures, line, vehicles, search, journeys, trip: ({ id }) => run(id),
  disruptions: async ({ all, at }) => { if (all) await sweep(at); else for (const s of store.get('favs', {}).lines?.map((l) => l.stop).filter(Boolean).slice(0, 4) || []) await departures({ stop: s }).catch(() => {}); return currentAlerts(); },
};
export const api = (name, params = {}) => ROUTES[name](params);
export { fold, publish };
