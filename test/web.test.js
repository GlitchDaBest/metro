import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { annotate, bikesOf, boardOf, currentPart, concerns, decode, departure, departuresFrom, directionsOf, oneStop, ownPart, isActive, journeyOf, lastOf, lineById, lineOf, planOptions, sameLine, searchLines, setLines, severityOf } from '../www/data.js';
import { fold } from '../www/reports.js';
import { mapStyle } from '../www/mapstyle.js';
import { feedTitles, gpsFeeds, idfTable, routesToLines } from '../www/sync.js';
import { addLines, find, linesOf, netKey, network, networkByKey, networkLine, setNetworks } from '../www/networks.js';
import { atLocal, inFrance, inkOn, serviceDate, setPlace, time } from '../www/core.js';
import { forget, observe, rode, summary } from '../www/stats.js';
import { address, decodeFeed, setFeeds, shortId, split } from '../www/fleet.js';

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

/* Encodeur minimal, pour fabriquer un message GTFS-RT */
const vi = (n) => { const o = []; while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128); } return [...o, n]; };
const len = (f, b) => [...vi(f * 8 + 2), ...vi(b.length), ...b]; const num = (f, n) => [...vi(f * 8), ...vi(n)];
const flt = (f, x) => [...vi(f * 8 + 5), ...new Uint8Array(new Float32Array([x]).buffer)]; const txt = (f, s) => len(f, [...new TextEncoder().encode(s)]);
const vehicle = (trip, lat, lon, time) => len(2, [...txt(1, 'e'), ...len(4, [...len(1, txt(1, trip)), ...len(2, [...flt(1, lat), ...flt(2, lon)]), ...(time ? num(5, time) : [])])]);

test('GPS : lecture du flux, positions périmées ou absurdes écartées', () => {
  const now = 1_798_736_600_000; const s = now / 1000;
  const feed = new Uint8Array([...len(1, [...txt(1, '2.0'), ...num(3, s - 10)]), ...vehicle('a', 47.5, -2.75, s - 20), ...vehicle('vieux', 47.5, -2.75, s - 900), ...vehicle('nul', 0, 0, s), ...vehicle('sansheure', 49.5, 6.25)]);
  const m = decodeFeed(feed, now);
  assert.deepEqual([...m.keys()], ['a', 'sansheure']); assert.deepEqual(m.get('a'), { at: [47.5, -2.75], seen: now - 20e3 }); assert.equal(m.get('sansheure').seen, now - 10e3);
  assert.throws(() => decodeFeed(feed.subarray(0, 40), now)); assert.throws(() => decodeFeed(new TextEncoder().encode('<html>erreur</html>'), now));
});
test('GPS : une course n’est rattachée qu’à son propre réseau', () => {
  setFeeds({ 'fr-kiceo': 'x', 'fr-kiceo-bis': 'y' });
  assert.deepEqual(split('20261231_17:40_fr-kiceo_2-30_1'), ['fr-kiceo', '2-30_1']); assert.deepEqual(split('20261231_17:40_fr-kiceo-bis_46'), ['fr-kiceo-bis', '46']);
  assert.equal(split(`20261231_17:40_${NET}IDFM:46`), null);
});
test('course décrite sur la journée : seul le trajet en cours est gardé', () => {
  const now = 1e12; const stops = []; const path = [];
  for (let i = 0; i <= 100; i++) { const k = i % 20 < 10 ? i % 20 : 20 - (i % 20); const at = now + (i - 55) * 60e3; stops.push({ name: `s${i}`, lat: 48 + k * 0.02, lon: 2, arr: at, dep: at + (i % 10 ? 0 : 200e3), at }); path.push([48 + k * 0.02, 2]); }
  const r = currentPart({ stops, path, destination: 'fin' }, now);
  assert.deepEqual([r.stops[0].name, r.stops.at(-1).name, r.destination, r.path.length], ['s50', 's60', 's60', 11]);
  const short = { stops: stops.slice(0, 30), path }; assert.equal(currentPart(short, now), short);
});
test('rotations collées : la course choisie est isolée, dans le bon sens', () => {
  // A → B → A → B, 10 arrêts par sens, 10 min de battement ; premier départ à 08:00 à Paris, un retard de 3 min partout
  const t0 = Date.parse('2027-01-05T07:00:00Z'); const stops = []; const path = []; const late = 180e3;
  for (let i = 0; i <= 30; i++) { const k = i % 20 < 10 ? i % 20 : 20 - (i % 20); const aimed = t0 + i * 120e3 + Math.floor(Math.max(0, i - 1) / 10) * 600e3; const aimedDep = aimed + (i && i % 10 === 0 ? 600e3 : 0); stops.push({ name: k === 0 ? 'Gare A' : k === 10 ? 'Port B' : `s${k}`, lat: 48 + k * 0.02, lon: 2, aimed, aimedDep, arr: aimed + late, dep: aimedDep + late, at: aimed + late }); path.push([48 + k * 0.02, 2]); }
  const r = (id) => ({ id, stops, path, destination: 'Port B', dir: '0' }); const ends = (x) => [x.stops[0].name, x.stops.at(-1).name, x.stops.length, x.destination, x.dir];
  const back = ownPart(r('20270105_08:30_fr-x_2'), { destination: 'GARE A', dir: '1', end: 'GARE A' }); assert.deepEqual(ends(back), ['Port B', 'Gare A', 11, 'GARE A', '1']);
  assert.deepEqual(ends(ownPart(r('20270105_08:00_fr-x_1'), { destination: 'Port B', dir: '0', end: 'Port B' })), ['Gare A', 'Port B', 11, 'Port B', '0']);
  assert.deepEqual(ends(ownPart(r('20270105_08:30_fr-x_2'))).slice(0, 4), ['Port B', 'Gare A', 11, 'Gare A']); // sans rien savoir de la course
  assert.equal(ownPart(r('sans-heure')), null); assert.equal(ownPart(r('20270105_03:12_fr-x_9')), null);
  const one = { ...r('20270105_08:00_fr-x_1'), stops: stops.slice(0, 11), path: path.slice(0, 11) }; assert.equal(ownPart(one, { end: 'Port B' }).stops.length, 11);
});
test('fiche horaire : un véhicule ne compte qu’une fois autour d’un arrêt', () => {
  const st = (id, lat, dir, h) => ({ place: { stopId: id, name: id, lat, lon: 2, departure: `2027-01-05T${h}:00Z`, scheduledDeparture: `2027-01-05T${h}:00Z` }, mode: 'BUS', routeId: 'x', displayName: '10', directionId: dir, headsign: 'Là-bas', tripTo: { name: 'Là-bas' }, tripId: `t${dir}${h.slice(0, 2)}` });
  const r = { stopTimes: [st('loin', 48.003, 0, '09:34'), st('moyen', 48.002, 0, '09:36'), st('près', 48.0005, 0, '09:39'), st('près', 48.0005, 0, '10:39'), st('face', 48.001, 1, '09:10')] }; const best = oneStop(r, '48.0,2.0');
  assert.deepEqual(r.stopTimes.map((x) => x.place.name), ['près', 'près', 'face']); assert.deepEqual([...best.values()].map((x) => x.name), ['près', 'face']);
});
test('destination : même nom partout, jamais « vers ici »', () => {
  const at = '2027-01-05T07:00:00Z'; const d = (headsign, to, here) => departure({ place: { name: here, departure: at, scheduledDeparture: at }, mode: 'BUS', routeId: 'x', headsign, tripTo: { name: to }, tripId: `${headsign}${here}`, directionId: 1 });
  assert.equal(d('Questel', 'Plouzané Bourg', 'Questel').destination, 'Plouzané Bourg'); assert.equal(d('Laval', 'Gare SNCF', 'Église').destination, 'Laval'); assert.equal(d('12', 'Gare SNCF', 'Église').destination, 'Gare SNCF'); assert.equal(d('Laval', 'Gare SNCF', 'Église').dir, '1');
});
test('GPS : relais officiel lu directement, autres serveurs par l’application', () => {
  setFeeds({ 'fr-a': 'https://proxy.transport.data.gouv.fr/resource/a', 'fr-b--1': 'https://www.data.gouv.fr/api/1/datasets/r/1' });
  assert.equal(address('fr-a'), 'https://proxy.transport.data.gouv.fr/resource/a'); assert.equal(address('fr-b--1'), '/gps/1');
});
test('GPS : identifiants abrégés', () => assert.deepEqual(['64019{3_48}-Sept', 'ATOUMOD041:ServiceJourney:45:LOC', '46', '3-45'].map(shortId), ['64019', '45', undefined, undefined]));
const directoryFile = JSON.parse(readFileSync(new URL('../www/networks.json', import.meta.url)));
test('annuaire : réseaux régionaux, lignes et recherche partout en France', () => {
  setNetworks(directoryFile); const paris = { lat: 48.86, lon: 2.35 }; const rennes = { lat: 48.11, lon: -1.68 };
  const names = (q, at = paris) => find(q, at).nets.map((n) => n.name);
  assert.ok(names('breizhgo').includes('BreizhGo Car') && names('BreizhGo').includes('BreizhGo TER')); for (const q of ['lyon', 'marseille', 'nomad', 'lio', 'réunion', 'flixbus', 'corse']) assert.ok(names(q).length, q);
  assert.equal(find('rennes c3', paris).lines[0].code, 'C3'); assert.equal(find('c3', rennes).lines[0].net.name, 'STAR'); assert.equal(find('c3', paris).lines.some((l) => l.net.name === 'STAR'), false);
  const l = find('tram a bordeaux', paris).lines[0]; assert.deepEqual([l.mode, l.code], ['tram', 'A']); assert.equal(lineById(l.id), l); assert.ok(l.stops[0].startsWith('fr-'));
  assert.ok(find('((( *', paris)); assert.equal(network('constructor'), null);
});
test('annuaire : une course publiée sous un autre identifiant est reconnue', () => {
  const d = (code, mode, destination, name = '') => ({ destination, line: { id: 'autre', code, mode, name } }); const ter = { id: 'x', code: 'P11', mode: 'train', name: 'GUINGAMP - CARHAIX' }; const car = { id: 'y', code: '229', mode: 'bus', name: 'Carhaix-Rennes' };
  assert.deepEqual([sameLine(ter, d('TER', 'train', 'Carhaix')), sameLine(ter, d('TER', 'train', 'Brest')), sameLine(car, d('229', 'car', 'Gare routière', 'Carhaix - Rennes')), sameLine(car, d('230', 'car', 'Rennes')), sameLine(car, d('229', 'tram', 'Rennes'))], [true, false, true, false, false]);
  assert.deepEqual(['TER 855363', 'TGV INOUI 8816', 'EST 9043', 'T1'].map((displayName) => lineOf({ mode: 'REGIONAL_RAIL', displayName }).code), ['TER', 'TGV', 'Eurostar', 'T1']);
});
test('heures : fuseau du lieu consulté', () => {
  const t = Date.UTC(2026, 0, 5, 12); setPlace({ lat: -20.9, lon: 55.45 }); assert.equal(time(t), '16:00'); setPlace(paris2); assert.equal(time(t), '13:00');
  assert.ok(inFrance({ lat: 14.6, lon: -61.07 }) && !inFrance({ lat: 40.4, lon: -3.7 }));
});
const paris2 = { lat: 48.86, lon: 2.35 };
test('API : lignes et réseaux nouveaux ajoutés, doublons écartés', () => {
  setNetworks({ dropped: { 'fr-a': ['7'] }, feeds: ['fr-a', 'fr-agregat'], nets: [['Kicéo', 'Bretagne', 'Vannes', 47.66, -2.76, [[0, '1', '1', 'Gare', 'bus', '', '', ['s1']]], '']] });
  const reply = (feed, list) => ({ stops: [{ stopId: `${feed}_s`, parentId: `${feed}_p`, lat: 47.66, lon: -2.75 }], routes: list.map(([id, shortName, mode = 'BUS']) => ({ mode, segments: [{ from: 0, to: 0 }], transitRoutes: [{ id, shortName, longName: 'X' }] })) });
  assert.deepEqual(addLines(routesToLines(reply('fr-a', [['1', '1'], ['7', '7'], ['9', '9'], ['z', '', 'HIGHSPEED_RAIL']]))).map((l) => l.id), ['fr-a_9']); assert.equal(linesOf('0').length, 2); assert.deepEqual(networkLine('fr-a_9').stops, ['fr-a_p']);
  assert.equal(addLines(routesToLines(reply('fr-agregat', [['V1', '1']]))).length, 0); // même ligne, vue par un agrégat
  assert.equal(addLines(routesToLines(reply('fr-neuf', [['1', '1'], ['2', '2'], ['3', '3']])), { 'fr-neuf': 'Réseau urbain Neuf' }).length, 3); assert.equal(find('neuf', { lat: 47, lon: -2 }).nets[0].name, 'Neuf');
  assert.equal(addLines(routesToLines(reply('fr-copie', [['a', '1'], ['b', '9']]))).length, 0); assert.deepEqual(routesToLines({ routes: [{ mode: 'BUS' }] }), []);
});
test('API : catalogue GPS, adresses officielles seulement', () => {
  const r = (url, features = ['vehicle_positions']) => ({ format: 'gtfs-rt', features, url }); const ok = 'https://www.data.gouv.fr/api/1/datasets/r/abc'; const src = (name, id) => ({ name, 'x-data-gov-fr-dataset-id': id });
  const d = [{ id: '1', title: 'T1', resources: [r('https://pirate.fr/x'), r(ok)] }, { id: '2', title: 'T2', resources: [r('http://pirate.fr/x')] }];
  assert.deepEqual(gpsFeeds(d, [src('a', '1'), src('b', '2')], { 'fr-a': 'https://www.data.gouv.fr/api/1/datasets/r/vieux', 'fr-c': 'c' }), { 'fr-a': ok, 'fr-c': 'c' });
  assert.deepEqual(feedTitles(d, [src('a', '1')]), { 'fr-a': 'T1' }); assert.throws(() => idfTable([]));
});
test('fond de carte : jour, nuit, satellite et 3D gardent nos tracés, une source connue par couche', () => {
  for (const dark of [false, true]) for (const photo of [false, true]) for (const relief of [false, true]) {
    const s = mapStyle({ dark, photo, relief, data: {} }); const ids = s.layers.map((l) => l.id); assert.equal(new Set(ids).size, ids.length);
    for (const l of s.layers) { assert.ok(l.type === 'background' || s.sources[l.source], l.id); assert.ok(!JSON.stringify(l).includes('null,') , l.id); }
    for (const k of ['trace', 'marche', 'arrets', 'vehicles', 'followed']) assert.ok(ids.includes(k)); assert.equal(ids.includes('batiments-3d'), relief && !photo);
  }
});

test('logos : chaque logo cité existe, aucun fichier en trop, noms douteux refusés', () => {
  const files = new Set(readdirSync(new URL('../www/logos/', import.meta.url))); const used = new Set(directoryFile.nets.map((n) => n[7]).filter(Boolean));
  assert.ok(directoryFile.nets.filter((n) => n[7]).length > 380); for (const f of used) assert.ok(files.has(f), f);
  assert.deepEqual([...files].filter((f) => !used.has(f)), ['idf.webp']);
  setNetworks({ feeds: ['x'], nets: [['A', '', '', 48, 2, [], '', '../../x.svg'], ['B', '', '', 48, 2, [], '', '0123456789ab.webp'], ['C', '', '', 48, 2, [], '']] });
  assert.deepEqual(['0', '1', '2'].map((i) => network(i).logo), ['', '0123456789ab.webp', '']); setNetworks(directoryFile);
});
test('vélos : stations, vélos isolés, trottinettes et emplacements vides écartés', () => {
  const providers = [{ id: 'v', name: 'Vélov', vehicleTypes: [{ id: 'e', formFactor: 'BICYCLE', propulsionType: 'ELECTRIC_ASSIST' }, { id: 'm', formFactor: 'BICYCLE', propulsionType: 'HUMAN' }] }, { id: 'd', name: 'Voi Technology AB', vehicleTypes: [{ id: 'b', formFactor: 'BICYCLE', propulsionType: 'ELECTRIC' }, { id: 't', formFactor: 'SCOOTER_STANDING' }] }];
  const st = (id, providerId, types, more) => ({ id, providerId, name: `Place ${id}`, lat: 45, lon: 4, formFactors: ['BICYCLE'], vehicleTypesAvailable: types, numVehiclesAvailable: 9, ...more });
  const list = bikesOf({ providers, stations: [st('1', 'v', { e: 2, m: 3 }, { vehicleDocksAvailable: { m: 4 } }), st('2', 'v', { m: 0 }), st('3', 'd', { b: 0, t: 5 }), st('4', 'd', { b: 1, t: 5 }), st('5', 'v', { m: 6 }, { isRenting: false }), st('6', 'v', {}, { formFactors: ['CAR'] })],
    vehicles: [{ id: 'x', providerId: 'd', formFactor: 'BICYCLE', propulsionType: 'ELECTRIC' }, { id: 'y', providerId: 'd', formFactor: 'SCOOTER_STANDING' }, { id: 'z', providerId: 'd', formFactor: 'BICYCLE', stationId: '4' }] });
  assert.deepEqual(list.map((b) => [b.id, b.count, b.electric, b.docks]), [['v|1', 5, 2, 4], ['v|2', 0, 0, null], ['d|4', 1, 1, null], ['v|5', 0, 0, null], ['d|x', 1, 1, null]]);
  assert.equal(list[2].brand, 'Voi'); assert.deepEqual(bikesOf({}), []);
});
test('réseaux favoris : retrouvés même si l’annuaire change d’ordre', () => {
  const k = netKey(network('3')); assert.equal(networkByKey(k).name, network('3').name); setNetworks({ ...directoryFile, nets: [...directoryFile.nets].reverse() }); assert.equal(netKey(networkByKey(k)), k); setNetworks(directoryFile); assert.equal(networkByKey('Inconnu|'), null);
});

/* ---------- 1.9 ---------- */
const passage = (at, dir, to, more = {}, place = {}) => ({ mode: 'SUBWAY', routeId: 'fr-x_1', displayName: '1', directionId: dir, headsign: to, tripTo: { name: to }, tripId: `t${at}${to}`, place: { name: 'Centre', departure: new Date(at).toISOString(), scheduledDeparture: new Date(at).toISOString(), ...place }, ...more });
test('jour de service : de 4 h à 4 h, changements d’heure compris', () => {
  setPlace({ lat: 48.85, lon: 2.34 });
  assert.equal(serviceDate(0, Date.parse('2027-01-02T00:50:00Z')), '2027-01-01'); assert.equal(serviceDate(1, Date.parse('2027-01-02T00:50:00Z')), '2027-01-02'); assert.equal(serviceDate(0, Date.parse('2027-01-02T03:30:00Z')), '2027-01-02');
  assert.equal(new Date(atLocal('2027-01-05', 4)).toISOString(), '2027-01-05T03:00:00.000Z'); assert.equal(new Date(atLocal('2027-07-05', 4)).toISOString(), '2027-07-05T02:00:00.000Z');
  assert.equal((atLocal('2027-03-28', 4) - atLocal('2027-03-27', 4)) / 3600e3, 23);
  setPlace({ lat: -21.1, lon: 55.5 }); assert.equal(new Date(atLocal('2027-01-05', 4)).toISOString(), '2027-01-05T00:00:00.000Z'); setPlace({ lat: 48.85, lon: 2.34 });
});
test('fiche horaire : deux sens, branches, doublons et terminus', () => {
  const from = atLocal('2027-01-05', 4); const to = from + 864e5; const h = (x) => from + x * 3600e3;
  const b = boardOf({ place: { name: 'Centre', lat: 48, lon: 2 }, stopTimes: [passage(h(2), '0', 'Nord'), passage(h(2), '0', 'Nord'), passage(h(1), '0', 'Nord'), passage(h(3), '0', 'Est'), passage(h(20.5), '0', 'Est'), passage(h(1.5), '1', 'Sud'), passage(h(4), '1', 'Centre', {}, { pickupType: 'NOT_ALLOWED' }), passage(h(25), '1', 'Sud'), passage(h(5), '1', 'Sud', { cancelled: true })] }, { from, to }, 's1');
  const d = directionsOf(b, 'fr-x_1'); assert.deepEqual(d.map((x) => [x.dir, x.rows.length, x.ends.map((e) => e.name + e.mark)]), [['0', 4, ['Nord', 'Esta']], ['1', 2, ['Sud']]]);
  assert.deepEqual(d[0].rows.map((r) => r.mark), ['', '', 'a', 'a']); assert.ok(d[1].rows[1].cancelled);
  const last = lastOf(b); assert.equal(last.get('fr-x_1|Nord').at, h(2)); assert.equal(last.get('fr-x_1|Sud').at, h(1.5), 'un passage supprimé n’est pas le dernier');
  const off = departuresFrom(b, h(2.5)); assert.deepEqual(off.departures.map((x) => [x.destination, x.realtime]), [['Est', false], ['Sud', false], ['Est', false]]); assert.equal(off.stop.name, 'Centre');
  const blind = boardOf({ stopTimes: [passage(h(1), undefined, 'A'), passage(h(2), undefined, 'B')] }, { from, to }, 's'); assert.equal(directionsOf(blind, 'fr-x_1').length, 2, 'sans sens publié, un sens par terminus');
});
test('vélo et transports dans un même trajet', () => {
  const leg = (mode, a, b, more) => ({ mode, startTime: `2027-01-05T08:${a}:00Z`, endTime: `2027-01-05T08:${b}:00Z`, from: { name: 'START', lat: 48, lon: 2 }, to: { name: 'END', lat: 48, lon: 2 }, legGeometry: { points: '', precision: 6 }, ...more });
  const j = journeyOf({ startTime: '2027-01-05T08:00:00Z', endTime: '2027-01-05T08:30:00Z', duration: 1800, legs: [leg('WALK', '00', '02'), leg('RENTAL', '02', '10', { rental: { systemName: 'Paris', fromStationName: 'Rivoli', toStationName: 'Gare' } }), leg('SUBWAY', '12', '30', { routeId: 'x', displayName: '4', tripId: 't' })] }, 'Ici', 'Là');
  assert.deepEqual(j.sections.map((s) => s.type), ['walk', 'bike', 'transit']); assert.equal(j.biking, 480); assert.equal(j.walking, 120); assert.equal(j.sections[1].brand, 'Vélib’'); assert.equal(j.sections[1].to.name, 'Gare'); assert.equal(j.transfers, 0);
  assert.equal(planOptions({ bike: 'rental' }).preTransitRentalFormFactors, 'BICYCLE'); assert.equal(planOptions({ bike: 'own' }).postTransitModes, undefined); assert.equal(planOptions({}).preTransitModes, undefined);
});
test('ponctualité : un passage compté une fois, avec son dernier retard', () => {
  const mem = new Map(); globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }; const now = Date.parse('2027-01-05T08:00:00Z'); const line = { id: 'L', code: '4', mode: 'metro' }; const dep = (trip, delay, more) => ({ line, trip, at: now + 120e3, delay, realtime: true, cancelled: false, ...more });
  observe([dep('a', 2), dep('b', 0), dep('loin', 9, { at: now + 3600e3 }), dep('theo', null, { realtime: false })], new Set(['L']), now); observe([dep('a', 12)], new Set(), now); observe([dep('autre', 20, { line: { id: 'Z', code: 'Z', mode: 'bus' } })], new Set(['L']), now);
  let s = summary(now); assert.equal(s.lines.length, 1); assert.deepEqual([s.lines[0].count, s.lines[0].late, s.lines[0].mean, s.lines[0].known], [2, 1, 12, false]);
  observe([dep('c', 0), dep('d', null, { realtime: false, cancelled: true }), dep('e', 0)], new Set(['L']), now); s = summary(now); assert.equal(s.lines[0].share, 0.4); assert.equal(s.lines[0].cancelled, 1); assert.ok(s.lines[0].known);
  rode({ duration: 1500, sections: [{ line }, {}] }, now); assert.deepEqual([summary(now).rides, summary(now).minutes], [1, 25]); assert.equal(summary(now + 100 * 864e5).rides, 0); forget(); assert.equal(summary(now).lines.length, 0); delete globalThis.localStorage;
});
test('couleurs : annuaire, puis API, puis logo du réseau', () => {
  setNetworks({ built: 1, feeds: ['fr-a'], nets: [['Net', 'R', 'V', 48, 2, [['0', '1', '1', '', 'bus', 'ff0000', 'ffffff', ['s']], ['0', '2', '2', '', 'bus', '4b5563', 'ffffff', ['s']]], '', '', 'ffe000']] });
  assert.equal(networkLine('fr-a_1').color, '#ff0000'); assert.deepEqual([networkLine('fr-a_2').color, networkLine('fr-a_2').text], ['#ffe000', '#101730']);
  assert.equal(lineOf({ mode: 'BUS', routeId: 'fr-a_2', displayName: '2' }).color, '#ffe000'); lineOf({ mode: 'BUS', routeId: 'fr-a_2', displayName: '2', routeColor: '00AA44', routeTextColor: 'FFFFFF' }); assert.equal(networkLine('fr-a_2').color, '#00aa44');
  lineOf({ mode: 'BUS', routeId: 'fr-a_1', displayName: '1', routeColor: '000000' }); assert.equal(networkLine('fr-a_1').color, '#ff0000'); assert.equal(inkOn('12296b'), 'ffffff'); setNetworks(directoryFile);
});
