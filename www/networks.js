/* Annuaire des réseaux français et de leurs lignes (networks.json, construit par tools/networks.py et complété par sync.js). */
import { dist, inkOn, store } from './core.js';
const ids = new Map(); const lists = new Map(); let nets = []; let feedNames = new Set(); let dropped = new Set();
export const plainText = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/* Couleur d'une ligne : celle de l'annuaire, sinon celle vue dans l'API, sinon celle du logo de son réseau. */
const GREY = '4b5563'; const isHex = (c) => /^[0-9a-f]{6}$/i.test(c || ''); let learned = null; const seenColors = () => (learned ||= store.get('colors', {}));
function paint(id, color, text, net) { const c = isHex(color) && color !== GREY ? [color, isHex(text) ? text : inkOn(color)] : seenColors()[id] || (net.color ? [net.color, inkOn(net.color)] : [GREY, 'ffffff']); return { color: `#${c[0]}`, text: `#${c[1]}` }; }
/** Retient la vraie couleur d'une ligne que l'annuaire ne connaissait pas. */
export function learnColor(id, color, text) {
  const l = ids.get(id); const all = seenColors(); if (!l || l.exact || all[id] || !isHex(color) || color.toLowerCase() === GREY) return;
  const c = color.toLowerCase(); all[id] = [c, isHex(text) && text.toLowerCase() !== c ? text.toLowerCase() : inkOn(c)]; l.color = `#${all[id][0]}`; l.text = `#${all[id][1]}`;
  const k = Object.keys(all); if (k.length > 2000) delete all[k[0]]; store.set('colors', all);
}
export function setNetworks({ feeds, nets: raw, dropped: out = {} }) {
  ids.clear(); lists.clear(); feedNames = new Set([...feeds, ...Object.keys(out)]); dropped = new Set(Object.entries(out).flatMap(([f, list]) => list.map((id) => `${f}_${id}`)));
  nets = raw.map(([name, region, city, lat, lon, rows, words, logo, tint], i) => {
    const net = { id: String(i), name, region, city, lat, lon, color: isHex(tint) ? tint : '', logo: /^[0-9a-f]{12}\.(webp|svg)$/.test(logo) ? logo : '', count: rows.length, key: plainText(`${name} ${city} ${region} ${words}`), modes: [...new Set(rows.map((r) => r[4]))] };
    const lines = rows.map(([f, route, code, long, mode, color, text, stops]) => ({ id: `${feeds[f]}_${route}`, code, name: long, mode, exact: isHex(color) && color !== GREY, ...paint(`${feeds[f]}_${route}`, color, text, net), stops: stops.map((s) => (s[0] === '@' ? s : `${feeds[f]}_${s}`)), net }));
    for (const l of lines) ids.set(l.id, l); lists.set(net.id, lines); return net;
  });
}
const tidy = (t) => { const x = t.replace(/^Réseaux? (?:(?:urbains?|interurbains?|scolaires?|saisonniers?|et)\s+)*/i, ''); return x[0].toUpperCase() + x.slice(1); };
/** Ajoute à l'annuaire des lignes vues dans l'API. Celles déjà connues, même par une autre source, sont écartées. */
export function addLines(found, titles = {}) {
  const added = []; const groups = new Map(); for (const l of found) if (!ids.has(l.id) && !dropped.has(l.id)) (groups.get(l.feed) || groups.set(l.feed, []).get(l.feed)).push(l);
  const key = (l) => `${plainText(l.code)}|${l.mode === 'car' ? 'bus' : l.mode}`;
  for (const [feed, list] of groups) {
    const near = nets.filter((n) => dist(n, list[0]) < 40e3); const owners = nets.filter((n) => lists.get(n.id).some((l) => l.id.startsWith(`${feed}_`))); const owner = owners.find((n) => near.includes(n)) || (owners.length === 1 ? owners[0] : null);
    const codes = new Set((feedNames.has(feed) ? [...near, ...owners] : near.filter((n) => { const k = new Set(lists.get(n.id).map(key)); return list.filter((l) => k.has(key(l))).length > list.length * 0.6; })).flatMap((n) => lists.get(n.id).map(key)));
    const fresh = list.filter((l) => l.stops.length && !codes.has(key(l))); if (!fresh.length) continue;
    let net = owner;
    if (!net) {
      const name = tidy(titles[feed] || feed.replace(/^fr-/, '').replace(/-+/g, ' ')); const from = near.sort((a, b) => dist(a, list[0]) - dist(b, list[0]))[0];
      net = nets.find((n) => n.id === `+${feed}`) || { id: `+${feed}`, name, region: from?.region || '', city: from?.city || '', lat: fresh[0].lat, lon: fresh[0].lon, count: 0, key: plainText(`${name} ${from?.city || ''} ${from?.region || ''}`), modes: [] };
      if (!nets.includes(net)) { nets.push(net); lists.set(net.id, []); }
    }
    for (const l of fresh) { const line = { id: l.id, code: l.code, name: l.name, mode: l.mode, ...paint(l.id, '', '', net), stops: l.stops, net }; ids.set(l.id, line); lists.get(net.id).push(line); net.count++; added.push(l); }
  }
  return added;
}
export const networkLine = (id) => ids.get(id) || null;
/** Les numéros changent avec l'annuaire : un favori est retenu par son nom et sa ville. */
export const netKey = (n) => `${n.name}|${n.city || ''}`;
export const networkByKey = (k) => nets.find((n) => netKey(n) === k) || null;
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
