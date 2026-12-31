export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function api(path, params, body) {
  const q = params ? `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''))}` : '';
  let r;
  try {
    r = await fetch(`/api/${path}${q}`, { signal: AbortSignal.timeout(25e3), ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch { throw new Error(navigator.onLine ? 'Le serveur ne répond pas. Réessayez dans un instant.' : 'Vous êtes hors ligne. Le temps réel reviendra avec le réseau.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Une erreur est survenue.');
  return data;
}

export const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(`vl:${k}`)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`vl:${k}`, JSON.stringify(v)); } catch { /* navigation privée */ } },
};
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export const device = store.get('device') || newId();
store.set('device', device);

const hm = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
export const time = (t) => hm.format(t);
export const mins = (sec) => { const m = Math.max(1, Math.round(sec / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
export const ago = (t) => { const m = Math.floor((Date.now() - t) / 60e3); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : `il y a ${Math.floor(m / 60)} h`; };
export const meters = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
export function dist(a, b) {
  const r = Math.PI / 180;
  return Math.hypot((b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), (b.lat - a.lat) * r) * 6371000;
}

export const MODES = { metro: 'Métro', rer: 'RER', train: 'Train', tram: 'Tram', bus: 'Bus', car: 'Car', cable: 'Câble' };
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
  return m < 1 ? '&lt;1<small>min</small>' : m < 60 ? `${m}<small>min</small>` : time(at);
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
  prev: '<path d="M15 5 8 12l7 7"/>', next: '<path d="m9 5 7 7-7 7"/>',
};
export const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ICONS.incident}</svg>`;
export const KIND_COLOR = { crowd: '#7a3fb0', delay: '#b35300', stopped: '#c4231c', skipped: '#c4231c', incident: '#c4231c', access: '#1f5fae', heat: '#b8431a', clear: '#0c7a4a' };
export const dot = (type, small) => `<span class="dot${small ? ' s' : ''}" style="--k:${KIND_COLOR[type] || '#57607a'}">${icon(type)}</span>`;

let toastTimer;
export function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 4500);
}
export async function notify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try { const r = await navigator.serviceWorker.ready; await r.showNotification(title, { body, icon: '/icon-192.png', tag: title, vibrate: [300, 120, 300] }); } catch { /* non pris en charge */ }
}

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
