import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { Demo } from '../lib/demo.js';
import { parseDisruptions, parseJourneys, parseStopMonitoring, parseTimetable, Prim, shortId } from '../lib/prim.js';
import { Reports, Riders } from '../lib/reports.js';
import { estimateVehicles, mainRoutes } from '../lib/tracking.js';
import { Cache, fromParis, toParis } from '../lib/util.js';

// Les réponses PRIM ci-dessous sont écrites à la main d'après la documentation, pas capturées en production.
const now = Date.parse('2026-06-10T16:00:00Z');
const iso = (s) => new Date(now + s * 1000).toISOString();

test('heure de Paris : été, hiver, aller-retour', () => {
  assert.equal(fromParis('20260610T180000'), Date.parse('2026-06-10T16:00:00Z'));
  assert.equal(fromParis('20261210T180000'), Date.parse('2026-12-10T17:00:00Z'));
  assert.equal(toParis(fromParis('20260329T040000')), '20260329T040000');
});
test('identifiants', () => {
  assert.equal(shortId({ value: 'STIF:Line::C01742:' }), 'C01742');
  assert.equal(shortId('stop_point:IDFM:monomodalStopPlace:43135'), '43135');
});
test('prochains passages SIRI', () => {
  const visit = (exp, aim, extra = {}) => ({ MonitoredVehicleJourney: { LineRef: { value: 'STIF:Line::C01742:' }, DestinationName: [{ value: 'Boissy' }], MonitoredCall: { ExpectedDepartureTime: exp, AimedDepartureTime: aim, DestinationDisplay: [], ...extra } } });
  const d = parseStopMonitoring({ Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: [visit(iso(600), iso(300)), visit(iso(60)), visit(iso(-300)), visit(undefined, iso(900), { DepartureStatus: 'cancelled' })] }] } } }, now);
  assert.equal(d.length, 3);
  assert.deepEqual(d.map((x) => [x.delay, x.realtime, x.cancelled]), [[null, true, false], [5, true, false], [null, false, true]]);
  assert.equal(d[0].destination, 'Boissy');
  assert.deepEqual(parseStopMonitoring({}), []);
});
test('position estimée : entre deux arrêts, arrêt précédent déduit, à quai', () => {
  const stops = new Map([['a', { id: 'a', name: 'A', lat: 48, lon: 2 }], ['b', { id: 'b', name: 'B', lat: 48.01, lon: 2 }], ['c', { id: 'c', name: 'C', lat: 48.02, lon: 2 }]]);
  const call = (stop, s) => ({ stop, arr: now + s * 1000, dep: now + s * 1000 });
  const v = estimateVehicles([
    { id: 'known', calls: [call('a', -10), call('b', 110), call('c', 230)] },
    { id: 'guess', calls: [call('b', 30), call('c', 150)] },
    { id: 'future', calls: [call('a', 300), call('b', 420)] },
    { id: 'dock', calls: [{ stop: 'c', arr: now - 5000, dep: now + 5000 }] },
    { id: 'unknown', calls: [call('zz', 30)] },
  ], stops, [['a', 'b', 'c']], now);
  assert.deepEqual(v.map((x) => x.id), ['known', 'guess', 'dock']);
  assert.equal(v[1].previousStop, 'A');
  assert.equal(v[1].start, now - 90e3); // tronçon A->B observé : 120 s
  assert.equal(v[2].atStop, true);
});
test('métro : rames mélangées séparées, arrêts sautés suivis le long de la ligne', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']; const stops = new Map(ids.map((id, i) => [id, { id, name: id, lat: 48 + i * 0.006, lon: 2 }]));
  const call = (stop, s) => ({ stop, arr: now + s * 1000, dep: now + s * 1000 });
  const v = estimateVehicles([{ id: 't', terminus: 'e', calls: [call('a', -90), call('d', 180), call('b', 40), call('e', 20)] }], stops, [ids, [...ids].reverse()], now, { mixed: true });
  assert.deepEqual(v.map((x) => [x.previousStop, x.nextStop]).sort(), [['a', 'b'], ['d', 'e']]);
  assert.ok(v.every((x) => x.start < now && x.end > now));
  const [w] = estimateVehicles([{ id: 't', terminus: 'e', calls: [call('a', -90), call('d', 180)] }], stops, [ids], now);
  assert.equal(w.path.length, 4);
});
test('itinéraires : doublons partiels retirés, sens et branches gardés', () => {
  const r = (s) => ({ stops: [...s].map((areaId) => ({ areaId })) });
  assert.deepEqual(mainRoutes([r('bad'), r('abcde'), r('edcba'), r('bcd'), r('abxy')]).map((x) => x.stops.map((s) => s.areaId).join('')), ['abcde', 'edcba', 'abxy']);
});
test('horaires par ligne SIRI', () => {
  const t = parseTimetable({ Siri: { ServiceDelivery: { EstimatedTimetableDelivery: [{ EstimatedJourneyVersionFrame: [{ EstimatedVehicleJourney: [{ DatedVehicleJourneyRef: { value: 'x' }, DestinationName: [{ value: 'D' }], EstimatedCalls: { EstimatedCall: [{ StopPointRef: { value: 'STIF:StopPoint:Q:41178:' }, ExpectedArrivalTime: iso(180), AimedArrivalTime: iso(60) }] } }] }] }] } } });
  assert.equal(t[0].calls[0].stop, '41178'); assert.equal(t[0].delay, 2);
});
test('info trafic : période active, HTML nettoyé', () => {
  const d = parseDisruptions({
    disruptions: [
      { id: '1', severity: 'BLOQUANTE', cause: 'TRAVAUX', title: 'T', message: '<p>Coup&eacute;</p><script>x</script>', applicationPeriods: [{ begin: '20260610T000000', end: '20260610T235959' }] },
      { id: '2', severity: 'PERTURBEE', title: 'plus tard', applicationPeriods: [{ begin: '20260701T000000', end: '20260702T000000' }] }],
    lines: [{ id: 'line:IDFM:C01742', shortName: 'A', mode: 'RapidTransit', impactedObjects: [{ disruptionIds: ['1', '2'] }] }],
  }, now);
  assert.equal(d.length, 1); assert.equal(d[0].severity, 'blocking'); assert.equal(d[0].lines[0].mode, 'rer'); assert.ok(!d[0].text.includes('<'));
});
test('itinéraires Navitia', () => {
  const [j] = parseJourneys({ journeys: [{ departure_date_time: '20260610T180000', arrival_date_time: '20260610T183000', duration: 1800, nb_transfers: 0, sections: [{ type: 'public_transport', departure_date_time: '20260610T180500', base_departure_date_time: '20260610T180000', arrival_date_time: '20260610T182500', links: [{ type: 'line', id: 'line:IDFM:C01371' }], display_informations: { code: '1', physical_mode: 'Métro', color: 'FFCD00' }, from: { name: 'a' }, to: { name: 'b' }, geojson: { coordinates: [[2.3, 48.8]] } }] }] });
  assert.equal(j.sections[0].line.id, 'C01371'); assert.equal(j.sections[0].line.mode, 'metro'); assert.equal(j.sections[0].delay, 5); assert.deepEqual(j.sections[0].path, [[48.8, 2.3]]);
});
test('Prim : clé en en-tête, erreurs lisibles, 404 Navitia = vide', async () => {
  let seen; const reply = (status) => new Prim('secret', { fetch: async (u, o) => { seen = [String(u), o.headers.apikey]; return new Response('{}', { status }); } });
  assert.deepEqual(await reply(404).call('/v2/navitia/places', { q: 'x' }), {});
  assert.equal(seen[1], 'secret'); assert.ok(!seen[0].includes('secret'));
  await assert.rejects(reply(429).call('/stop-monitoring'), /Quota/);
  await assert.rejects(reply(401).call('/stop-monitoring'), /Clé PRIM/);
});
test('cache : appels simultanés fusionnés, valeur périmée servie en secours', async () => {
  const c = new Cache(); let n = 0; const load = async () => { if (n++) throw new Error('hs'); return 'ok'; };
  assert.deepEqual(await Promise.all([c.get('k', 0, load), c.get('k', 0, load)]), ['ok', 'ok']);
  assert.equal(n, 1); assert.equal(await c.get('k', -1, load), 'ok'); assert.equal(n, 2);
  await assert.rejects(c.get('z', 0, async () => { throw new Error('hs'); }));
});
test('signalements : fusion, votes, retrait, expiration', () => {
  const r = new Reports(null); const line = { id: 'L' }; const at = { lat: 48.85, lon: 2.35 };
  const a = r.add({ device: 'd1', type: 'crowd', line, ...at }, now);
  assert.equal(a.device, undefined);
  assert.equal(r.add({ device: 'd2', type: 'crowd', line, ...at }, now).up, 1);
  assert.equal(r.active(now).length, 1);
  r.vote(a.id, 'd3', false, now); r.vote(a.id, 'd4', false, now);
  assert.equal(r.active(now).length, 0);
  r.add({ device: 'd1', type: 'delay', line, ...at }, now);
  assert.equal(r.active(now + 26 * 60e3).length, 0);
  assert.throws(() => r.add({ device: 'd', type: 'constructor', line }, now), /inconnu/);
});
test('voyageurs à bord regroupés puis effacés', () => {
  const r = new Riders(); r.set('a', 'L', 48.85, 2.35, now); r.set('b', 'L', 48.8501, 2.35, now); r.set('c', 'M', 48.85, 2.35, now);
  const [g, ...rest] = r.onLine('L', now); assert.equal(g.count, 2); assert.equal(rest.length, 0);
  assert.equal(r.onLine('L', now + 91e3).length, 0);
});
test('HTTP : limite par visiteur derrière un proxy', async (t) => {
  const app = createApp({ provider: new Demo(), trustProxy: true, ipHeader: 'cf-connecting-ip' }); await new Promise((r) => app.listen(0, r)); t.after(() => { app.closeAllConnections(); app.close(); });
  const hit = async (ip) => { const r = await fetch(`http://127.0.0.1:${app.address().port}/api/status`, { headers: { 'cf-connecting-ip': ip, 'x-forwarded-for': '9.9.9.9' } }); await r.arrayBuffer(); return r.status; };
  for (let i = 0; i < 150; i++) await hit('1.1.1.1');
  assert.equal(await hit('1.1.1.1'), 429); assert.equal(await hit('2.2.2.2'), 200);
});
test('HTTP : parcours complet en démo', async (t) => {
  const app = createApp({ provider: new Demo() }); await new Promise((r) => app.listen(0, r)); t.after(() => { app.closeAllConnections(); app.close(); });
  const base = `http://127.0.0.1:${app.address().port}`;
  const get = async (p) => { const r = await fetch(base + p); return [r.status, await r.json()]; };
  const post = async (p, b) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
  assert.equal((await get('/api/status'))[1].demo, true);
  assert.equal((await get('/api/nearby?lat=48.8587&lon=2.3474'))[1][0].id, 'chatelet');
  const [, dep] = await get('/api/departures?stop=chatelet'); assert.ok(dep.departures.length > 20);
  const [, v] = await get('/api/vehicles?line=DM1'); assert.ok(v.vehicles.length > 10);
  const q = 'fromLat=48.8918&fromLon=2.2379&toLat=48.8338&toLon=2.3324';
  const [, js] = await get(`/api/journeys?${q}`);
  assert.ok(js.length >= 2); assert.equal(js.filter((j) => j.recommended).length, 1);
  for (const j of js) for (let i = 1; i < j.sections.length; i++) assert.ok(j.sections[i].departure >= j.sections[i - 1].arrival - 1000, 'étapes dans l’ordre');
  const target = Date.now() + 2 * 3600e3;
  const [, by] = await get(`/api/journeys?${q}&arriveBy=1&at=${target}`); assert.ok(by.length && by.every((j) => j.arrival <= target));
  const [, noMetro] = await get(`/api/journeys?${q}&avoid=metro`); assert.ok(noMetro.every((j) => j.sections.every((s) => s.line?.mode !== 'metro')));
  const [st, rep] = await post('/api/reports', { device: 'a'.repeat(20), type: 'incident', lineId: 'DM1', stopId: 'nation' });
  assert.equal(st, 200); assert.equal(rep.stop.name, 'Nation');
  assert.equal((await post('/api/reports', { device: 'a'.repeat(20), type: 'incident' }))[0], 400);
  assert.equal((await get('/api/departures?stop=../x'))[0], 400);
  assert.equal((await get('/api/nearby'))[0], 400);
  assert.equal((await get('/%2e%2e%2fserver.js'))[0], 404);
});
