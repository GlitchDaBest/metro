/* global L */
import { $, dot, esc, gps, lineName, time } from './core.js';
import { api } from './data.js';

export const CHATELET = { lat: 48.8587, lon: 2.3474 };
export const map = L.map('map', { preferCanvas: true, zoomControl: false, center: [CHATELET.lat, CHATELET.lon], zoom: 14, minZoom: 8, maxZoom: 18 });
map.attributionControl.setPrefix(false).setPosition('topright');
L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', { maxZoom: 18, attribution: '© IGN, Île-de-France Mobilités, <a href="https://transitous.org/sources">Transitous</a>, OpenStreetMap' }).addTo(map);

const density = () => map.getContainer().classList.toggle('far', map.getZoom() < 14);
map.on('zoomend', density); density();
const shapes = L.layerGroup().addTo(map); const stopsLayer = L.layerGroup().addTo(map);
const reportsLayer = L.layerGroup().addTo(map); const vehLayer = L.layerGroup().addTo(map);
const div = (cls, size, html = '', style = '') => { const i = L.divIcon({ className: '', iconSize: [size, size], html }); i.createIcon = () => { const e = document.createElement('div'); e.className = `leaflet-marker-icon ${cls}`; e.style.cssText = `width:${size}px;height:${size}px;margin:${-size / 2}px 0 0 ${-size / 2}px;${style}`; e.innerHTML = html; return e; }; return i; };

const wide = () => matchMedia('(min-width:800px)').matches;
const pad = () => (wide() ? { paddingTopLeft: [450, 80], paddingBottomRight: [40, 40] } : { paddingTopLeft: [40, 100], paddingBottomRight: [40, Math.min($('#sheet').offsetHeight, innerHeight * 0.55) + 80] });
export function focus(p, zoom = 15) {
  const target = map.project([p.lat, p.lon], zoom);
  const shift = wide() ? [-210, 0] : [0, Math.min($('#sheet').offsetHeight, innerHeight * 0.55) / 2];
  map.setView(map.unproject(target.add(shift), zoom), zoom);
}
export const fit = (pts) => { const p = pts.filter((x) => Number.isFinite(x[0]) && x[0]); if (p.length) map.fitBounds(L.latLngBounds(p), { ...pad(), maxZoom: 16 }); };

let me;
gps.listeners.add((p) => {
  if (!p) return;
  if (me) me.setLatLng([p.lat, p.lon]); else me = L.marker([p.lat, p.lon], { icon: div('me', 20), interactive: false, zIndexOffset: 900 }).addTo(map);
});
export function drawStops(stops, onTap) {
  stopsLayer.clearLayers();
  for (const s of stops) L.marker([s.lat, s.lon], { icon: div('stopm', 15), title: s.name, alt: s.name }).on('click', () => onTap(s)).addTo(stopsLayer);
}
export function drawLines(list) {
  shapes.clearLayers();
  for (const { color, path, walk } of list) {
    if (path.length < 2) continue;
    if (walk) { L.polyline(path, { color: '#57607a', weight: 5, dashArray: '1 9', interactive: false }).addTo(shapes); continue; }
    L.polyline(path, { color: '#fff', weight: 9, opacity: 0.9, interactive: false }).addTo(shapes);
    L.polyline(path, { color, weight: 5, interactive: false }).addTo(shapes);
  }
}
export function drawReports(reports, onTap) {
  reportsLayer.clearLayers();
  for (const r of reports) if (r.lat != null) L.marker([r.lat, r.lon], { icon: div('rep dot s', 32, dot(r.type, true).replace(/^<span[^>]*>|<\/span>$/g, ''), `--k:${/--k:([^"]+)"/.exec(dot(r.type))[1]}`), alt: r.type }).on('click', () => onTap(r)).addTo(reportsLayer);
}

/* Véhicules : l'API donne les tronçons en cours et leurs heures, on anime ici seconde par seconde. */
let mode = { line: null, run: null }; const vehicles = new Map(); let generation = 0; let lastFetch = 0; let info = () => {};
const MIN_ZOOM = 14; let onOpen = () => {};
export const onVehicle = (f) => { onOpen = f; };
/** line : n'afficher que cette ligne. run : course suivie, visible à tous les zooms. filter : modes choisis. */
export function track({ line = null, run = null, lines = null, filter = null, status = () => {} } = {}) {
  mode = { line, run, lines, filter }; info = status; generation++;
  for (const v of vehicles.values()) v.marker.remove(); vehicles.clear();
  if (run && !run.cancelled) put({ id: run.id, line: run.line, destination: run.destination, realtime: run.realtime, legs: legsOf(run), followed: true });
  refresh();
}
/** Découpe le tracé d'une course entre ses arrêts. */
export function legsOf(run) {
  const legs = []; let from = 0; const s = run.stops;
  for (let i = 1; i < s.length; i++) {
    let best = from; let d = Infinity; // le point du tracé le plus proche de l'arrêt, sans revenir en arrière
    for (let k = from; k < run.path.length; k++) { const x = Math.hypot(run.path[k][0] - s[i].lat, (run.path[k][1] - s[i].lon) * 0.66); if (x < d) { d = x; best = k; } else if (d < 0.0008 && x > d + 0.01) break; }
    const path = best > from ? run.path.slice(from, best + 1) : [[s[i - 1].lat, s[i - 1].lon], [s[i].lat, s[i].lon]];
    legs.push({ start: s[i - 1].dep ?? s[i - 1].at, end: s[i].arr ?? s[i].at, path, from: s[i - 1].name, to: s[i].name, delay: Math.round((s[i].at - (s[i].aimed ?? s[i].at)) / 60e3) }); from = best;
  }
  return legs.filter((l) => l.start && l.end);
}
const wanted = (v) => (mode.line ? v.line.code === mode.line.code && v.line.mode === mode.line.mode : mode.lines ? mode.lines.some((l) => l.code === v.line.code && l.mode === v.line.mode) : !mode.filter?.size || mode.filter.has(v.line.mode));
function put(v) {
  const p = position(v); const old = vehicles.get(v.id); if (!p) return;
  if (old) { Object.assign(old, v); return; }
  v.marker = L.marker(p.at, { icon: div(`veh ${v.line.mode}${v.followed ? ' real' : ''}${v.realtime ? '' : ' plan'}`, 27, esc(v.line.code), `--c:${v.line.color};--t:${v.line.text}`), zIndexOffset: v.followed ? 600 : 300, alt: lineName(v.line) })
    .on('click', () => { const q = position(v); if (q) { const el = document.createElement('div'); el.innerHTML = describe(v, q); el.querySelector('button')?.addEventListener('click', () => { map.closePopup(); onOpen(v); }); L.popup({ offset: [0, -8] }).setLatLng(q.at).setContent(el).openOn(map); } }).addTo(vehLayer);
  vehicles.set(v.id, v);
}
export async function refresh() {
  if (document.hidden) return;
  lastFetch = Date.now(); const gen = generation;
  if (map.getZoom() < MIN_ZOOM) { for (const [k, v] of vehicles) if (!v.followed) { v.marker.remove(); vehicles.delete(k); } info({ zoom: true, count: vehicles.size }); return; }
  const b = map.getBounds().pad(0.1); let list;
  try { list = await api('vehicles', { min: `${b.getSouth().toFixed(4)},${b.getWest().toFixed(4)}`, max: `${b.getNorth().toFixed(4)},${b.getEast().toFixed(4)}` }); } catch (e) { info({ error: e.message, count: vehicles.size }); return; }
  if (gen !== generation) return;
  const keep = new Set(); for (const v of list) if (wanted(v) && !(mode.run?.id === v.id)) { put(v); keep.add(v.id); }
  for (const [k, v] of vehicles) if (!v.followed && !keep.has(k)) { v.marker.remove(); vehicles.delete(k); }
  info({ count: vehicles.size });
}
function position(v, now = Date.now()) {
  const l = v.legs; if (!l.length || now < l[0].start - 60e3 || now > l.at(-1).end + 60e3) return null;
  const leg = l.find((x) => now <= x.end) || l.at(-1); const t = leg.end > leg.start ? Math.min(1, Math.max(0, (now - leg.start) / (leg.end - leg.start))) : 1;
  const p = leg.path; if (p.length < 2) return p[0] ? { at: p[0], leg } : null;
  leg.len ||= p.slice(1).map((b, i) => Math.hypot((b[1] - p[i][1]) * 0.66, b[0] - p[i][0])); leg.sum ||= leg.len.reduce((a, b) => a + b, 0);
  let d = t * leg.sum; let i = 0; while (i < leg.len.length - 1 && d > leg.len[i]) d -= leg.len[i++];
  const k = leg.len[i] ? Math.min(1, d / leg.len[i]) : 1;
  return { at: [p[i][0] + (p[i + 1][0] - p[i][0]) * k, p[i][1] + (p[i + 1][1] - p[i][1]) * k], leg };
}
const describe = (v, { leg }) => `<b>${esc(lineName(v.line))}${v.destination ? ` vers ${esc(v.destination)}` : ''}</b><br>${Date.now() < leg.start ? `À quai : ${esc(leg.from)}` : `Prochain arrêt : ${esc(leg.to)} (${time(leg.end)})`}${leg.delay > 1 ? `<br>Retard : ${leg.delay} min` : ''}<br><small>${v.realtime ? 'Position estimée d’après les heures en temps réel' : 'Position théorique, pas de temps réel'}</small>${v.followed ? '' : '<br><button class="link">Suivre</button>'}`;
setInterval(() => { if (document.hidden) return; for (const [k, v] of vehicles) { const p = position(v); if (p) v.marker.setLatLng(p.at); else { v.marker.remove(); vehicles.delete(k); } } }, 1000);
setInterval(() => { if (Date.now() - lastFetch > 44e3) refresh(); }, 15e3);
let settle; map.on('moveend', () => { clearTimeout(settle); settle = setTimeout(refresh, 700); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastFetch > 20e3) refresh(); });
