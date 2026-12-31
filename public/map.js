/* global L */
import { $, api, dot, esc, gps, lineName, time } from './core.js';

export const CHATELET = { lat: 48.8587, lon: 2.3474 };
export const map = L.map('map', { preferCanvas: true, zoomControl: false, center: [CHATELET.lat, CHATELET.lon], zoom: 14, minZoom: 8, maxZoom: 18 });
map.attributionControl.setPrefix(false).setPosition('topright');
L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', { maxZoom: 18, attribution: '© IGN · Île-de-France Mobilités' }).addTo(map);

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

/* Véhicules : le serveur donne le tronçon et les heures, on anime ici seconde par seconde. */
let tracked = []; let vehicles = new Map(); let generation = 0; let onError = () => {}; let lastFetch = 0;
export function track(lines, { error = () => {} } = {}) {
  const same = lines.map((l) => l.id).join() === tracked.map((l) => l.id).join();
  onError = error;
  if (same && Date.now() - lastFetch < 30e3) return;
  tracked = lines; generation++;
  for (const [k, v] of vehicles) if (!lines.some((l) => l.id === v.line.id)) { v.marker.remove(); vehicles.delete(k); }
  refresh();
}
export const vehiclesOn = (id) => [...vehicles.values()].filter((v) => v.line.id === id && !v.real);
export async function refresh() {
  if (document.hidden) return;
  const gen = generation; lastFetch = Date.now();
  await Promise.all(tracked.map(async (line) => {
    let r; try { r = await api('vehicles', { line: line.id }); } catch (e) { onError(line, e.message); return; }
    if (gen !== generation) return;
    onError(line, r.error, r);
    if (r.error) return;
    const seen = new Set();
    const put = (key, data, real) => {
      seen.add(key); const old = vehicles.get(key);
      const v = Object.assign(old || { line, real }, data);
      if (!old) {
        v.marker = L.marker(at(v), { icon: div(`veh ${line.mode}${real ? ' real' : ''}`, 27, esc(line.code), `--c:${line.color};--t:${line.text}`), zIndexOffset: real ? 600 : 300, alt: lineName(line) }).on('click', () => L.popup({ offset: [0, -8] }).setLatLng(at(v)).setContent(describe(v)).openOn(map)).addTo(vehLayer);
        vehicles.set(key, v);
      }
    };
    r.vehicles.forEach((v) => put(`${line.id}|${v.id}`, v, false));
    r.riders.forEach((v, i) => put(`${line.id}|real${i}`, { path: [[v.lat, v.lon]], start: 0, end: 1, count: v.count, seen: v.at }, true));
    for (const [k, v] of vehicles) if (v.line.id === line.id && !seen.has(k)) { v.marker.remove(); vehicles.delete(k); }
  }));
}
function at(v) {
  const t = v.end > v.start ? Math.min(1, Math.max(0, (Date.now() - v.start) / (v.end - v.start))) : 1;
  const p = v.path; if (p.length < 2) return p[0];
  const len = p.slice(1).map((b, i) => Math.hypot((b[1] - p[i][1]) * 0.66, b[0] - p[i][0]));
  let d = t * len.reduce((a, b) => a + b, 0); let i = 0;
  while (i < len.length - 1 && d > len[i]) d -= len[i++];
  const k = len[i] ? Math.min(1, d / len[i]) : 1;
  return [p[i][0] + (p[i + 1][0] - p[i][0]) * k, p[i][1] + (p[i + 1][1] - p[i][1]) * k];
}
function describe(v) {
  if (v.real) return `<b>${esc(lineName(v.line))}</b><br>Position GPS partagée par ${v.count} voyageur${v.count > 1 ? 's' : ''} à bord`;
  return `<b>${esc(lineName(v.line))} vers ${esc(v.destination)}</b><br>${v.atStop ? 'À quai :' : 'Prochain arrêt :'} ${esc(v.nextStop)} (${time(v.end)})${v.delay > 1 ? `<br>Retard : ${v.delay} min` : ''}<br><small>Position estimée d’après les passages</small>`;
}
setInterval(() => { if (!document.hidden) for (const v of vehicles.values()) v.marker.setLatLng(at(v)); }, 1000);
setInterval(refresh, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastFetch > 30e3) refresh(); });

