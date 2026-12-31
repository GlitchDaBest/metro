import { distance } from './util.js';

const TOP_SPEED = 45; // m/s, tous modes confondus

/**
 * L'API francilienne ne publie pas le GPS des véhicules. On déduit leur position des heures de
 * passage prévues : un véhicule attendu dans 40 s à l'arrêt B, sur un tronçon A->B de 2 min, est aux
 * deux tiers du tronçon.
 *
 * Le flux du métro mélange parfois plusieurs rames sous un même identifiant et saute des arrêts :
 * avec l'option `mixed` on ignore donc les identifiants. Une rame est entre A et B si, et seulement si, le prochain
 * passage est attendu plus tôt en B qu'en A.
 *
 * trips  : [{ id, destination, terminus, delay, calls: [{ stop, arr, dep }] }]  (heures en ms)
 * stops  : Map(id -> { id, areaId, name, lat, lon })
 * routes : [[stopId, ...], ...]  arrêts dans l'ordre, un tableau par sens et par branche
 */
export function estimateVehicles(trips, stops, routes = [], now = Date.now(), { mixed = false } = {}) {
  const area = (id) => stops.get(id)?.areaId || id;
  const lines = routes.map((ids) => ({ ids, set: new Set(ids), at: new Map(ids.map((id, i) => [area(id), i])) }));
  const legs = new Map();
  const runs = [];
  for (const t of trips) {
    const someArrival = t.calls.some((c) => c.arr);
    const calls = t.calls.filter((c) => stops.has(c.stop) && (c.arr || c.dep))
      .map((c, i) => ({ stop: c.stop, arr: c.arr ?? c.dep, dep: Math.max(c.dep ?? c.arr, c.arr ?? 0), origin: i === 0 && !c.arr && someArrival }))
      .sort((a, b) => a.arr - b.arr);
    if (!calls.length) continue;
    const route = pickRoute(calls, t, lines, area);
    const chains = route ? split(calls, route, stops, area) : [calls];
    chains.forEach((chain, n) => {
      runs.push({ trip: t, id: n ? `${t.id}#${n}` : t.id, chain, route });
      for (let i = 1; i < chain.length; i++) {
        if (route && index(route, chain[i], area) - index(route, chain[i - 1], area) !== 1) continue;
        const key = `${area(chain[i - 1].stop)}>${area(chain[i].stop)}`;
        const d = chain[i].arr - chain[i - 1].dep;
        if (d > 0 && d < 90 * 60e3) (legs.get(key) || legs.set(key, []).get(key)).push(d);
      }
    });
  }
  if (mixed) return bySegment(runs, lines, legs, stops, area, now);
  const out = [];
  for (const { trip: t, id, chain, route } of runs) {
    const i = chain.findIndex((c) => c.dep >= now);
    if (i < 0) continue;
    const next = chain[i]; const b = stops.get(next.stop); const docked = next.arr <= now;
    let path; let start = next.arr; let previous = b.name;
    const prev = chain[i - 1];
    if (docked) path = [b];
    else if (prev) {
      if (prev.dep > now) continue;
      path = route ? route.ids.slice(index(route, prev, area), index(route, next, area) + 1).map((x) => stops.get(x)) : [stops.get(prev.stop), b];
      start = prev.dep;
    } else {
      const k = route ? index(route, next, area) : -1;
      if (k < 1 || next.origin) continue; // au départ, ou position indéterminable
      const a = stops.get(route.ids[k - 1]);
      const seen = (legs.get(`${area(a.id)}>${area(next.stop)}`) || []).slice().sort((x, y) => x - y);
      // Sans durée observée : 25 km/h de moyenne, 30 s minimum
      const leg = seen.length ? seen[seen.length >> 1] : Math.max(30e3, distance(a.lat, a.lon, b.lat, b.lon) / 7 * 1000);
      if (next.arr - now > 2 * leg + 120e3) continue; // trop loin pour situer le véhicule honnêtement
      path = [a, b]; start = next.arr - leg;
    }
    path = path.filter(Boolean);
    if (path.length > 1) previous = path[path.length - 2].name;
    out.push({
      id, destination: t.destination, delay: t.delay ?? null, path: path.map((s) => [s.lat, s.lon]), start: Math.round(start), end: Math.round(next.arr),
      previousStop: previous, nextStop: b.name, nextStopId: b.areaId || b.id, atStop: docked,
      upcoming: chain.slice(i, i + 6).map((c) => ({ id: area(c.stop), name: stops.get(c.stop).name, at: Math.round(c.arr) })),
    });
  }
  return out;
}

function bySegment(runs, lines, legs, stops, area, now) {
  const board = new Map(); // quai -> passages à venir
  for (const { trip, chain } of runs) for (const c of chain) if (c.dep >= now) (board.get(c.stop) || board.set(c.stop, []).get(c.stop)).push({ ...c, trip });
  for (const l of board.values()) l.sort((a, b) => a.arr - b.arr);
  const out = []; const seen = new Set();
  for (const { ids } of lines) {
    const known = ids.map((id, i) => ({ i, next: board.get(id)?.[0] })).filter((x) => x.next);
    known.forEach(({ i, next }, k) => {
      if (i === 0) return;
      const before = known[k - 1];
      if (before && before.next.arr <= next.arr) return; // la prochaine rame n'a pas encore passé l'arrêt d'avant
      const from = before ? before.i : i - 1;
      const path = ids.slice(from, i + 1).map((x) => stops.get(x)); const b = path.at(-1);
      let leg = 0;
      for (let n = 1; n < path.length; n++) {
        const d = (legs.get(`${area(path[n - 1].id)}>${area(path[n].id)}`) || []).slice().sort((x, y) => x - y);
        leg += d.length ? d[d.length >> 1] : Math.max(45e3, distance(path[n - 1].lat, path[n - 1].lon, path[n].lat, path[n].lon) / 7 * 1000);
      }
      if (next.arr - now > 2 * leg + 120e3) return;
      const key = `${next.stop}|${next.arr}`; if (seen.has(key)) return; seen.add(key);
      const docked = next.arr <= now; const upcoming = [{ id: area(next.stop), name: b.name, at: Math.round(next.arr) }]; let t = next.arr;
      for (let n = i + 1; n < ids.length && upcoming.length < 6; n++) {
        const c = board.get(ids[n])?.find((x) => x.arr > t + 20e3); if (!c) continue;
        t = c.arr; upcoming.push({ id: area(c.stop), name: stops.get(c.stop).name, at: Math.round(c.arr) });
      }
      out.push({
        id: `${next.trip.id}@${next.stop}`, destination: next.trip.destination, delay: next.trip.delay ?? null, path: (docked ? [b] : path).map((s) => [s.lat, s.lon]),
        start: Math.round(next.arr - leg), end: Math.round(next.arr), previousStop: path.at(-2).name, nextStop: b.name, nextStopId: area(next.stop), atStop: docked, upcoming,
      });
    });
  }
  return out;
}

const index = (route, call, area) => route.at.get(area(call.stop));

function pickRoute(calls, trip, lines, area) {
  let best = null; let top = 0;
  for (const l of lines) {
    let score = 0; let last = null;
    for (const c of calls) {
      const i = index(l, c, area);
      if (i == null) { score -= 1; continue; }
      score += l.set.has(c.stop) ? 1.5 : 1; // le quai distingue souvent le sens
      if (last != null) score += i > last ? 1 : -1;
      last = i;
    }
    if (last == null) continue;
    const end = trip.terminus && l.at.get(area(trip.terminus));
    if (end != null && end !== '') score += end >= last ? 3 : -3;
    if (score > top) { top = score; best = l; }
  }
  return best;
}

function split(calls, route, stops, area) {
  const chains = [];
  for (const c of calls) {
    const i = index(route, c, area);
    if (i == null) continue;
    const s = stops.get(c.stop);
    const fits = chains.filter((ch) => {
      const p = ch.at(-1); const gap = i - index(route, p, area); if (gap < 1) return false;
      const a = stops.get(p.stop); const dt = c.arr - p.arr;
      return dt >= Math.max(gap * 20e3, distance(a.lat, a.lon, s.lat, s.lon) / TOP_SPEED * 1000) && dt <= gap * 6 * 60e3 + 8 * 60e3;
    }).sort((x, y) => index(route, y.at(-1), area) - index(route, x.at(-1), area));
    if (fits.length) fits[0].push(c); else chains.push([c]);
  }
  return chains;
}

/** Retire les itinéraires partiels ou en double : il reste un tracé par sens et par branche. */
export function mainRoutes(routes) {
  const kept = [];
  for (const r of [...routes].sort((a, b) => b.stops.length - a.stops.length)) {
    const redundant = kept.some((k) => {
      const at = new Map(k.stops.map((s, i) => [s.areaId, i]));
      if (!r.stops.every((s) => at.has(s.areaId))) return false;
      let up = 0; for (let i = 1; i < r.stops.length; i++) if (at.get(r.stops[i].areaId) > at.get(r.stops[i - 1].areaId)) up++;
      return up >= (r.stops.length - 1) / 2;
    });
    if (!redundant) kept.push(r);
  }
  return kept;
}
