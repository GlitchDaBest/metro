/* GPS réel des véhicules : flux GTFS-RT publics du relais officiel transport.data.gouv.fr.
   gps.json associe chaque réseau de Transitous à son flux (voir tools/gps.mjs). */
export const MAX_AGE = 180e3; // au-delà, la position est trop vieille : on revient à l'estimation
let feeds = {};
export async function loadFeeds() { feeds = await (await fetch('gps.json')).json(); }
export const setFeeds = (f) => { feeds = f; };

/** « 20261231_17:40_fr-reseau_123 » donne ['fr-reseau', '123'] si ce réseau publie son GPS. */
export function split(tripId) {
  const id = String(tripId).replace(/^\d{8}_\d\d:\d\d_/, ''); let feed = '';
  for (const k of Object.keys(feeds)) if (k.length > feed.length && id.startsWith(`${k}_`)) feed = k;
  return feed ? [feed, id.slice(feed.length + 1)] : null;
}

/** Lit les VehiclePosition d'un message GTFS-RT (protobuf). Renvoie Map(course → {at, seen, speed}). */
export function decodeFeed(buf, now = Date.now()) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); const text = new TextDecoder(); let pos = 0;
  const varint = () => { let v = 0; let s = 1; let b; do { if (pos >= buf.length) throw new Error('Flux GPS tronqué'); b = buf[pos++]; v += (b & 127) * s; s *= 128; } while (b & 128); return v; };
  const read = (end, on) => {
    while (pos < end) {
      const key = varint(); const field = Math.floor(key / 8); const wire = key % 8;
      if (wire === 0) on(field, varint());
      else if (wire === 1) pos += 8;
      else if (wire === 5) { on(field, view.getFloat32(pos, true)); pos += 4; }
      else if (wire === 2) { const stop = varint() + pos; if (stop > end) throw new Error('Flux GPS illisible'); on(field, stop); pos = stop; }
      else throw new Error('Flux GPS illisible');
    }
  };
  const out = new Map(); const found = []; let header = 0;
  read(buf.length, (f, end) => {
    if (f === 1) read(end, (g, x) => { if (g === 3) header = x; });
    if (f !== 2) return;
    read(end, (g, e2) => {
      if (g !== 4) return; const v = {};
      read(e2, (h, x) => {
        if (h === 1) read(x, (i, y) => { if (i === 1) v.trip = text.decode(buf.subarray(pos, y)); });
        else if (h === 2) read(x, (i, y) => { if (i === 1) v.lat = y; if (i === 2) v.lon = y; if (i === 5) v.speed = y; });
        else if (h === 5) v.time = x;
      });
      found.push(v);
    });
  });
  for (const v of found) {
    const seen = Math.min(now, (v.time || header) * 1000);
    if (!v.trip || !v.lat || !v.lon || Math.abs(v.lat) > 90 || Math.abs(v.lon) > 180 || now - seen > MAX_AGE) continue;
    if (!(out.get(v.trip)?.seen > seen)) out.set(v.trip, { at: [v.lat, v.lon], seen });
  }
  return out;
}

const cache = new Map();
async function load(feed) {
  const hit = cache.get(feed); if (hit && Date.now() - hit.at < 14e3) return hit.promise;
  const promise = fetch(feeds[feed], { signal: AbortSignal.timeout(12e3) }).then(async (r) => { if (!r.ok) throw new Error(`GPS ${r.status}`); return decodeFeed(new Uint8Array(await r.arrayBuffer())); });
  cache.set(feed, { at: Date.now(), promise }); return promise;
}
/** Positions GPS connues pour ces courses. Un flux en panne est ignoré : l'estimation prend le relais. */
export async function fixes(tripIds) {
  const wanted = new Map(); for (const id of tripIds) { const s = split(id); if (s) (wanted.get(s[0]) || wanted.set(s[0], []).get(s[0])).push([id, s[1]]); }
  const out = new Map();
  await Promise.all([...wanted].map(async ([feed, list]) => { const f = await load(feed).catch(() => null); if (f) for (const [id, trip] of list) if (f.has(trip)) out.set(id, f.get(trip)); }));
  return out;
}
