/* global maplibregl */
import { $, dist, dot, esc, gps, lineName, store, time, toast } from './core.js';
import { alongPath, api } from './data.js';
import { fixes, MAX_AGE } from './fleet.js';
import { EMPTY, mapStyle } from './mapstyle.js';

export const CHATELET = { lat: 48.8587, lon: 2.3474 };
/* Tout ce qu'on dessine est gardé ici : un changement de fond (nuit, satellite) le remet en place. */
const data = { lines: EMPTY, bikes: EMPTY, stops: EMPTY, vehicles: EMPTY, followed: EMPTY };
const night = matchMedia('(prefers-color-scheme:dark)'); const prefs = { photo: false, relief: true, ...store.get('map', {}) };
const style = () => mapStyle({ dark: night.matches, photo: prefs.photo, relief: prefs.relief, data });
const point = (lat, lon, properties) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [lon, lat] } });
const show = (name, features) => { data[name] = { type: 'FeatureCollection', features }; map?.getSource(name)?.setData(data[name]); };
await Promise.race([document.fonts.load('800 13px Overpass'), new Promise((r) => { setTimeout(r, 1200); })]).catch(() => {}); // les pastilles sont dessinées avec cette police

/** null si le téléphone ne sait pas afficher la carte : le reste de l'application fonctionne sans elle. */
export const map = (() => {
  try {
    maplibregl.setWorkerUrl('vendor/maplibre-gl-csp-worker.js');
    return new maplibregl.Map({ container: 'map', style: style(), center: [CHATELET.lon, CHATELET.lat], zoom: 13.6, minZoom: 5, maxZoom: 18.5, maxPitch: 65, pitch: prefs.relief ? 45 : 0, fadeDuration: 150, pixelRatio: Math.min(devicePixelRatio || 1, 2.5), attributionControl: false, dragRotate: true, locale: { 'AttributionControl.ToggleAttribution': 'Sources de la carte', 'Popup.Close': 'Fermer', 'Map.Title': 'Carte' } });
  } catch { $('#map').innerHTML = '<p class="nomap">La carte ne peut pas s’afficher sur ce téléphone. Mettez à jour « Android System WebView » dans le Play Store.</p>'; return null; }
})();
map?.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Île-de-France Mobilités, <a href="https://transitous.org/sources">Transitous</a>, OpenStreetMap' }), 'top-right');
map?.once('load', () => $('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
night.addEventListener('change', () => map?.setStyle(style(), { diff: false }));
export const mapPrefs = () => ({ ...prefs });
export function setMapPref(key, value) {
  prefs[key] = value; store.set('map', prefs); if (key === 'bikes') { loadBikes(true); return; } map?.setStyle(style(), { diff: false });
  if (key === 'relief') map?.easeTo({ pitch: value ? 45 : 0, duration: 600 });
}

/* ---------- Pastilles, dessinées à la demande ---------- */
const DPR = 3;
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w * DPR; c.height = h * DPR; const x = c.getContext('2d'); x.scale(DPR, DPR); return x; };
const FONT = '800 13px Overpass, sans-serif';
const ART = {
  stop(dark) { const x = canvas(18, 18); x.beginPath(); x.arc(9, 9, 6, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 3; x.strokeStyle = dark === '1' ? '#1f47b8' : '#12296b'; x.stroke(); return x; },
  bike(count) {
    const some = count !== '0'; const fill = some ? '#0c7a4a' : '#8d97b3'; if (count === '') { const x = canvas(14, 14); x.beginPath(); x.arc(7, 7, 4.5, 0, 7); x.fillStyle = fill; x.fill(); x.lineWidth = 2; x.strokeStyle = '#fff'; x.stroke(); return x; }
    const pen = canvas(1, 1); pen.font = FONT; const w = pen.measureText(count).width + 34; const x = canvas(w + 4, 28); x.beginPath(); if (x.roundRect) x.roundRect(2, 2, w, 24, 12); else x.rect(2, 2, w, 24); x.fillStyle = fill; x.fill(); x.lineWidth = 2; x.strokeStyle = '#fff'; x.stroke();
    x.lineWidth = 1.6; x.lineJoin = x.lineCap = 'round'; x.beginPath(); x.arc(11.5, 16.5, 3.6, 0, 7); x.moveTo(25.1, 16.5); x.arc(21.5, 16.5, 3.6, 0, 7); x.stroke(); x.beginPath(); x.moveTo(11.5, 16.5); x.lineTo(14.5, 10.5); x.lineTo(19.5, 10.5); x.lineTo(21.5, 16.5); x.moveTo(14.5, 10.5); x.lineTo(17, 16.5); x.lineTo(19.5, 10.5); x.lineTo(18.9, 8.2); x.lineTo(21, 8.2); x.stroke();
    x.font = FONT; x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText(count, 28, 15.2); return x;
  },
  dir(color) { const x = canvas(58, 58); x.beginPath(); x.moveTo(29, 2); x.lineTo(38, 15); x.quadraticCurveTo(29, 11, 20, 15); x.closePath(); x.fillStyle = color; x.strokeStyle = '#fff'; x.lineWidth = 3; x.lineJoin = 'round'; x.stroke(); x.fill(); return x; },
  veh(mode, color, text, live, code) {
    const pen = canvas(1, 1); pen.font = FONT; const round = mode === 'metro' || mode === 'rer'; const w = Math.max(26, pen.measureText(code).width + 12); const x = canvas(w + 12, 38); const r = round ? 13 : mode === 'car' ? [4, 12, 4, 4] : 7;
    const box = (d) => { x.beginPath(); const at = [6 - d, 6 - d, w + 2 * d, 26 + 2 * d]; if (x.roundRect) x.roundRect(...at, Array.isArray(r) ? r.map((v) => v + d) : r + d); else x.rect(...at); };
    x.shadowColor = '#0a143666'; x.shadowBlur = 5 * DPR; x.shadowOffsetY = DPR; box(2); x.fillStyle = '#fff'; x.fill(); x.shadowColor = 'transparent'; box(0); x.fillStyle = color; x.fill();
    x.font = FONT; x.fillStyle = text; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(code, 6 + w / 2, 20.3);
    if (live === '1') { x.beginPath(); x.arc(w + 5, 7, 4.5, 0, 7); x.fillStyle = '#12a150'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#fff'; x.stroke(); }
    return x;
  },
};
map?.on('styleimagemissing', ({ id }) => {
  const [k, ...rest] = id.split('|'); if (!ART[k] || map.hasImage(id)) return; const a = k === 'veh' ? [...rest.slice(0, 4), rest.slice(4).join('|')] : rest;
  const { canvas: c } = ART[k](...a); map.addImage(id, c.getContext('2d').getImageData(0, 0, c.width, c.height), { pixelRatio: DPR });
});

/* ---------- Caméra ---------- */
const wide = () => matchMedia('(min-width:800px)').matches;
const covered = () => Math.min($('#sheet').offsetHeight, innerHeight * 0.55);
const shift = () => (wide() ? [210, 0] : [0, -covered() / 2]);
let moved = false; const glide = (ms) => { const d = moved ? ms : 0; moved = true; return d; }; // la première position est immédiate
export function focus(p, zoom = 14.8) { map?.easeTo({ center: [p.lon, p.lat], zoom, pitch: prefs.relief ? 45 : 0, bearing: 0, offset: shift(), duration: glide(900) }); }
export function fit(pts) {
  const p = pts.filter((x) => Number.isFinite(x[0]) && x[0]); if (!map || !p.length || following()) return; const b = new maplibregl.LngLatBounds(); for (const [lat, lon] of p) b.extend([lon, lat]);
  map.fitBounds(b, { padding: wide() ? { top: 80, left: 450, right: 40, bottom: 40 } : { top: 110, left: 40, right: 40, bottom: covered() + 80 }, maxZoom: 15.5, pitch: 0, bearing: 0, duration: glide(900) });
}
/* Pendant le guidage, la carte suit le voyageur dans le sens de sa marche, jusqu'à ce qu'il la déplace. */
let guiding = false; let released = false; let me; let mePos; let heading = null;
const following = () => guiding && !released && mePos && Date.now() - mePos.seen < 20e3;
const chase = () => { if (map && following()) map.easeTo({ center: [mePos.lon, mePos.lat], zoom: 16.2, pitch: prefs.relief ? 58 : 0, bearing: heading ?? map.getBearing(), offset: shift(), duration: 900, easing: (t) => t }); };
export function follow(on) { if (on !== guiding) released = false; guiding = on; }
export function recenter() { released = false; if (!following()) return false; chase(); return true; }
map?.on('dragstart', () => { released = true; });
export const bearing = (a, b) => (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI + 360) % 360;
gps.listeners.add((p) => {
  if (!p || !map) return;
  if (!mePos || dist(mePos, p) > 8) { if (mePos && dist(mePos, p) < 400) heading = bearing([mePos.lat, mePos.lon], [p.lat, p.lon]); mePos = { lat: p.lat, lon: p.lon }; }
  mePos.seen = Date.now();
  if (me) me.setLngLat([p.lon, p.lat]); else { const el = document.createElement('div'); el.className = 'me'; el.innerHTML = '<i></i>'; me = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'viewport' }).setLngLat([p.lon, p.lat]).addTo(map); }
  me.getElement().classList.toggle('moving', heading != null); if (heading != null) me.setRotation(heading); chase();
});
const compass = $('#compass'); const turn = () => { const b = map.getBearing(); compass.hidden = Math.abs(b) < 2; compass.firstElementChild.style.transform = `rotate(${-b}deg)`; };
map?.on('rotate', turn); compass?.addEventListener('click', () => { released = true; map.easeTo({ bearing: 0, duration: 400 }); });

/* ---------- Tracés, arrêts, signalements ---------- */
let stopTap = () => {}; let shownStops = [];
export function drawStops(stops, onTap) { shownStops = stops; stopTap = onTap; show('stops', stops.map((s, i) => point(s.lat, s.lon, { i, name: s.name }))); }
export const drawLines = (list) => show('lines', list.filter((l) => l.path.length > 1).map(({ color, path, walk }) => ({ type: 'Feature', properties: { color: color || '#4b5563', walk: !!walk }, geometry: { type: 'LineString', coordinates: path.map(([lat, lon]) => [lon, lat]) } })));
let pins = [];
export function drawReports(reports, onTap) {
  for (const p of pins) p.remove(); pins = []; if (!map) return;
  for (const r of reports) if (r.lat != null) { const el = document.createElement('button'); el.className = 'rep'; el.setAttribute('aria-label', `Signalement ${r.type}`); el.innerHTML = dot(r.type, true); el.addEventListener('click', (e) => { e.stopPropagation(); onTap(r); }); pins.push(new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([r.lon, r.lat]).addTo(map)); }
}
map?.on('click', (e) => {
  const { x, y } = e.point; const near = (f) => { const q = map.project(f.geometry.coordinates); return Math.hypot(q.x - x, q.y - y); };
  for (const layer of ['followed', 'vehicles', 'arrets', 'velos']) {
    if (!map.getLayer(layer)) continue; const hit = map.queryRenderedFeatures([[x - 14, y - 14], [x + 14, y + 14]], { layers: [layer] }).sort((a, b) => near(a) - near(b))[0]; if (!hit) continue;
    if (layer === 'arrets') { const s = shownStops[hit.properties.i]; if (s) stopTap(s); } else if (layer === 'velos') openBike(hit.properties.id); else openVehicle(hit.properties.id); return;
  }
});

/* Véhicules : l'API donne les tronçons en cours et leurs heures, on anime ici seconde par seconde. */
let mode = { line: null, run: null }; const vehicles = new Map(); let generation = 0; let lastFetch = 0; let info = () => {}; let last = {};
const MIN_ZOOM = 13; let onOpen = () => {};
export const onVehicle = (f) => { onOpen = f; };
/** line : n'afficher que cette ligne. run : course suivie, visible à tous les zooms. filter : modes choisis. */
export function track({ line = null, run = null, lines = null, filter = null, status = () => {} } = {}) {
  mode = { line, run, lines, filter }; last = {}; info = (x) => { last = x; const g = [...vehicles.values()].filter((v) => fresh(v)); status({ ...x, gps: g.length, followed: g.find((v) => v.followed)?.fix.seen || null }); }; generation++;
  vehicles.clear(); popup?.remove();
  if (run && !run.cancelled) put({ id: run.id, line: run.line, destination: run.destination, realtime: run.realtime, legs: legsOf(run), followed: true });
  paint(); refresh();
}
/** Découpe le tracé d'une course entre ses arrêts. */
export function legsOf(run) {
  const legs = []; const s = run.stops; const at = alongPath(run.path, s);
  for (let i = 1; i < s.length; i++) {
    const path = at[i] > at[i - 1] ? run.path.slice(at[i - 1], at[i] + 1) : [[s[i - 1].lat, s[i - 1].lon], [s[i].lat, s[i].lon]];
    legs.push({ start: s[i - 1].dep ?? s[i - 1].at, end: s[i].arr ?? s[i].at, path, from: s[i - 1].name, to: s[i].name, delay: Math.round((s[i].at - (s[i].aimed ?? s[i].at)) / 60e3) });
  }
  return legs.filter((l) => l.start && l.end);
}
const wanted = (v) => (mode.line ? v.line.code === mode.line.code && v.line.mode === mode.line.mode : mode.lines ? mode.lines.some((l) => l.code === v.line.code && l.mode === v.line.mode) : !mode.filter?.size || mode.filter.has(v.line.mode));
function put(v) { const old = vehicles.get(v.id); if (old) Object.assign(old, v); else if (position(v)) vehicles.set(v.id, v); }
let popup = null;
function openVehicle(id) {
  const v = vehicles.get(id); const q = v && position(v); if (!q) return;
  const el = document.createElement('div'); el.innerHTML = describe(v, q); el.querySelector('button')?.addEventListener('click', () => { popup.remove(); onOpen(v); });
  bubble(el, q.at[0], q.at[1]); popup.id = id;
}
/** Sur téléphone, l'objet touché vient juste au-dessus du panneau et sa bulle au-dessus de lui : toujours lisible en entier. */
function bubble(el, lat, lon) {
  popup?.remove(); popup = new maplibregl.Popup({ offset: 20, closeButton: false, maxWidth: '260px', ...(!wide() && { anchor: 'bottom' }) }).setLngLat([lon, lat]).setDOMContent(el).addTo(map);
  if (!wide() && !following()) map.easeTo({ center: [lon, lat], offset: [0, $('#sheet').getBoundingClientRect().top - 24 - innerHeight / 2], duration: 350 });
}

/* Vélos en libre-service, si le voyageur les a demandés. Chargés de près seulement, et rafraîchis toutes les deux minutes. */
let bikes = new Map(); let bikeTurn = 0; let bikesAt = 0; let onRide = () => {};
export const onBike = (f) => { onRide = f; };
async function loadBikes(asked = false) {
  const mine = ++bikeTurn; bikesAt = Date.now();
  if (!map || !prefs.bikes || map.getZoom() < 14) { if (bikes.size) { bikes = new Map(); show('bikes', []); } return; }
  let list; try { list = await api('bikes', area()); } catch { return; } if (mine !== bikeTurn) return; if (asked && !list.length) toast('Aucun vélo reçu pour cette zone. Le service est peut-être en panne, ou la ville n’en a pas.'); // en cas d'erreur, on garde les dernières connues
  bikes = new Map(list.map((b) => [b.id, b])); show('bikes', list.map((b) => point(b.lat, b.lon, { id: b.id, station: b.station, rank: b.station ? -Math.min(b.count, 99) : 1, img: `bike|${b.station ? Math.min(b.count, 99) : ''}` })));
}
export function bikeText(b) {
  const s = (n) => (n > 1 ? 's' : ''); const electric = b.electric ? (b.electric === b.count ? ` électrique${s(b.count)}` : `, dont ${b.electric} électrique${s(b.electric)}`) : '';
  return !b.station ? `Vélo${electric} disponible` : !b.open ? 'Station fermée' : `${b.count || 'Aucun'} vélo${s(b.count)}${electric}${b.docks != null ? `, ${b.docks} place${s(b.docks)} libre${s(b.docks)}` : ''}`;
}
function openBike(id) {
  const b = bikes.get(id); if (!b) return; const el = document.createElement('div');
  el.innerHTML = `<b>${esc(b.name)}</b><br>${esc(bikeText(b))}<br><small>${esc(b.brand)}</small><br><button class="link">Y aller</button>`;
  el.querySelector('button').addEventListener('click', () => { popup.remove(); onRide(b); }); bubble(el, b.lat, b.lon);
}
/** Redessine les véhicules à leur position du moment. */
function paint() {
  const now = Date.now(); const out = { vehicles: [], followed: [] };
  for (const [id, v] of vehicles) {
    const p = position(v, now); if (!p) { vehicles.delete(id); continue; } const l = v.line; const color = l.color || '#4b5563';
    out[v.followed ? 'followed' : 'vehicles'].push(point(p.at[0], p.at[1], { id, img: `veh|${l.mode}|${color}|${l.text || '#ffffff'}|${p.gps ? 1 : 0}|${String(l.code).slice(0, 7)}`, arrow: `dir|${color}`, alpha: v.realtime || p.gps ? 1 : 0.6, ...(p.dir != null && { dir: p.dir }) }));
    if (popup?.id === id && popup.isOpen()) popup.setLngLat([p.at[1], p.at[0]]);
  }
  show('vehicles', out.vehicles); show('followed', out.followed);
}
/** Zone utile autour du centre : une vue inclinée montre l'horizon, inutile d'y chercher des bus. */
function area() {
  const c = map.getCenter(); const deg = 360 / (512 * 2 ** map.getZoom()); const x = innerWidth * 0.75 * deg; const y = innerHeight * 0.75 * deg * Math.cos(c.lat * Math.PI / 180);
  return { min: `${(c.lat - y).toFixed(4)},${(c.lng - x).toFixed(4)}`, max: `${(c.lat + y).toFixed(4)},${(c.lng + x).toFixed(4)}` };
}
export async function refresh() {
  if (document.hidden) return;
  lastFetch = Date.now(); const gen = generation;
  if (!map || map.getZoom() < MIN_ZOOM) { for (const [k, v] of vehicles) if (!v.followed) vehicles.delete(k); paint(); info({ zoom: true, count: vehicles.size }); locate(); return; }
  let list;
  try { list = await api('vehicles', area()); } catch (e) { info({ error: e.message, count: vehicles.size }); return; }
  if (gen !== generation) return;
  const keep = new Set(); for (const v of list) if (wanted(v) && !(mode.run?.id === v.id)) { put(v); keep.add(v.id); }
  for (const [k, v] of vehicles) if (!v.followed && !keep.has(k)) vehicles.delete(k);
  paint(); info({ count: vehicles.size }); locate();
}
/* GPS réel, quand le réseau le publie : il remplace l'estimation tant qu'il est récent. */
const GLIDE = 6e3; const fresh = (v, now = Date.now()) => v.fix && now - v.fix.seen < MAX_AGE;
async function locate() {
  const gen = generation; const found = await fixes(vehicles.keys()); if (gen !== generation || !found.size) return;
  for (const [id, f] of found) { const v = vehicles.get(id); if (v && v.fix?.seen !== f.seen) { v.from = position(v)?.at || f.at; v.moved = Date.now(); v.fix = f; } }
  info(last);
}
function position(v, now = Date.now()) {
  const p = estimate(v, now); if (!fresh(v, now)) return p;
  const k = Math.min(1, (now - v.moved) / GLIDE); const f = v.from; const g = v.fix.at;
  return { dir: p?.dir, at: [f[0] + (g[0] - f[0]) * k, f[1] + (g[1] - f[1]) * k], leg: p?.leg || v.legs.find((l) => l.end >= now) || v.legs.at(-1), gps: true };
}
function estimate(v, now) {
  const l = v.legs; if (!l.length || now < l[0].start - 60e3 || now > l.at(-1).end + 60e3) return null;
  const leg = l.find((x) => now <= x.end) || l.at(-1); const t = leg.end > leg.start ? Math.min(1, Math.max(0, (now - leg.start) / (leg.end - leg.start))) : 1;
  const p = leg.path; if (p.length < 2) return p[0] ? { at: p[0], leg } : null;
  leg.len ||= p.slice(1).map((b, i) => Math.hypot((b[1] - p[i][1]) * 0.66, b[0] - p[i][0])); leg.sum ||= leg.len.reduce((a, b) => a + b, 0);
  let d = t * leg.sum; let i = 0; while (i < leg.len.length - 1 && d > leg.len[i]) d -= leg.len[i++];
  const k = leg.len[i] ? Math.min(1, d / leg.len[i]) : 1;
  return { dir: leg.len[i] ? Math.round(bearing(p[i], p[i + 1])) : null, at: [p[i][0] + (p[i + 1][0] - p[i][0]) * k, p[i][1] + (p[i + 1][1] - p[i][1]) * k], leg };
}
const describe = (v, { leg, gps: real }) => `<b>${esc(lineName(v.line))}${v.destination ? ` vers ${esc(v.destination)}` : ''}</b><br>${Date.now() < leg.start ? `À quai : ${esc(leg.from)}` : `Prochain arrêt : ${esc(leg.to)} (${time(leg.end)})`}${leg.delay > 1 ? `<br>Retard : ${leg.delay} min` : ''}<br><small>${real ? `Position GPS reçue il y a ${Math.max(0, Math.round((Date.now() - v.fix.seen) / 1000))} s` : v.realtime ? 'Position estimée d’après les heures en temps réel' : 'Position théorique, pas de temps réel'}</small>${v.followed ? '' : '<br><button class="link">Suivre</button>'}`;
/* De près, le mouvement est fluide ; de loin, une image par seconde suffit et ménage la batterie. */
let beat = 0; setInterval(() => { beat += 1; if (!document.hidden && map && vehicles.size && (beat % 4 === 0 || map.getZoom() > 15)) paint(); }, 250);
/** Pour les tests : ce qui est affiché. */
export const shown = () => [...vehicles.values()].map((v) => ({ id: v.id, code: v.line.code, gps: fresh(v), followed: !!v.followed, at: position(v)?.at }));
export const shownBikes = () => [...bikes.values()];
setInterval(() => { if (document.hidden) return; if (Date.now() - bikesAt > 120e3) loadBikes(); if (Date.now() - lastFetch > 44e3) refresh(); else locate(); }, 15e3);
let settle; map?.on('moveend', () => { clearTimeout(settle); settle = setTimeout(() => { refresh(); loadBikes(); }, 700); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastFetch > 20e3) refresh(); });
