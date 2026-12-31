import { Cache, distance, fromParis, htmlToText, HttpError, toParis } from './util.js';
import { estimateVehicles, mainRoutes } from './tracking.js';

const BASE = 'https://prim.iledefrance-mobilites.fr/marketplace';
const REFERENTIAL = 'https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets/referentiel-des-lignes/exports/json?select=id_line,shortname_line,transportmode,transportsubmode,networkname,colourweb_hexa,textcolourweb_hexa&where=status%3D%22active%22';
const DAY = 86400e3;
const SEVERITY = { BLOQUANTE: 'blocking', PERTURBEE: 'delay', INFORMATION: 'info' };
const PHYSICAL = { metro: ['Metro'], rer: ['RapidTransit'], train: ['LocalTrain', 'Train'], tram: ['Tramway'], bus: ['Bus'], car: ['Coach'] };

const RAIL = ['cable', 'car', 'bus', 'tram', 'train', 'rer', 'metro'];
const list = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
const text = (x) => { const v = list(x)[0]; return (typeof v === 'string' ? v : v?.value) || ''; };
const ms = (s) => { const t = Date.parse(s || ''); return Number.isNaN(t) ? null : t; };
/** Dernier identifiant utile : "STIF:Line::C01742:" / "line:IDFM:C01742" -> "C01742" */
export const shortId = (ref) => String(ref?.value ?? ref ?? '').split(':').filter(Boolean).pop() || '';

export function modeOf(physical = '', commercial = '', network = '') {
  const p = `${physical} ${commercial}`.toLowerCase();
  if (/coach|autocar/.test(p) || /express/i.test(network)) return 'car';
  if (/metro|métro/.test(p)) return 'metro';
  if (/rapidtransit|\brer\b/.test(p)) return 'rer';
  if (/tram/.test(p)) return 'tram';
  if (/train|transilien|rail/.test(p)) return 'train';
  return 'bus';
}
/** Référentiel officiel des lignes (couleurs, bus express...), chargé au démarrage. */
const referential = new Map();
const official = (line) => ({ ...line, ...referential.get(line.id) });
export function mapReferential(rows) {
  const mode = (r) => (r.transportmode === 'rail' ? (r.transportsubmode === 'local' ? 'rer' : 'train') : r.transportsubmode === 'expressBus' ? 'car'
    : ['metro', 'tram', 'bus'].includes(r.transportmode) ? r.transportmode : 'cable');
  return rows.filter((r) => r.id_line && r.shortname_line).map((r) => ({ id: r.id_line, code: r.shortname_line, mode: mode(r), color: hex(r.colourweb_hexa, '4b5563'), text: hex(r.textcolourweb_hexa, 'ffffff'), network: r.networkname || '' }));
}
export function mapLine(l) {
  if (!l) return null;
  return official({
    id: shortId(l.id), code: l.code || l.name || '?', name: l.name || '',
    mode: modeOf(l.physical_modes?.[0]?.id, l.commercial_mode?.name, l.network?.name),
    color: hex(l.color, '4b5563'), text: hex(l.text_color, 'ffffff'),
  });
}
const hex = (c, d) => `#${/^[0-9a-f]{6}$/i.test(c || '') ? c : d}`;
const mapStop = (s, lines) => ({
  id: shortId(s.id), name: s.name, city: s.administrative_regions?.[0]?.name || '',
  lat: +s.coord.lat, lon: +s.coord.lon, lines: (lines || s.lines || []).map(mapLine),
});

export function parseStopMonitoring(json, now = Date.now()) {
  const visits = list(json?.Siri?.ServiceDelivery?.StopMonitoringDelivery).flatMap((d) => list(d.MonitoredStopVisit));
  return visits.map((v) => {
    const j = v.MonitoredVehicleJourney || {}; const c = j.MonitoredCall || {};
    const expected = ms(c.ExpectedDepartureTime) ?? ms(c.ExpectedArrivalTime);
    const aimed = ms(c.AimedDepartureTime) ?? ms(c.AimedArrivalTime);
    const status = String(c.DepartureStatus || c.ArrivalStatus || '');
    return {
      lineId: shortId(j.LineRef), trip: shortId(j.FramedVehicleJourneyRef?.DatedVehicleJourneyRef) || null,
      destination: text(j.DestinationName) || text(c.DestinationDisplay) || text(j.DirectionName),
      mission: text(j.JourneyNote), at: expected ?? aimed, aimed,
      delay: expected && aimed ? Math.round((expected - aimed) / 60e3) : null,
      platform: text(c.DeparturePlatformName) || text(c.ArrivalPlatformName), atStop: c.VehicleAtStop === true || c.VehicleAtStop === 'true',
      cancelled: /cancel/i.test(status), realtime: expected != null,
    };
  }).filter((d) => d.at && d.at > now - 45e3).sort((a, b) => a.at - b.at);
}

export function parseTimetable(json) {
  const out = [];
  for (const d of list(json?.Siri?.ServiceDelivery?.EstimatedTimetableDelivery))
    for (const f of list(d.EstimatedJourneyVersionFrame))
      for (const j of list(f.EstimatedVehicleJourney)) {
        const raw = [...list(j.RecordedCalls?.RecordedCall), ...list(j.EstimatedCalls?.EstimatedCall)];
        const calls = raw.filter((c) => !/cancel/i.test(`${c.DepartureStatus} ${c.ArrivalStatus}`)).map((c) => ({
          stop: shortId(c.StopPointRef),
          arr: ms(c.ActualArrivalTime) ?? ms(c.ExpectedArrivalTime) ?? ms(c.AimedArrivalTime),
          dep: ms(c.ActualDepartureTime) ?? ms(c.ExpectedDepartureTime) ?? ms(c.AimedDepartureTime),
        }));
        const c0 = list(j.EstimatedCalls?.EstimatedCall)[0] || {};
        const e = ms(c0.ExpectedArrivalTime) ?? ms(c0.ExpectedDepartureTime);
        const a = ms(c0.AimedArrivalTime) ?? ms(c0.AimedDepartureTime);
        out.push({
          id: String(j.DatedVehicleJourneyRef?.value || j.FramedVehicleJourneyRef?.DatedVehicleJourneyRef || out.length),
          destination: text(j.DestinationName) || text(c0.DestinationDisplay), terminus: shortId(j.DestinationRef), delay: e && a ? Math.round((e - a) / 60e3) : null, calls,
        });
      }
  return out;
}

export function parseDisruptions(json, now = Date.now()) {
  const lines = new Map(); const stops = new Map();
  for (const l of list(json?.lines)) for (const o of list(l.impactedObjects)) for (const id of list(o.disruptionIds)) {
    const set = lines.get(id) || lines.set(id, new Map()).get(id);
    set.set(shortId(l.id), official({ id: shortId(l.id), code: l.shortName || l.name, mode: modeOf(l.mode, '', '') }));
    if (/^stop/.test(o.type)) (stops.get(id) || stops.set(id, new Set()).get(id)).add(shortId(o.id));
  }
  return list(json?.disruptions).filter((d) => {
    const p = list(d.applicationPeriods);
    return !p.length || p.some((x) => (fromParis(x.begin) ?? 0) <= now && (fromParis(x.end) ?? Infinity) >= now);
  }).map((d) => ({
    // Un arrêt fermé est classé « BLOQUANTE » à la source, alors que la ligne circule
    stopsOnly: /non desservi/i.test(`${d.title} ${d.shortMessage}`) && !/interromp|interruption/i.test(d.title), stops: [...(stops.get(d.id) || [])],
    id: d.id, severity: SEVERITY[d.severity] || 'info', works: d.cause === 'TRAVAUX',
    title: htmlToText(d.title), text: htmlToText(d.message || d.shortMessage),
    updated: fromParis(d.lastUpdate), lines: [...(lines.get(d.id)?.values() || [])],
  })).filter((d) => d.lines.length);
}

export function parseJourneys(json) {
  return list(json?.journeys).map((j) => ({
    departure: fromParis(j.departure_date_time), arrival: fromParis(j.arrival_date_time),
    duration: j.duration, transfers: j.nb_transfers ?? 0, walking: j.durations?.walking ?? 0,
    co2: j.co2_emission?.value ?? null, status: j.status || '',
    sections: list(j.sections).map((s) => {
      const pt = s.type === 'public_transport' || s.type === 'on_demand_transport';
      const i = s.display_informations || {};
      const place = (p) => {
        const o = p?.stop_point || p?.address || p?.poi || p?.stop_area || {};
        return { name: o.name || p?.name || '', lat: +(o.coord?.lat ?? 0), lon: +(o.coord?.lon ?? 0), id: shortId(p?.stop_point?.stop_area?.id) || null, point: shortId(p?.stop_point?.id) || null };
      };
      return {
        type: pt ? 'transit' : s.type === 'waiting' ? 'wait' : 'walk',
        from: s.from && place(s.from), to: s.to && place(s.to),
        departure: fromParis(s.departure_date_time), arrival: fromParis(s.arrival_date_time), duration: s.duration,
        delay: s.base_departure_date_time ? Math.round((fromParis(s.departure_date_time) - fromParis(s.base_departure_date_time)) / 60e3) : 0,
        line: pt ? official({
          id: shortId(list(s.links).find((l) => l.type === 'line')?.id), code: i.code || i.label || '', name: i.name || '',
          mode: modeOf(i.physical_mode, i.commercial_mode, i.network), color: hex(i.color, '4b5563'), text: hex(i.text_color, 'ffffff'),
        }) : undefined,
        direction: pt ? i.direction : undefined, headsign: pt ? i.headsign : undefined,
        stops: pt ? list(s.stop_date_times).map((x) => ({
          name: x.stop_point?.name, lat: +x.stop_point?.coord?.lat, lon: +x.stop_point?.coord?.lon, at: fromParis(x.arrival_date_time),
        })) : undefined,
        path: list(s.geojson?.coordinates).map(([lon, lat]) => [lat, lon]),
      };
    }),
  })).filter((j) => j.departure && j.arrival);
}

export class Prim {
  constructor(key, { fetch: f = fetch } = {}) { this.key = key; this.fetch = f; this.cache = new Cache(); this.lineIndex = new Map(); this.usage = {}; }
  get demo() { return false; }

  async call(path, params = {}) {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(params)) for (const x of list(v)) url.searchParams.append(k, x);
    const api = path.split('/').slice(1, 4).join('/').replace(/^(v2\/navitia).*/, '$1');
    const today = new Date().toISOString().slice(0, 10);
    if (this.usage.day !== today) this.usage = { day: today };
    this.usage[api] = (this.usage[api] || 0) + 1;
    let res;
    try {
      res = await this.fetch(url, { headers: { apikey: this.key, accept: 'application/json', 'accept-language': 'fr-FR,fr' }, signal: AbortSignal.timeout(15e3) });
    } catch (e) { console.error(`PRIM ${path} :`, e.cause?.message || e.message); throw new HttpError(502, 'Île-de-France Mobilités ne répond pas. Réessayez dans un instant.'); }
    if (res.ok) {
      try { return await res.json(); } catch { throw new HttpError(502, 'Réponse illisible d’Île-de-France Mobilités.'); }
    }
    const body = await res.text().catch(() => '');
    // Navitia répond 404 quand il n'y a simplement aucun résultat
    if (res.status === 404 && path.startsWith('/v2/navitia')) return {};
    console.error(`PRIM ${path} : HTTP ${res.status} ${body.slice(0, 200)}`);
    if (res.status === 401 || res.status === 403) throw new HttpError(502, 'Clé PRIM refusée. Vérifiez PRIM_API_KEY sur le serveur.');
    if (res.status === 429) throw new HttpError(503, 'Quota Île-de-France Mobilités atteint. Le temps réel reviendra plus tard.');
    throw new HttpError(502, 'Île-de-France Mobilités a renvoyé une erreur. Réessayez dans un instant.');
  }
  /** Sans clé ni quota. En cas d'échec, on garde les couleurs et modes du calculateur. */
  async loadReferential() {
    try {
      const r = await this.fetch(REFERENTIAL, { signal: AbortSignal.timeout(30e3) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      for (const { network, ...l } of mapReferential(await r.json())) { const { id, ...rest } = l; referential.set(id, rest); this.lineIndex.set(id, { ...l, name: network }); }
    } catch (e) { console.error('Référentiel des lignes indisponible :', e.message); }
  }
  searchLines(q) {
    const n = q.toLowerCase().replace(/^(ligne|métro|metro|rer|train|transilien|tram|bus|car)\s+/, '').trim();
    const kind = /^(métro|metro|rer|train|tram|bus|car)\b/i.exec(q)?.[1].toLowerCase().replace('é', 'e');
    return [...this.lineIndex.values()].filter((l) => l.code.toLowerCase().startsWith(n) && (!kind || l.mode === kind))
      .sort((a, b) => a.code.length - b.code.length || RAIL.indexOf(b.mode) - RAIL.indexOf(a.mode)).slice(0, 6);
  }
  remember(lines) { for (const l of lines) if (l?.id) this.lineIndex.set(l.id, l); return lines; }

  search(q) {
    return this.cache.get(`q:${q.toLowerCase()}`, 3600e3, async () => {
      const [places, objects] = await Promise.all([
        this.call('/v2/navitia/places', { q, count: 12, 'type[]': ['stop_area', 'address', 'poi'] }),
        referential.size ? null : this.call('/v2/navitia/pt_objects', { q, count: 6, 'type[]': 'line' }).catch(() => ({})),
      ]);
      return {
        lines: objects ? this.remember(list(objects.pt_objects).map((o) => mapLine(o.line)).filter(Boolean)) : this.searchLines(q),
        places: list(places.places).map((p) => {
          const o = p[p.embedded_type] || {};
          return o.coord && { type: p.embedded_type === 'stop_area' ? 'stop' : 'place', id: shortId(p.id), name: p.name, lat: +o.coord.lat, lon: +o.coord.lon };
        }).filter(Boolean),
      };
    });
  }
  nearby(lat, lon) {
    const la = lat.toFixed(3); const lo = lon.toFixed(3);
    return this.cache.get(`near:${la},${lo}`, 6 * 3600e3, async () => {
      const r = await this.call(`/v2/navitia/coord/${lo};${la}/places_nearby`, { 'type[]': 'stop_area', distance: 1200, count: 25, depth: 3 });
      const stops = list(r.places_nearby).filter((p) => p.stop_area?.coord).map((p) => mapStop(p.stop_area));
      stops.forEach((s) => this.remember(s.lines));
      return stops;
    }).then((s) => s.map((x) => ({ ...x, distance: Math.round(distance(lat, lon, x.lat, x.lon)) })).sort((a, b) => a.distance - b.distance));
  }
  stop(id) {
    return this.cache.get(`stop:${id}`, DAY, async () => {
      const ref = `/v2/navitia/stop_areas/stop_area:IDFM:${id}`;
      const [s, l] = await Promise.all([this.call(ref), this.call(`${ref}/lines`, { count: 100 })]);
      if (!s.stop_areas?.[0]) throw new HttpError(404, 'Arrêt introuvable.');
      const stop = mapStop(s.stop_areas[0], list(l.lines));
      this.remember(stop.lines);
      return stop;
    });
  }
  async departures(id) {
    const [stop, raw] = await Promise.all([
      this.stop(id),
      this.cache.get(`dep:${id}`, 25e3, () => this.call('/stop-monitoring', { MonitoringRef: `STIF:StopArea:SP:${id}:` }), 60e3).catch((e) => ({ failed: e })),
    ]);
    const known = new Map(stop.lines.map((l) => [l.id, l]));
    let deps = raw.failed ? [] : parseStopMonitoring(raw);
    let theoretical = false;
    if (!deps.length) {
      const r = await this.cache.get(`sched:${id}`, 60e3, () => this.call(`/v2/navitia/stop_areas/stop_area:IDFM:${id}/departures`, { count: 40, data_freshness: 'realtime' }))
        .catch((e) => { throw raw.failed || e; });
      theoretical = true;
      deps = list(r.departures).map((d) => {
        const t = d.stop_date_time || {}; const at = fromParis(t.departure_date_time); const aimed = fromParis(t.base_departure_date_time);
        const line = mapLine(d.route?.line);
        if (line) known.set(line.id, line);
        const realtime = t.data_freshness === 'realtime';
        return { lineId: line?.id, destination: d.display_informations?.direction, mission: d.display_informations?.headsign, at, aimed, realtime, delay: realtime && at && aimed ? Math.round((at - aimed) / 60e3) : null, platform: '', atStop: false, cancelled: false };
      }).filter((d) => d.at > Date.now() - 45e3);
    }
    await Promise.all([...new Set(deps.map((d) => d.lineId))].filter((x) => x && !known.has(x)).slice(0, 10)
      .map((x) => this.lineInfo(x).then((l) => known.set(x, l), () => {})));
    return { stop, theoretical, departures: deps.map(({ lineId, ...d }) => ({ ...d, line: known.get(lineId) })).filter((d) => d.line).slice(0, 120) };
  }
  async lineInfo(id) {
    return this.lineIndex.get(id) || (await this.lineRaw(id)).info;
  }
  lineRaw(id) {
    return this.cache.get(`lineraw:${id}`, DAY, async () => {
      const r = await this.call(`/v2/navitia/lines/line:IDFM:${id}`);
      if (!r.lines?.[0]) throw new HttpError(404, 'Ligne introuvable.');
      const l = r.lines[0]; const info = mapLine(l);
      this.remember([info]);
      const g = l.geojson || {};
      const parts = g.type === 'LineString' ? [g.coordinates] : list(g.coordinates);
      return { info, shape: parts.map((p) => p.map(([lon, lat]) => [+lat, +lon])) };
    });
  }
  /** Tracé et arrêts ordonnés, par itinéraire */
  line(id) {
    return this.cache.get(`line:${id}`, DAY, async () => {
      const ref = `/v2/navitia/lines/line:IDFM:${id}`;
      const [{ info, shape }, sched, pts] = await Promise.all([
        this.lineRaw(id),
        this.call(`${ref}/route_schedules`, { items_per_schedule: 1, count: 25, data_freshness: 'base_schedule' }).catch(() => ({})),
        this.call(`${ref}/stop_points`, { count: 1000 }),
      ]);
      const point = (s) => ({ id: shortId(s.id), areaId: shortId(s.stop_area?.id), name: s.name, lat: +s.coord.lat, lon: +s.coord.lon });
      const points = list(pts.stop_points).filter((s) => s.coord).map(point);
      const routes = list(sched.route_schedules).map((r) => ({
        direction: r.display_informations?.direction || '',
        stops: list(r.table?.rows).filter((x) => x.stop_point?.coord).map((x) => point(x.stop_point)),
      })).filter((r) => r.stops.length > 1);
      routes.splice(0, routes.length, ...mainRoutes(routes));
      if (!routes.length && points.length) routes.push({ direction: 'Arrêts desservis', unordered: true, stops: [...new Map(points.map((p) => [p.areaId, p])).values()] });
      return { line: info, shape, routes, points };
    });
  }
  async vehicles(id) {
    const [line, raw] = await Promise.all([
      this.line(id),
      this.cache.get(`et:${id}`, 60e3, () => this.call('/estimated-timetable', { LineRef: `STIF:Line::${id}:` }), 60e3),
    ]);
    const stops = new Map();
    for (const r of line.routes) for (const s of r.stops) stops.set(s.id, s);
    for (const s of line.points) {
      stops.set(s.id, s);
      if (s.areaId && !stops.has(s.areaId)) stops.set(s.areaId, { ...s, id: s.areaId });
    }
    return estimateVehicles(parseTimetable(raw), stops, line.routes.filter((r) => !r.unordered).map((r) => r.stops.map((s) => s.id)), Date.now(), { mixed: line.line.mode === 'metro' });
  }
  async disruptions() {
    const raw = await this.cache.get('disruptions', 120e3, () => this.call('/disruptions_bulk/disruptions/v2'), 30 * 60e3);
    return parseDisruptions(raw).map((d) => ({ ...d, lines: d.lines.map((l) => this.lineIndex.get(l.id) || l) }));
  }
  journeys({ from, to, at, arriveBy, avoid = [], wheelchair, lessWalking }) {
    const p = {
      from: `${from.lon};${from.lat}`, to: `${to.lon};${to.lat}`, datetime: toParis(at), datetime_represents: arriveBy ? 'arrival' : 'departure',
      data_freshness: 'realtime', min_nb_journeys: 4, count: 6,
    };
    const forbidden = avoid.flatMap((m) => PHYSICAL[m] || []).map((x) => `physical_mode:${x}`);
    if (forbidden.length) p['forbidden_uris[]'] = forbidden;
    if (wheelchair) p.wheelchair = 'true';
    if (lessWalking) p.max_walking_duration_to_pt = 600;
    return this.cache.get(`j:${JSON.stringify(p).replace(/(T\d{4})\d\d/, '$1')}`, 45e3, async () => {
      const js = parseJourneys(await this.call('/v2/navitia/journeys', p));
      const rides = js.filter((j) => j.sections.some((s) => s.line) || j.duration < 45 * 60);
      return (rides.length ? rides : js).sort((a, b) => a.arrival - b.arrival);
    }, 0);
  }
}
