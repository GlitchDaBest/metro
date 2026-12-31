import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Prim } from './lib/prim.js';
import { Demo } from './lib/demo.js';
import { Reports, REPORT_TYPES, Riders } from './lib/reports.js';
import { HttpError } from './lib/util.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const CSP = "default-src 'self'; img-src 'self' data: https://data.geopf.fr; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const RANK = { blocking: 3, delay: 2, info: 0 };

export function createApp({ provider, dataDir = null, trustProxy = false, ipHeader = '' }) {
  const streams = new Set();
  const reports = new Reports(dataDir, (list) => { for (const s of streams) s.write(`event: reports\ndata: ${JSON.stringify(list)}\n\n`); });
  const riders = new Riders();
  const hits = new Map();
  const beat = setInterval(() => { for (const s of streams) s.write(': ping\n\n'); hits.clear(); }, 25e3);
  beat.unref();

  const id = (v, what) => { if (typeof v !== 'string' || !/^[\w-]{1,40}$/.test(v)) throw new HttpError(400, `${what} invalide.`); return v; };
  const coord = (lat, lon) => {
    const p = { lat: Number(lat), lon: Number(lon) };
    if (lat == null || lon == null || lat === '' || lon === '' || !(Math.abs(p.lat) <= 90) || !(Math.abs(p.lon) <= 180)) throw new HttpError(400, 'Position invalide.');
    return p;
  };
  const device = (v) => { if (typeof v !== 'string' || !/^[\w-]{16,64}$/.test(v)) throw new HttpError(400, 'Appareil non identifié.'); return v; };

  /** Croise un trajet avec l'info trafic officielle et les signalements des voyageurs. */
  async function annotate(journeys) {
    const disruptions = await provider.disruptions().catch(() => []);
    const live = reports.active();
    for (const j of journeys) {
      j.alerts = []; let risk = 0;
      for (const s of j.sections.filter((x) => x.line)) {
        for (const d of disruptions) if (RANK[d.severity] && d.lines.some((l) => l.id === s.line.id) && (!d.stopsOnly || d.stops.some((x) => [s.from.id, s.to.id, s.from.point, s.to.point].includes(x))) && !j.alerts.some((a) => a.id === d.id)) {
          j.alerts.push({ id: d.id, kind: 'official', severity: d.severity, title: d.title, line: s.line }); risk += RANK[d.severity] * 4;
        }
        for (const r of live) {
          if (r.line?.id !== s.line.id || r.type === 'clear') continue;
          j.alerts.push({ id: r.id, kind: 'rider', severity: 'delay', title: REPORT_TYPES[r.type].label + (r.stop ? ` à ${r.stop.name}` : ''), line: s.line, up: r.up });
          risk += r.type === 'heat' || r.type === 'access' ? 0.5 : Math.min(4, 1 + r.up);
        }
        if (s.delay >= 3) risk += s.delay / 3;
      }
      j.risk = Math.round(risk * 10) / 10;
      j.reliability = risk >= 8 ? 'low' : risk >= 3 ? 'medium' : 'high';
    }
    // « Conseillé » : arrivée la plus tôt une fois les risques convertis en minutes
    const best = journeys.reduce((b, j) => (!b || j.arrival + j.risk * 60e3 < b.arrival + b.risk * 60e3 ? j : b), null);
    for (const j of journeys) j.recommended = j === best;
    return journeys;
  }

  const routes = {
    'GET /api/status': async () => ({ demo: provider.demo, now: Date.now(), usage: provider.usage || {}, reportTypes: Object.fromEntries(Object.entries(REPORT_TYPES).map(([k, v]) => [k, v.label])) }),
    'GET /api/search': async (q) => { const s = (q.get('q') || '').trim().slice(0, 80); return s.length < 1 ? { lines: [], places: [] } : provider.search(s); },
    'GET /api/nearby': async (q) => { const p = coord(q.get('lat'), q.get('lon')); return provider.nearby(p.lat, p.lon); },
    'GET /api/departures': async (q) => provider.departures(id(q.get('stop'), 'Arrêt')),
    'GET /api/line': async (q) => { const { points, ...l } = await provider.line(id(q.get('id'), 'Ligne')); return l; },
    'GET /api/vehicles': async (q) => {
      const line = id(q.get('line'), 'Ligne');
      const [vehicles, error] = await provider.vehicles(line).then((v) => [v, null], (e) => { if (!(e instanceof HttpError)) throw e; return [[], e.message]; });
      return { now: Date.now(), vehicles, riders: riders.onLine(line), error };
    },
    'GET /api/disruptions': async () => provider.disruptions(),
    'GET /api/journeys': async (q) => {
      const at = Number(q.get('at')) || Date.now();
      if (Math.abs(at - Date.now()) > 30 * 86400e3) throw new HttpError(400, 'Choisissez une date dans les 30 prochains jours.');
      const name = (k) => (q.get(k) || '').slice(0, 120);
      const list = await provider.journeys({
        from: { ...coord(q.get('fromLat'), q.get('fromLon')), name: name('fromName') || 'Départ' }, to: { ...coord(q.get('toLat'), q.get('toLon')), name: name('toName') || 'Arrivée' },
        at, arriveBy: q.get('arriveBy') === '1', avoid: (q.get('avoid') || '').split(',').filter(Boolean), wheelchair: q.get('wheelchair') === '1', lessWalking: q.get('lessWalking') === '1',
      });
      return annotate(structuredClone(list));
    },
    'GET /api/reports': async () => reports.active(),
    'POST /api/reports': async (_, b) => {
      const p = b.lat != null && b.lon != null ? coord(b.lat, b.lon) : {};
      // On relit la ligne et l'arrêt chez le fournisseur : rien d'affiché ne vient tel quel du client.
      const line = b.lineId ? await provider.lineInfo(id(b.lineId, 'Ligne')) : null;
      const st = b.stopId ? await provider.stop(id(b.stopId, 'Arrêt')) : null;
      const stop = st && { id: st.id, name: st.name };
      // Position publiée : celle de l'arrêt, sinon arrondie à ~100 m
      const pos = st ? { lat: st.lat, lon: st.lon } : p.lat != null ? { lat: +p.lat.toFixed(3), lon: +p.lon.toFixed(3) } : { lat: null, lon: null };
      return reports.add({ device: device(b.device), type: b.type, line, stop, ...pos });
    },
    'POST /api/vote': async (_, b) => ({ report: reports.vote(id(b.id, 'Signalement'), device(b.device), b.yes === true) }),
    'POST /api/onboard': async (_, b) => {
      const d = device(b.device);
      if (b.stop) riders.remove(d); else { const p = coord(b.lat, b.lon); riders.set(d, id(b.lineId, 'Ligne'), p.lat, p.lon); }
      return { ok: true };
    },
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      if (!url.pathname.startsWith('/api/')) return await serveStatic(req, url, res);
      const ip = (trustProxy && ((ipHeader && req.headers[ipHeader]) || String(req.headers['x-forwarded-for'] || '').split(',').pop().trim())) || req.socket.remoteAddress;
      const n = (hits.get(ip) || 0) + 1; hits.set(ip, n);
      if (n > 150) throw new HttpError(429, 'Trop de requêtes. Patientez quelques secondes.');
      if (url.pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        res.write(`event: reports\ndata: ${JSON.stringify(reports.active())}\n\n`);
        streams.add(res); req.on('close', () => streams.delete(res));
        return;
      }
      const handler = routes[`${req.method} ${url.pathname}`];
      if (!handler) throw new HttpError(404, 'Introuvable.');
      send(200, await handler(url.searchParams, req.method === 'POST' ? await readJson(req) : null));
    } catch (e) {
      if (res.headersSent) return res.end();
      if (!(e instanceof HttpError)) console.error(e);
      send(e.status || 500, { error: e instanceof HttpError ? e.message : 'Erreur inattendue du serveur.' });
    }
  });
  server.on('close', () => { clearInterval(beat); reports.save(); });
  server.closeStreams = () => { for (const s of streams) s.end(); };
  return server;
}

async function readJson(req) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'JSON attendu.');
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 10_000) throw new HttpError(413, 'Requête trop volumineuse.'); chunks.push(c); }
  let b; try { b = JSON.parse(Buffer.concat(chunks)); } catch { throw new HttpError(400, 'JSON invalide.'); }
  if (!b || typeof b !== 'object') throw new HttpError(400, 'JSON invalide.');
  return b;
}
async function serveStatic(req, url, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Méthode non autorisée.');
  let path; try { path = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'Adresse invalide.'); }
  const file = normalize(join(PUBLIC, path === '/' ? 'index.html' : path));
  if (!file.startsWith(PUBLIC + sep) || path.includes('\0')) throw new HttpError(404, 'Introuvable.');
  let body; try { body = await readFile(file); } catch { throw new HttpError(404, 'Introuvable.'); }
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': path.startsWith('/vendor/') ? 'public, max-age=604800' : 'no-cache', 'content-security-policy': CSP });
  res.end(req.method === 'HEAD' ? undefined : body);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
  const key = process.env.PRIM_API_KEY?.trim();
  const provider = key ? new Prim(key) : new Demo();
  if (key) { provider.loadReferential(); setInterval(() => provider.loadReferential(), 86400e3).unref(); }
  const server = createApp({ provider, dataDir: process.env.DATA_DIR || join(ROOT, 'data'), trustProxy: process.env.TRUST_PROXY === '1', ipHeader: (process.env.CLIENT_IP_HEADER || '').toLowerCase() });
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => console.log(`Voie Libre : http://localhost:${port}  (${key ? 'temps réel Île-de-France Mobilités' : 'MODE DÉMO, données simulées ; ajoutez PRIM_API_KEY pour le temps réel'})`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.closeStreams(); server.close(() => process.exit(0)); server.closeAllConnections?.(); });
}
