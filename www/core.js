export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(`vl:${k}`)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`vl:${k}`, JSON.stringify(v)); } catch { /* navigation privée */ } },
};
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export const device = store.get('device') || newId();
store.set('device', device);

/* Métropole et outre-mer : [latitudes, longitudes, fuseau]. Les heures affichées sont celles du lieu consulté. */
const ZONES = [[41.2, 51.2, -5.3, 9.7, 'Europe/Paris'], [15.7, 18.2, -63.3, -60.9, 'America/Guadeloupe'], [14.3, 15, -61.3, -60.7, 'America/Martinique'], [2, 6, -54.8, -51.4, 'America/Cayenne'], [-23, -19.5, 163.5, 168.2, 'Pacific/Noumea'], [-21.5, -20.7, 55.1, 56, 'Indian/Reunion'], [-13.2, -12.4, 44.8, 45.5, 'Indian/Mayotte']];
const zoneOf = (p) => ZONES.find(([a, b, c, d]) => p.lat > a && p.lat < b && p.lon > c && p.lon < d)?.[4];
export const inFrance = (p) => !!zoneOf(p);
let hm; let zone; let dayOf; let dayName;
export function setPlace(p) { const z = zoneOf(p) || 'Europe/Paris'; if (z !== zone) { zone = z; hm = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: z }); dayOf = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeZone: z }); dayName = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: z }); } }
setPlace({ lat: 48.85, lon: 2.34 });
/* Jour de service : de 4 h à 4 h le lendemain, pour que le dernier métro de 0 h 50 appartienne à la veille. */
export const DAY_START = 4;
export const localDate = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
export const localHour = (t) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(t));
/** Instant où il est h heures le jour donné (AAAA-MM-JJ) au lieu consulté, changements d'heure compris. */
export function atLocal(date, h) {
  const wall = Date.parse(`${date}T${String(h).padStart(2, '0')}:00:00Z`); let t = wall;
  for (let i = 0; i < 2; i++) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(t).map((x) => [x.type, x.value])); t += wall - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`); }
  return t;
}
export const serviceDate = (n = 0, now = Date.now()) => { const d = new Date(`${localDate(now - DAY_START * 3600e3)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Couleur de texte lisible sur un fond donné. */
export const inkOn = (hex) => { const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '101730' : 'ffffff'; };
export const time = (t) => hm.format(t);
/** « lun. 4 janv. » si ce n'est ni aujourd'hui ni dans les prochaines heures de la nuit, sinon rien. */
export const day = (t, now = Date.now()) => (dayOf.format(t) === dayOf.format(now) || Math.abs(t - now) < 6 * 3600e3 ? '' : dayName.format(t));
export const mins = (sec) => { const m = Math.max(1, Math.round(sec / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
export const ago = (t) => { const m = Math.floor((Date.now() - t) / 60e3); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 2880 ? `il y a ${Math.floor(m / 60)} h` : `il y a ${Math.floor(m / 1440)} jours`; };
export const meters = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
export function dist(a, b) {
  const r = Math.PI / 180;
  return Math.hypot((b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), (b.lat - a.lat) * r) * 6371000;
}

export const MODES = { metro: 'Métro', rer: 'RER', train: 'Train', tram: 'Tram', bus: 'Bus', car: 'Car', boat: 'Bateau', cable: 'Câble' };
export const lineName = (l) => (l.mode === 'tram' && /^t/i.test(l.code) ? `Tram ${l.code}` : `${MODES[l.mode] || 'Ligne'} ${l.code}`);
/** Les titres officiels commencent souvent déjà par le nom de la ligne. */
export const alertTitle = (a) => { const n = lineName(a.line); return a.kind !== 'rider' && /^(lignes?|métro|metro|rer|bus|tram|train|car)\b/i.test(a.title) ? a.title : `${n} : ${a.title}`; };
export const badge = (l, small) => `<span class="badge ${esc(l.mode)}${small ? ' s' : ''}" style="--c:${esc(l.color || '#4b5563')};--t:${esc(l.text || '#fff')}" aria-label="${esc(lineName(l))}">${esc(l.code)}</span>`;

export function waitHtml(at, { realtime = true, cancelled = false, atStop = false } = {}) {
  if (cancelled) return '<span class="screen off">Supprimé</span>';
  return `<span class="screen${realtime ? '' : ' plan'}" data-at="${at}" data-dock="${atStop ? 1 : ''}">${waitText(at, atStop)}</span>`;
}
function waitText(at, dock) {
  const m = Math.floor((at - Date.now()) / 60e3);
  if (dock) return 'À quai';
  return m < 1 ? '&lt;1<small>min</small>' : m < 60 ? `${m}<small>min</small>` : `${day(at) ? `<small>${day(at).split(' ').slice(0, 2).join(' ')}</small> ` : ''}${time(at)}`;
}
export function tickWaits() {
  for (const el of document.querySelectorAll('.screen[data-at]')) {
    el.innerHTML = waitText(+el.dataset.at, el.dataset.dock);
    el.classList.toggle('now', +el.dataset.at - Date.now() < 60e3 && !el.classList.contains('plan'));
  }
}

export const ICONS = {
  crowd: '<circle cx="8" cy="8" r="3"/><circle cx="16" cy="8" r="3"/><path d="M2.500 19c0-4 2.500-6 5.500-6s5.500 2 5.500 6M15 13c3.500-.2 6.500 2 6.500 6"/>',
  delay: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3.500 2"/>',
  stopped: '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="M8.500 12h7"/>',
  skipped: '<circle cx="12" cy="12" r="8.500"/><path d="m6 6 12 12"/>',
  incident: '<path d="M12 4 2.800 20h18.400z"/><path d="M12 10v5M12 17.500v.1"/>',
  access: '<path d="M3 19h5L17 8h4"/><path d="m9 5 5 5M14 5 9 10"/>',
  heat: '<path d="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 9v8"/>',
  clear: '<path d="m4 13 5 5L20 6"/>',
  pin: '<path d="M12 21s7-6.200 7-11.500a7 7 0 0 0-14 0C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>',
  walk: '<circle cx="13" cy="4" r="1.500"/><path d="m9 21 2.500-6L9.500 12l1-4.500L14 9l3 2M11.500 15l3 2 1 4M10.500 7.500 7 10v3"/>',
  back: '<path d="M15 5 8 12l7 7"/>', star: '<path d="m12 3.500 2.600 5.400 5.900.8-4.300 4.100 1 5.900-5.200-2.800-5.200 2.800 1-5.900L3.500 9.700l5.900-.8z"/>',
  swap: '<path d="M8 4v15M4 15l4 4 4-4M16 20V5M12 9l4-4 4 4"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>',
  voice: '<path d="M4 10v4h3l5 4V6l-5 4zM16 9a4 4 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11"/>', mute: '<path d="M4 10v4h3l5 4V6l-5 4zM16 10l5 5M21 10l-5 5"/>',
  net: '<circle cx="5" cy="6" r="2.500"/><circle cx="19" cy="6" r="2.500"/><circle cx="12" cy="18" r="2.500"/><path d="M7.500 6h9M6.300 8.200l4.500 7.600M17.700 8.200l-4.500 7.600"/>',
  share: '<path d="M12 15V4M7.500 8 12 3.500 16.500 8M5 13v6.500h14V13"/>', bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l1.500 1.500h-15zM10 21h4"/>',
  bike: '<circle cx="6" cy="16" r="4"/><circle cx="18" cy="16" r="4"/><path d="M6 16 9.500 8h6L18 16M9.500 8 12.500 15h-6M15 5h2"/>', clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3.500 2"/>',
  prev: '<path d="M15 5 8 12l7 7"/>', next: '<path d="m9 5 7 7-7 7"/>',
};
export const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ICONS.incident}</svg>`;
export const KIND_COLOR = { crowd: '#7a3fb0', delay: '#b35300', stopped: '#c4231c', skipped: '#c4231c', incident: '#c4231c', access: '#1f5fae', heat: '#b8431a', clear: '#0c7a4a', net: '#1f47b8' };
export const dot = (type, small) => `<span class="dot${small ? ' s' : ''}" style="--k:${KIND_COLOR[type] || '#57607a'}">${icon(type)}</span>`;

let toastTimer;
export function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 4500);
}
/* Fonctions du téléphone, fournies par l'application Android (absentes dans un simple navigateur) */
export const native = globalThis.VLNative || null;
export const buzz = (ms) => { if (native) native.vibrate(ms); else navigator.vibrate?.(ms); };
export function notify(title, body) { native?.notify(title, body); }
export function speak(text) {
  if (native) { native.speak(text); return; }
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = 'fr-FR'; speechSynthesis.cancel(); speechSynthesis.speak(u);
}
export const hush = () => { if (native) native.speak(''); else window.speechSynthesis?.cancel(); };

/* Position : une seule surveillance pour toute l'app */
export const gps = { pos: null, error: null, listeners: new Set() };
let watching = null;
export function startGps() {
  if (watching != null || !navigator.geolocation) return;
  watching = navigator.geolocation.watchPosition(
    (p) => { gps.pos = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() }; gps.error = null; gps.listeners.forEach((f) => f(gps.pos)); },
    (e) => { gps.error = e.code === 1 ? 'denied' : 'lost'; if (e.code === 1) { navigator.geolocation.clearWatch(watching); watching = null; } gps.listeners.forEach((f) => f(null)); },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
  );
}
export const freshGps = (acc = 120) => (gps.pos && Date.now() - gps.pos.at < 30e3 && gps.pos.accuracy <= acc ? gps.pos : null);
