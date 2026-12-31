/* Signalements entre voyageurs, sans serveur à nous : un canal public ntfy.sh, gardé 6 h.
 * Rien d'autre n'y circule : ni compte, ni position précise, ni texte libre. */
import { device, dist, store } from './core.js';

const CHANNEL = 'https://ntfy.sh/voie-libre-idf-signalements-v1';
const MIN = 60e3;
/* Pas de type « contrôleurs » : diffuser leur présence est un délit (code des transports, art. L2242-10). */
export const REPORT_TYPES = {
  crowd: { label: 'Bondé', ttl: 20 * MIN }, delay: { label: 'Retard', ttl: 25 * MIN }, stopped: { label: 'À l’arrêt', ttl: 20 * MIN }, skipped: { label: 'Arrêt non desservi', ttl: 60 * MIN },
  incident: { label: 'Incident', ttl: 40 * MIN }, access: { label: 'Ascenseur ou escalator en panne', ttl: 6 * 60 * MIN }, heat: { label: 'Trop chaud', ttl: 30 * MIN }, clear: { label: 'Tout roule', ttl: 15 * MIN },
};
const HEX = /^[0-9a-f]{16,32}$/;
const near = (v, min, max) => typeof v === 'number' && v >= min && v <= max;

/** Reconstruit l'état depuis le journal public. Tout y est non fiable : ce qui n'est pas valide est ignoré. */
export function fold(events, lineById, now = Date.now()) {
  const list = new Map();
  for (const { at, body: b } of [...events].sort((a, z) => a.at - z.at)) {
    if (!b || typeof b !== 'object' || b.v !== 1 || !HEX.test(b.who || '') || at > now + MIN) continue;
    if (typeof b.vote === 'string') {
      const r = list.get(b.vote); if (!r || r.expires < at) continue;
      if (r.who === b.who) { if (b.yes !== true) list.delete(b.vote); continue; }
      const before = r.votes.get(b.who); r.votes.set(b.who, b.yes === true ? 1 : -1);
      const v = [...r.votes.values()]; r.up = v.filter((x) => x > 0).length; const down = v.length - r.up;
      if (b.yes === true && before !== 1) r.expires = Math.min(r.at + 12 * 60 * MIN, Math.max(r.expires, at + REPORT_TYPES[r.type].ttl));
      if (down >= 2 && down > r.up) list.delete(b.vote);
      continue;
    }
    const type = Object.hasOwn(REPORT_TYPES, b.type) && REPORT_TYPES[b.type]; if (!type || !HEX.test(b.id || '') || list.has(b.id)) continue;
    const line = typeof b.line === 'string' ? lineById(b.line) : null;
    const name = typeof b.stop?.name === 'string' ? b.stop.name.replace(/[^\p{L}\p{N} .,'’()/-]/gu, '').slice(0, 60).trim() : '';
    const stop = name && typeof b.stop.id === 'string' ? { id: b.stop.id.slice(0, 160), name } : null;
    if (!line && !stop) continue;
    const located = near(b.lat, 48, 49.5) && near(b.lon, 1.2, 3.8);
    list.set(b.id, { id: b.id, who: b.who, type: b.type, line, stop, lat: located ? b.lat : null, lon: located ? b.lon : null, at, expires: at + type.ttl, votes: new Map(), up: 0 });
  }
  return [...list.values()].filter((r) => r.expires > now).sort((a, b) => b.at - a.at);
}

const state = { events: new Map(), lineById: () => null, changed() {} };
export const reports = { active: () => fold(state.events.values(), state.lineById) };
const take = (m) => { if (m?.event !== 'message' || !m.id) return false; let body; try { body = JSON.parse(m.message); } catch { return false; } state.events.set(m.id, { at: m.time * 1000, body }); return true; };

export async function connect(lineById, changed) {
  state.lineById = lineById; state.changed = () => changed(reports.active());
  let source; let retry;
  const pull = async () => {
    try {
      const r = await fetch(`${CHANNEL}/json?poll=1&since=6h`, { signal: AbortSignal.timeout(15e3) }); if (!r.ok) return;
      for (const l of (await r.text()).split('\n')) if (l) try { take(JSON.parse(l)); } catch { /* ligne coupée */ }
      state.changed();
    } catch { /* hors ligne */ }
  };
  const open = () => {
    clearTimeout(retry); source?.close(); if (document.hidden) return;
    pull(); source = new EventSource(`${CHANNEL}/sse`);
    source.addEventListener('message', (e) => { try { if (take(JSON.parse(e.data))) state.changed(); } catch { /* ignoré */ } });
    source.addEventListener('error', () => { if (source.readyState === EventSource.CLOSED) retry = setTimeout(open, 60e3); });
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) source?.close(); else open(); });
  setInterval(() => { for (const [k, e] of state.events) if (Date.now() - e.at > 12 * 60 * MIN) state.events.delete(k); state.changed(); }, 60e3);
  open();
}

const random = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
/** Pseudonyme différent pour chaque signalement : impossible de relier ceux d'une même personne. */
async function alias(id) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${device}:${id}`)); return Array.from(new Uint8Array(h).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join(''); }
async function post(body) {
  let r; try { r = await fetch(CHANNEL, { method: 'POST', body: JSON.stringify({ v: 1, ...body }), signal: AbortSignal.timeout(15e3) }); } catch { throw new Error('Signalement non envoyé : pas de réseau.'); }
  if (r.status === 429) throw new Error('Trop de signalements envoyés. Réessayez plus tard.');
  if (!r.ok) throw new Error('Signalement non envoyé. Réessayez dans un instant.');
  take(await r.json()); state.changed();
}
export async function vote(id, yes) { await post({ vote: id, who: await alias(id), yes }); }
export async function publish({ type, line, stop, pos }) {
  const recent = store.get('sent', []).filter((t) => Date.now() - t < 10 * MIN); if (recent.length >= 6) throw new Error('Trop de signalements. Réessayez dans quelques minutes.');
  // Position arrondie à 100 m environ, ou celle de l'arrêt
  const lat = stop ? stop.lat : pos && +pos.lat.toFixed(3); const lon = stop ? stop.lon : pos && +pos.lon.toFixed(3);
  // Déjà signalé au même endroit : cela vaut confirmation
  const same = reports.active().find((r) => r.type === type && r.line?.id === line?.id && (stop && r.stop ? r.stop.id === stop.id : r.lat != null && lat != null && dist(r, { lat, lon }) < 400));
  if (same) await vote(same.id, true);
  else { const id = random(); await post({ id, who: await alias(id), type, line: line?.id, stop: stop && { id: stop.id, name: stop.name }, lat, lon }); }
  store.set('sent', [...recent, Date.now()]);
}
