import { distance, HttpError } from './util.js';
import { estimateVehicles } from './tracking.js';

/* Réseau SIMULÉ : quelques lignes, coordonnées approximatives, horaires inventés. Sert à essayer l'app sans clé. */
const S = {};
const s = (id, name, lat, lon) => { S[id] = { id, name, lat, lon, city: '' }; return id; };
const net = [
  ['DM1', '1', 'metro', '#FFCD00', '#1a1a1a', 'La Défense - Château de Vincennes', 150, 28, [
    s('defense', 'La Défense', 48.8918, 2.2379), s('esplanade', 'Esplanade de La Défense', 48.8883, 2.2499), s('neuilly', 'Pont de Neuilly', 48.8855, 2.2585), s('sablons', 'Les Sablons', 48.8813, 2.2719),
    s('maillot', 'Porte Maillot', 48.878, 2.2825), s('argentine', 'Argentine', 48.8757, 2.2894), s('etoile', 'Charles de Gaulle - Étoile', 48.8739, 2.295), s('georgev', 'George V', 48.872, 2.3008),
    s('fdr', 'Franklin D. Roosevelt', 48.869, 2.3098), s('clemenceau', 'Champs-Élysées - Clemenceau', 48.8676, 2.3141), s('concorde', 'Concorde', 48.8656, 2.3212), s('tuileries', 'Tuileries', 48.8644, 2.3297),
    s('palaisroyal', 'Palais Royal', 48.8624, 2.3364), s('louvre', 'Louvre - Rivoli', 48.8608, 2.341), s('chatelet', 'Châtelet', 48.8587, 2.3474), s('hdv', 'Hôtel de Ville', 48.8574, 2.3515),
    s('stpaul', 'Saint-Paul', 48.8553, 2.3611), s('bastille', 'Bastille', 48.8531, 2.3692), s('gdl', 'Gare de Lyon', 48.8447, 2.3739), s('reuilly', 'Reuilly - Diderot', 48.8472, 2.3869),
    s('nation', 'Nation', 48.8484, 2.3959), s('pvincennes', 'Porte de Vincennes', 48.847, 2.4107), s('stmande', 'Saint-Mandé', 48.8462, 2.419), s('berault', 'Bérault', 48.8454, 2.429), s('chvincennes', 'Château de Vincennes', 48.8443, 2.4404)]],
  ['DM4', '4', 'metro', '#BE418D', '#ffffff', 'Porte de Clignancourt - Bagneux', 170, 26, [
    s('clignancourt', 'Porte de Clignancourt', 48.8975, 2.3447), s('simplon', 'Simplon', 48.8942, 2.3474), s('marcadet', 'Marcadet - Poissonniers', 48.8913, 2.3497), s('chrouge', 'Château Rouge', 48.8871, 2.3495),
    s('barbes', 'Barbès - Rochechouart', 48.8839, 2.3495), s('gdn', 'Gare du Nord', 48.88, 2.355), s('gde', 'Gare de l’Est', 48.8765, 2.358), s('cheau', 'Château d’Eau', 48.8725, 2.356),
    s('stdenis', 'Strasbourg - Saint-Denis', 48.8694, 2.3545), s('reaumur', 'Réaumur - Sébastopol', 48.8663, 2.3525), s('marcel', 'Étienne Marcel', 48.8637, 2.3489), s('halles', 'Les Halles', 48.8625, 2.3458), 'chatelet',
    s('cite', 'Cité', 48.855, 2.3473), s('stmichel', 'Saint-Michel', 48.8535, 2.344), s('odeon', 'Odéon', 48.852, 2.339), s('sgdp', 'Saint-Germain-des-Prés', 48.8536, 2.3333), s('sulpice', 'Saint-Sulpice', 48.8512, 2.3307),
    s('placide', 'Saint-Placide', 48.847, 2.327), s('montparnasse', 'Montparnasse - Bienvenüe', 48.8421, 2.3215), s('vavin', 'Vavin', 48.8421, 2.3289), s('raspail', 'Raspail', 48.8391, 2.3307), s('denfert', 'Denfert-Rochereau', 48.8338, 2.3324),
    s('mouton', 'Mouton-Duvernet', 48.8313, 2.3298), s('alesia', 'Alésia', 48.8282, 2.327), s('orleans', 'Porte d’Orléans', 48.8232, 2.3255), s('montrouge', 'Mairie de Montrouge', 48.8185, 2.3197), s('bagneux', 'Bagneux', 48.8049, 2.3176)]],
  ['DM14', '14', 'metro', '#62259D', '#ffffff', 'Saint-Denis - Pleyel - Aéroport d’Orly', 160, 45, [
    s('pleyel', 'Saint-Denis - Pleyel', 48.9184, 2.3464), s('mstouen', 'Mairie de Saint-Ouen', 48.9119, 2.3337), s('stouen', 'Saint-Ouen', 48.905, 2.3222), s('pclichy', 'Porte de Clichy', 48.8945, 2.3132), s('cardinet', 'Pont Cardinet', 48.8881, 2.3154),
    s('lazare', 'Saint-Lazare', 48.8754, 2.3261), s('madeleine', 'Madeleine', 48.87, 2.325), s('pyramides', 'Pyramides', 48.866, 2.3346), 'chatelet', 'gdl', s('bercy', 'Bercy', 48.8402, 2.3796), s('emilion', 'Cour Saint-Émilion', 48.8335, 2.3866),
    s('bnf', 'Bibliothèque François Mitterrand', 48.8298, 2.3761), s('olympiades', 'Olympiades', 48.827, 2.3673), s('maisonblanche', 'Maison Blanche', 48.8222, 2.3584), s('bicetre', 'Hôpital Bicêtre', 48.81, 2.352), s('villejuif', 'Villejuif - Gustave Roussy', 48.7935, 2.3493), s('orly', 'Aéroport d’Orly', 48.7286, 2.3595)]],
  ['DRA', 'A', 'rer', '#E2231A', '#ffffff', 'Saint-Germain-en-Laye - Marne-la-Vallée', 300, 50, [
    s('stgermain', 'Saint-Germain-en-Laye', 48.8983, 2.0945), s('nanterre', 'Nanterre - Préfecture', 48.8957, 2.2235), 'defense', 'etoile', s('auber', 'Auber', 48.8726, 2.3297), s('clh', 'Châtelet - Les Halles', 48.8619, 2.3468),
    'gdl', 'nation', s('vincennes', 'Vincennes', 48.8472, 2.433), s('fontenay', 'Val de Fontenay', 48.8534, 2.4887), s('noisy', 'Noisy-le-Grand - Mont d’Est', 48.8431, 2.5497), s('torcy', 'Torcy', 48.8395, 2.655), s('chessy', 'Marne-la-Vallée - Chessy', 48.8706, 2.7825)]],
  ['DRB', 'B', 'rer', '#4B92DB', '#ffffff', 'Aéroport Charles de Gaulle - Massy-Palaiseau', 360, 50, [
    s('cdg2', 'Aéroport CDG 2 TGV', 49.004, 2.5711), s('cdg1', 'Aéroport CDG 1', 49.0098, 2.5607), s('aulnay', 'Aulnay-sous-Bois', 48.9322, 2.4953), s('plaine', 'La Plaine - Stade de France', 48.918, 2.3626), 'gdn', 'clh', 'stmichel',
    s('luxembourg', 'Luxembourg', 48.8463, 2.34), s('portroyal', 'Port-Royal', 48.84, 2.337), 'denfert', s('citeu', 'Cité Universitaire', 48.821, 2.3388), s('laplace', 'Laplace', 48.808, 2.3335), s('blr', 'Bourg-la-Reine', 48.78, 2.3125), s('antony', 'Antony', 48.7551, 2.301), s('massy', 'Massy - Palaiseau', 48.7251, 2.259)]],
  ['DT3', 'T3a', 'tram', '#FF7E2E', '#ffffff', 'Pont du Garigliano - Porte de Vincennes', 330, 20, [
    s('garigliano', 'Pont du Garigliano', 48.839, 2.27), s('vanves', 'Porte de Vanves', 48.827, 2.305), 'orleans', 'citeu', s('italie', 'Porte d’Italie', 48.819, 2.36), s('choisy', 'Porte de Choisy', 48.82, 2.364), s('doree', 'Porte Dorée', 48.835, 2.406), 'pvincennes']],
  ['DB38', '38', 'bus', '#0055C8', '#ffffff', 'Gare du Nord - Porte d’Orléans', 420, 13, ['gdn', 'gde', s('pompidou', 'Centre Georges Pompidou', 48.8606, 2.352), 'chatelet', 'cite', 'luxembourg', 'portroyal', 'denfert', 'alesia', 'orleans']],
  ['DC91', '9106', 'car', '#0F7C5C', '#ffffff', 'Massy-Palaiseau - Dourdan', 900, 55, ['massy', s('ulis', 'Les Ulis', 48.679, 2.17), s('briis', 'Briis-sous-Forges', 48.623, 2.123), s('dourdan', 'Dourdan', 48.533, 2.011)]],
];
const LINES = new Map(net.map(([id, code, mode, color, text, name, headway, kmh, stops]) => {
  const offsets = [0];
  for (let i = 1; i < stops.length; i++) {
    const a = S[stops[i - 1]]; const b = S[stops[i]];
    offsets.push(offsets[i - 1] + Math.round(distance(a.lat, a.lon, b.lat, b.lon) * 1.15 / (kmh / 3.6)) * 1000 + 25e3);
  }
  return [id, { info: { id, code, mode, color, text, name }, headway: headway * 1000, stops, offsets, total: offsets.at(-1) }];
}));
const DWELL = 20e3;
const linesAt = (id) => [...LINES.values()].filter((l) => l.stops.includes(id)).map((l) => l.info);
const full = (id) => ({ ...S[id], lines: linesAt(id) });
const noise = (n) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };

function* trips(l, from, to) {
  for (const back of [false, true]) {
    const stops = back ? [...l.stops].reverse() : l.stops;
    const offs = back ? [...l.offsets].reverse().map((o) => l.total - o) : l.offsets;
    for (let k = Math.floor((from - l.total - 10 * 60e3) / l.headway); k * l.headway <= to; k++) {
      const r = noise(k + (back ? 0.5 : 0) + l.total);
      const late = r > 0.93 ? 5 : r > 0.8 ? 2 : 0;
      const t0 = k * l.headway + (back ? l.headway / 2 : 0) + late * 60e3;
      yield { id: `${l.info.id}-${back ? 'r' : 'a'}-${k}`, line: l, destination: S[stops.at(-1)].name, delay: late, calls: stops.map((x, i) => ({ stop: x, arr: t0 + offs[i], dep: t0 + offs[i] + DWELL })) };
    }
  }
}
const norm = (x) => x.normalize('NFD').replace(/[\u0300-\u036f’'-]/g, ' ').replace(/ +/g, ' ').toLowerCase().trim();

export class Demo {
  get demo() { return true; }
  async search(q) {
    const n = norm(q);
    return {
      lines: [...LINES.values()].map((l) => l.info).filter((l) => norm(l.code) === n || (n.length > 2 && norm(`${l.mode} ${l.code} ${l.name}`).includes(n))),
      places: Object.values(S).filter((x) => norm(x.name).includes(n)).slice(0, 12).map((x) => ({ type: 'stop', id: x.id, name: x.name, lat: x.lat, lon: x.lon })),
    };
  }
  async nearby(lat, lon) {
    return Object.keys(S).map((id) => ({ ...full(id), distance: Math.round(distance(lat, lon, S[id].lat, S[id].lon)) }))
      .sort((a, b) => a.distance - b.distance).slice(0, 12).filter((x) => x.distance < 1500);
  }
  async stop(id) { if (!Object.hasOwn(S, id)) throw new HttpError(404, 'Arrêt introuvable.'); return full(id); }
  async departures(id, now = Date.now()) {
    const stop = await this.stop(id); const departures = [];
    for (const l of LINES.values()) {
      if (!l.stops.includes(id)) continue;
      for (const t of trips(l, now, now + 60 * 60e3)) {
        const c = t.calls.find((x) => x.stop === id);
        if (t.calls.at(-1) === c || c.dep < now || c.arr > now + 60 * 60e3) continue;
        departures.push({ line: l.info, trip: t.id, destination: t.destination, mission: '', at: c.dep, aimed: c.dep - t.delay * 60e3, delay: t.delay, platform: '', atStop: c.arr <= now, cancelled: false, realtime: true });
      }
    }
    return { stop, theoretical: false, departures: departures.sort((a, b) => a.at - b.at).slice(0, 120) };
  }
  get(id) { const l = LINES.get(id); if (!l) throw new HttpError(404, 'Ligne introuvable.'); return l; }
  async lineInfo(id) { return this.get(id).info; }
  async line(id) {
    const l = this.get(id); const stops = l.stops.map((x) => ({ id: x, areaId: x, name: S[x].name, lat: S[x].lat, lon: S[x].lon }));
    return { line: l.info, shape: [stops.map((x) => [x.lat, x.lon])], routes: [{ direction: stops.at(-1).name, stops }, { direction: stops[0].name, stops: [...stops].reverse() }], points: stops };
  }
  async vehicles(id, now = Date.now()) { return estimateVehicles([...trips(this.get(id), now, now)], new Map(Object.entries(S)), [], now); }
  async disruptions() {
    const at = Date.now() - 12 * 60e3; const l = (id) => LINES.get(id).info;
    return [
      { id: 'demo1', severity: 'delay', works: false, title: 'RER B : trafic ralenti', text: 'Exemple simulé. Trains retardés entre Gare du Nord et Aulnay-sous-Bois.', updated: at, stops: [], lines: [l('DRB')] },
      { id: 'demo2', stopsOnly: true, stops: ['italie'], severity: 'blocking', works: true, title: 'Tram T3a : arrêt Porte d’Italie non desservi', text: 'Exemple simulé. Travaux de voirie, reportez-vous à Porte de Choisy.', updated: at, lines: [l('DT3')] },
      { id: 'demo3', severity: 'info', works: false, title: 'Bus 38 : déviation ce week-end', text: 'Exemple simulé. Itinéraire modifié autour de Châtelet.', updated: at, stops: [], lines: [l('DB38')] },
    ];
  }
  /** Connection scan sur les courses simulées. */
  async journeys({ from, to, at, arriveBy, avoid = [], lessWalking }) {
    const results = []; const banned = new Set();
    let start = arriveBy ? at - 100 * 60e3 : at;
    for (let i = 0; i < (arriveBy ? 9 : 4); i++) {
      const j = this.route(from, to, start, avoid, banned, lessWalking ? 700 : 1300);
      if (!j) { if (arriveBy) break; if (!banned.size) break; banned.clear(); start += 10 * 60e3; continue; }
      if (!results.some((r) => r.departure === j.departure && r.arrival === j.arrival)) results.push(j);
      const lines = j.sections.filter((x) => x.line);
      if (!lines.length) break;
      if (arriveBy) start = j.departure + 60e3; else banned.add(lines[i % lines.length].line.id);
    }
    return arriveBy ? results.filter((j) => j.arrival <= at).reverse().slice(0, 4) : results.sort((a, b) => a.arrival - b.arrival);
  }
  route(from, to, at, avoid, banned, reach) {
    const WALK = 1.15; const walk = (m) => Math.round(m * 1.25 / WALK) * 1000;
    const access = (p) => {
      const all = Object.values(S).map((x) => [x.id, distance(p.lat, p.lon, x.lat, x.lon)]).sort((a, b) => a[1] - b[1]);
      const near = all.filter((x) => x[1] <= reach);
      return near.length ? near : all.slice(0, 1);
    };
    const best = new Map(); const back = new Map();
    for (const [id, d] of access(from)) { best.set(id, at + walk(d)); back.set(id, { walk: true }); }
    const egress = new Map(access(to).map(([id, d]) => [id, walk(d)]));
    const conns = [];
    for (const l of LINES.values()) {
      if (banned.has(l.info.id) || avoid.includes(l.info.mode)) continue;
      for (const t of trips(l, at, at + 100 * 60e3)) for (let i = 1; i < t.calls.length; i++) if (t.calls[i - 1].dep >= at) conns.push([t, i]);
    }
    conns.sort((a, b) => a[0].calls[a[1] - 1].dep - b[0].calls[b[1] - 1].dep);
    const boarded = new Map(); const ids = Object.keys(S);
    for (const [t, i] of conns) {
      const a = t.calls[i - 1]; const b = t.calls[i];
      if (!boarded.has(t.id)) {
        const margin = back.get(a.stop)?.trip ? 90e3 : 0;
        if ((best.get(a.stop) ?? Infinity) + margin > a.dep) continue;
        boarded.set(t.id, i - 1);
      }
      if (b.arr >= (best.get(b.stop) ?? Infinity)) continue;
      best.set(b.stop, b.arr); back.set(b.stop, { trip: t, on: boarded.get(t.id), off: i });
      for (const o of ids) {
        const d = distance(S[b.stop].lat, S[b.stop].lon, S[o].lat, S[o].lon);
        const arr = b.arr + walk(d) + 60e3;
        if (o !== b.stop && d < 450 && arr < (best.get(o) ?? Infinity)) { best.set(o, arr); back.set(o, { foot: { trip: t, on: boarded.get(t.id), off: i }, from: b.stop }); }
      }
    }
    let end = null; let arrival = Infinity;
    const direct = walk(distance(from.lat, from.lon, to.lat, to.lon));
    for (const [id, w] of egress) if ((best.get(id) ?? Infinity) + w < arrival && !back.get(id).walk) { end = id; arrival = best.get(id) + w; }
    const spot = (x) => ({ id: x.id || null, name: x.name, lat: x.lat, lon: x.lon });
    const foot = (a, b, dep, arr) => ({ type: 'walk', from: spot(a), to: spot(b), departure: dep, arrival: arr, duration: Math.round((arr - dep) / 1000), delay: 0, path: [[a.lat, a.lon], [b.lat, b.lon]] });
    const wrap = (sections) => {
      const n = sections.filter((x) => x.line).length;
      return { departure: sections[0].departure, arrival: sections.at(-1).arrival, duration: Math.round((sections.at(-1).arrival - sections[0].departure) / 1000), transfers: Math.max(0, n - 1), walking: sections.filter((x) => x.type === 'walk').reduce((t, x) => t + x.duration, 0), co2: null, status: '', sections };
    };
    if (at + direct <= arrival) return direct < 90 * 60e3 && !banned.size ? wrap([foot(from, to, at, at + direct)]) : null;
    if (!end) return null;
    const sections = [foot(S[end], to, best.get(end), arrival)]; let cur = end;
    for (let guard = 0; guard < 12; guard++) {
      let b = back.get(cur);
      if (!b || b.walk) break;
      if (b.foot) { const arr = b.foot.trip.calls[b.foot.off].arr; sections.unshift(foot(S[b.from], S[cur], arr, best.get(cur))); cur = b.from; b = b.foot; }
      const calls = b.trip.calls.slice(b.on, b.off + 1);
      sections.unshift({
        type: 'transit', from: spot(S[calls[0].stop]), to: spot(S[cur]), departure: calls[0].dep, arrival: calls.at(-1).arr, duration: Math.round((calls.at(-1).arr - calls[0].dep) / 1000), delay: b.trip.delay,
        line: b.trip.line.info, direction: b.trip.destination, headsign: '',
        stops: calls.map((c) => ({ name: S[c.stop].name, lat: S[c.stop].lat, lon: S[c.stop].lon, at: c.arr })), path: calls.map((c) => [S[c.stop].lat, S[c.stop].lon]),
      });
      cur = calls[0].stop;
    }
    const first = sections[0]; const d = walk(distance(from.lat, from.lon, S[cur].lat, S[cur].lon));
    sections.unshift(foot(from, S[cur], first.departure - d, first.departure));
    return wrap(sections.filter((x) => x.type !== 'walk' || x.duration > 20));
  }
}
