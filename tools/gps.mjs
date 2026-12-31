// Construit www/gps.json : réseaux dont le GPS est publié sur le relais transport.data.gouv.fr et qui répondent en ce moment.
// À lancer en journée. Un réseau déjà connu est conservé même s'il ne roule pas. Usage : node tools/gps.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { decodeFeed } from '../www/fleet.js';
const H = { headers: { 'user-agent': 'VoieLibre-Android/1.1' } };
const get = async (u) => { const r = await fetch(u, { ...H, signal: AbortSignal.timeout(20e3) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r; };
const [datasets, transitous] = await Promise.all(['https://transport.data.gouv.fr/api/datasets', 'https://raw.githubusercontent.com/public-transport/transitous/main/feeds/fr.json'].map(async (u) => (await get(u)).json()));
const file = new URL('../www/gps.json', import.meta.url); const out = existsSync(file) ? JSON.parse(readFileSync(file)) : {};
const names = new Map(); // jeu de données → noms des flux horaires chez Transitous
for (const s of transitous.sources) if (s.spec !== 'gtfs-rt' && !s.skip && s['x-data-gov-fr-dataset-id']) (names.get(s['x-data-gov-fr-dataset-id']) || names.set(s['x-data-gov-fr-dataset-id'], new Set()).get(s['x-data-gov-fr-dataset-id'])).add(s.name);
const best = new Map();
await Promise.all(datasets.flatMap((d) => d.resources.filter((r) => r.format === 'gtfs-rt' && r.features?.includes('vehicle_positions') && r.url.startsWith('https://proxy.transport.data.gouv.fr/')).map(async (r) => {
  try {
    const b = new Uint8Array(await (await get(r.url)).arrayBuffer()); const n = decodeFeed(b).size; if (!n) return;
    for (const name of names.get(d.id) || []) { const o = best.get(name); if (!o || n > o.n || (n === o.n && b.length < o.size)) best.set(name, { n, size: b.length, url: r.url }); }
    if (!names.has(d.id)) console.log('absent de Transitous :', d.title);
  } catch (e) { console.log('ignoré :', d.title, e.message); }
})));
for (const [name, x] of best) out[`fr-${name}`] = x.url;
writeFileSync(file, `${JSON.stringify(Object.fromEntries(Object.entries(out).sort()), null, 1)}\n`);
console.log(Object.keys(out).length, 'réseaux avec GPS');
