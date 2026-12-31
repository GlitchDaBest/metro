import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { annotate, concerns, decode, departure, isActive, journeyOf, lineById, lineOf, searchLines, setLines, severityOf } from '../www/data.js';
import { fold } from '../www/reports.js';

setLines(JSON.parse(readFileSync(new URL('../www/lines.json', import.meta.url))));
const NET = 'fr-reseau-urbain-et-interurbain-dile-de-france-mobilites_';
const iso = (s) => new Date(Date.now() + s * 1000).toISOString();

test('lignes : référentiel officiel, repli sur la réponse', () => {
  const l = lineOf({ routeId: `${NET}IDFM:C01742`, mode: 'REGIONAL_RAIL' });
  assert.deepEqual([l.code, l.mode], ['A', 'rer']);
  assert.equal(lineOf({ routeId: 'x', mode: 'COACH', displayName: '99' }).mode, 'car');
  assert.equal(searchLines('rer b')[0].code, 'B'); assert.equal(searchLines('métro 14')[0].id, 'C01384'); assert.equal(lineById('constructor'), null);
});
test('polylignes', () => assert.deepEqual(decode('_p~iF~ps|U_ulLnnqC_mqNvxq`@').map((p) => p.map((x) => +x.toFixed(3))), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]));
test('passages : retard, mission, voie, suppression', () => {
  const d = departure({ routeId: `${NET}IDFM:C01742`, mode: 'REGIONAL_RAIL', headsign: 'QIRE', tripTo: { name: 'Chessy' }, realTime: true, tripId: 't', place: { departure: iso(600), scheduledDeparture: iso(300), arrival: iso(560), track: '1A' } });
  assert.deepEqual([d.delay, d.mission, d.platform, d.destination, d.cancelled], [5, 'QIRE', '1A', 'Chessy', false]);
  assert.equal(departure({ mode: 'BUS', tripCancelled: true, place: { departure: iso(60) } }).cancelled, true);
});
test('info trafic : période, gravité, ligne concernée', () => {
  assert.equal(isActive({ impactPeriod: [{ start: iso(3600), end: iso(7200) }] }), false); assert.equal(isActive({ impactPeriod: [{ start: iso(-60) }] }), true);
  assert.equal(severityOf({ headerText: 'Métro 6 : Trafic interrompu' }), 'blocking'); assert.equal(severityOf({ effect: 'MODIFIED_SERVICE' }), 'delay'); assert.equal(severityOf({}), 'info');
  const m4 = lineById('C01374'); assert.equal(concerns('Bus 38 : Travaux', m4), false); assert.equal(concerns('Métro 4 : Travaux', m4), true); assert.equal(concerns('Ascenseur en panne', m4), true);
});
test('trajets : étapes et conseil selon les risques', () => {
  const leg = (id, a, b) => ({ mode: 'SUBWAY', routeId: `${NET}IDFM:${id}`, tripId: id, startTime: iso(a), endTime: iso(b), scheduledStartTime: iso(a), from: { name: 'START' }, to: { name: 'B' }, legGeometry: { points: '', precision: 6 } });
  const it = (id, a, b) => journeyOf({ startTime: iso(a), endTime: iso(b), duration: b - a, legs: [leg(id, a, b)] }, 'Chez moi', 'Là-bas');
  const live = [{ id: 'r', type: 'stopped', line: { id: 'C01374' }, up: 3 }];
  const js = annotate([it('C01374', 0, 600), it('C01371', 0, 720)], live);
  assert.equal(js[0].sections[0].from.name, 'Chez moi'); assert.equal(js[0].alerts.length, 1); assert.equal(js[1].recommended, true);
});
test('signalements : votes, retrait, expiration, contenu hostile ignoré', () => {
  const now = Date.now(); const A = 'a'.repeat(24); const B = 'b'.repeat(24); const C = 'c'.repeat(24); const ID = 'd'.repeat(24);
  const ev = (body, ago = 60) => ({ at: now - ago * 1000, body: { v: 1, ...body } }); const base = ev({ id: ID, who: A, type: 'crowd', line: 'C01374', lat: 48.85, lon: 2.35 }, 300);
  const run = (...e) => fold([base, ...e], lineById, now);
  assert.equal(run()[0].line.code, '4');
  assert.equal(run(ev({ vote: ID, who: B, yes: true }), ev({ vote: ID, who: B, yes: true }))[0].up, 1);
  assert.equal(run(ev({ vote: ID, who: B, yes: false }), ev({ vote: ID, who: C, yes: false })).length, 0);
  assert.equal(run(ev({ vote: ID, who: A, yes: false })).length, 0);
  assert.equal(fold([{ ...base, at: now - 21 * 60e3 }], lineById, now).length, 0);
  const bad = [null, 'x', ev({ id: ID, who: A, type: 'constructor', line: 'C01374' }).body, { v: 1, id: '<b>', who: A, type: 'crowd', line: 'C01374' }, { v: 1, id: ID, who: A, type: 'crowd', line: '__proto__' }];
  assert.equal(fold(bad.map((body) => ({ at: now, body })), lineById, now).length, 0);
  const [r] = fold([ev({ id: ID, who: A, type: 'crowd', stop: { id: 's', name: '<img src=x>Odéon' }, lat: 999, lon: 0 })], lineById, now);
  assert.ok(!/[<>]/.test(r.stop.name)); assert.equal(r.lat, null);
});
