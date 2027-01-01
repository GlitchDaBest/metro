/* Ponctualité vécue : chaque passage vu en temps réel peu avant son départ, sur les lignes suivies ou empruntées. Tout reste sur le téléphone. */
import { store } from './core.js';

const DAY = 864e5; const KEEP = 90; const MAX = 2000; export const LATE = 5; export const ENOUGH = 5;
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };
const load = () => ({ lines: {}, seen: [], rides: [], ...store.get('ponctualite', {}) });
const save = (d, now) => { const from = Math.floor(now / DAY) - KEEP; d.seen = d.seen.filter((x) => x[1] >= from).slice(-MAX); d.rides = d.rides.filter((x) => x[0] >= from * DAY).slice(-500); store.set('ponctualite', d); };

/** Note les départs imminents des lignes suivies. Un même passage n'est compté qu'une fois, avec son dernier retard connu. */
export function observe(departures, followed, now = Date.now()) {
  const d = load(); const at = new Map(d.seen.map((x, i) => [x[0], i])); let changed = false;
  for (const x of departures) {
    if (!x.trip || !(followed.has(x.line.id) || d.lines[x.line.id]) || x.at < now - 60e3 || x.at > now + 8 * 60e3 || (!x.cancelled && (!x.realtime || x.delay == null))) continue;
    const row = [hash(x.trip), Math.floor(now / DAY), x.line.id, x.cancelled ? 'x' : Math.max(0, x.delay)]; const i = at.get(row[0]);
    if (i != null && d.seen[i][3] === row[3]) continue;
    if (i == null) at.set(row[0], d.seen.push(row) - 1); else d.seen[i] = row;
    const { id, code, name, mode, color, text } = x.line; d.lines[id] = { id, code, name, mode, color, text }; changed = true;
  }
  if (changed) save(d, now);
}
/** Un trajet guidé : ses lignes sont suivies ensuite, même sans être en favori. */
export function rode(journey, now = Date.now()) {
  const used = journey.sections.filter((s) => s.line).map((s) => s.line); if (!used.length) return;
  const d = load(); for (const { id, code, name, mode, color, text } of used) d.lines[id] = { id, code, name, mode, color, text };
  d.rides.push([now, Math.round(journey.duration / 60), used.map((l) => l.id)]); save(d, now);
}
/** Bilan par ligne, les moins ponctuelles d'abord ; celles qu'on connaît trop peu sont à la fin. */
export function summary(now = Date.now()) {
  const d = load(); const by = new Map(); for (const x of d.seen) (by.get(x[2]) || by.set(x[2], []).get(x[2])).push(x[3]);
  const lines = [...by].filter(([id]) => d.lines[id]).map(([id, list]) => {
    const ran = list.filter((x) => x !== 'x'); const late = ran.filter((x) => x >= LATE);
    return { line: d.lines[id], count: list.length, cancelled: list.length - ran.length, late: late.length, share: (late.length + list.length - ran.length) / list.length, mean: late.length ? Math.round(late.reduce((a, b) => a + b, 0) / late.length) : 0, known: list.length >= ENOUGH };
  }).sort((a, b) => b.known - a.known || b.share - a.share || b.count - a.count);
  const month = d.rides.filter((r) => r[0] > now - 30 * DAY); return { lines, rides: month.length, minutes: month.reduce((t, r) => t + r[1], 0) };
}
export const forget = () => store.set('ponctualite', {});
