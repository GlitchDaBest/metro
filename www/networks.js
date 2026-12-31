/* Annuaire des réseaux français et de leurs lignes (networks.json, construit par tools/networks.py). */
import { dist } from './core.js';
const ids = new Map(); const lists = new Map(); let nets = [];
export const plainText = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export async function loadNetworks() { setNetworks(await (await fetch('networks.json')).json()); }
export function setNetworks({ feeds, nets: raw }) {
  ids.clear(); lists.clear();
  nets = raw.map(([name, region, city, lat, lon, rows, words], i) => {
    const net = { id: String(i), name, region, city, lat, lon, count: rows.length, key: plainText(`${name} ${city} ${region} ${words}`), modes: [...new Set(rows.map((r) => r[4]))] };
    const lines = rows.map(([f, route, code, long, mode, color, text, stops]) => ({ id: `${feeds[f]}_${route}`, code, name: long, mode, color: `#${color || '4b5563'}`, text: `#${text || 'ffffff'}`, stops: stops.map((s) => (s[0] === '@' ? s : `${feeds[f]}_${s}`)), net }));
    for (const l of lines) ids.set(l.id, l); lists.set(net.id, lines); return net;
  });
}
export const networkLine = (id) => ids.get(id) || null;
export const network = (id) => nets.find((n) => n.id === id) || null;
export const linesOf = (id) => lists.get(id) || [];
export const networks = (at) => nets.map((n) => ({ ...n, distance: dist(at, n) })).sort((a, b) => a.distance - b.distance);

const KIND = { metro: 'metro', tram: 'tram', tramway: 'tram', bus: 'bus', car: 'bus', train: 'train', ter: 'train', bateau: 'boat', navette: null, ligne: null, reseau: null };
/** « breizhgo », « rennes c3 », « tram a bordeaux » : un numéro de ligne et, ou, un nom de réseau, de ville ou de région. */
export function find(q, at) {
  const words = plainText(q).split(/[\s,]+/).filter(Boolean); const all = networks(at);
  const fits = (n, list) => list.every((w) => n.key.split(/[^a-z0-9]+/).some((k) => k.startsWith(w)));
  const kind = words.map((w) => KIND[w]).find(Boolean); const rest = words.filter((w) => !(w in KIND)); const text = words.filter((w) => w !== 'reseau');
  const found = text.length ? all.filter((n) => text.join('').length > 1 && fits(n, text)) : []; const lines = [];
  for (const code of rest) {
    const others = rest.filter((w) => w !== code); if (code.length > 8) continue;
    // Sans nom de réseau, un numéro seul ne vaut que pour les réseaux proches
    for (const n of all) {
      if (others.length ? !fits(n, others) : n.distance > 60e3) continue;
      for (const l of lists.get(n.id)) { const c = plainText(l.code); if (c.startsWith(code) && (!kind || l.mode === kind)) lines.push([c === code ? 0 : 1, l]); }
    }
  }
  return { nets: found.slice(0, 5), lines: lines.sort((a, b) => a[0] - b[0]).slice(0, 8).map((x) => x[1]) };
}
