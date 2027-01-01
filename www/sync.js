/* Données tenues à jour sans nouvelle version de l'application, directement auprès des API publiques :
   lignes d'Île-de-France, réseaux avec GPS, annuaire national, et lignes nouvelles autour du lieu consulté. */
import { setFeeds } from './fleet.js';
import { addLines, setNetworks } from './networks.js';

const DAY = 864e5; const BOX = 'voie-libre'; const IDFM = 'fr-reseau-urbain-et-interurbain-dile-de-france-mobilites';
const LINES = 'https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets/referentiel-des-lignes/exports/json?select=id_line,shortname_line,transportmode,transportsubmode,networkname,colourweb_hexa,textcolourweb_hexa&where=status%3D%22active%22';
const DATASETS = 'https://transport.data.gouv.fr/api/datasets';
const SOURCES = 'https://raw.githubusercontent.com/public-transport/transitous/main/feeds/fr.json';
const DIRECTORY = 'https://raw.githubusercontent.com/GlitchDaBest/metro/main/www/networks.json';
const ROUTES = 'https://api.transitous.org/api/experimental/map/routes';

const get = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(45e3) }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); };
/* Trop volumineux pour localStorage : on utilise le cache du navigateur */
const box = async () => (globalThis.caches ? caches.open(BOX) : null);
export const saved = async (name) => { try { const r = await (await box())?.match(`/donnees/${name}`); return r ? await r.json() : null; } catch { return null; } };
export const keep = async (name, data) => { try { await (await box())?.put(`/donnees/${name}`, new Response(JSON.stringify(data))); } catch { /* stockage plein : on garde les données embarquées */ } };
/** Efface les journées enregistrées qui ne servent plus. */
export const tidyDays = async (wanted) => { try { const b = await box(); for (const r of await b?.keys() || []) { const n = decodeURIComponent(new URL(r.url).pathname.split('/donnees/')[1] || ''); if (n.startsWith('jour-') && !wanted.has(n)) await b.delete(r); } } catch { /* sans effet */ } };
const bundled = async (file) => (await fetch(file)).json();

/* ---------- Transformations, partagées avec tools/ ---------- */
const hex = (c, d) => (/^[0-9a-f]{6}$/i.test(c || '') ? c.toLowerCase() : d);
export function idfTable(rows) {
  const mode = (r) => (r.transportmode === 'rail' ? (r.transportsubmode === 'local' ? 'rer' : 'train') : r.transportsubmode === 'expressBus' ? 'car' : ['metro', 'tram', 'bus'].includes(r.transportmode) ? r.transportmode : 'cable');
  const out = {}; for (const r of rows) if (r.id_line && r.shortname_line) out[r.id_line] = [r.shortname_line, mode(r), hex(r.colourweb_hexa, '4b5563'), hex(r.textcolourweb_hexa, 'ffffff'), r.networkname || ''];
  if (Object.keys(out).length < 1000) throw new Error('Référentiel incomplet'); return out;
}
/** Réseaux publiant leur GPS. L'adresse connue est gardée tant qu'elle existe encore au catalogue. */
export function gpsFeeds(datasets, sources, known) {
  const out = { ...known }; const byId = new Map(datasets.map((d) => [d.id, d]));
  for (const s of sources) {
    const d = byId.get(s['x-data-gov-fr-dataset-id']); if (!d || s.skip || /^gtfs-rt|gbfs/.test(s.spec || '')) continue;
    const urls = d.resources.filter((r) => r.format === 'gtfs-rt' && r.features?.includes('vehicle_positions') && r.is_available !== false).map((r) => r.url).filter((u) => /^https:\/\/(proxy\.transport\.data\.gouv\.fr\/resource\/|www\.data\.gouv\.fr\/api\/1\/datasets\/r\/)[\w-]+$/.test(u));
    const k = `fr-${s.name}`; if (urls.length && !urls.includes(out[k])) out[k] = urls[0];
  }
  return out;
}
export const feedTitles = (datasets, sources) => { const t = new Map(datasets.map((d) => [d.id, d.title])); return Object.fromEntries(sources.filter((s) => t.has(s['x-data-gov-fr-dataset-id'])).map((s) => [`fr-${s.name}`, t.get(s['x-data-gov-fr-dataset-id'])])); };
const MODES = { BUS: 'bus', COACH: 'car', TRAM: 'tram', SUBWAY: 'metro', FERRY: 'boat', FUNICULAR: 'cable', AERIAL_LIFT: 'cable' };
/** Lignes d'une réponse map/routes. Les trains n'y ont pas de numéro : ils restent ceux de l'annuaire. */
export function routesToLines({ routes = [], stops = [] }) {
  const out = new Map();
  for (const r of routes) {
    const mode = MODES[r.mode]; const seq = r.segments || []; if (!mode || !seq.length) continue;
    const at = [stops[seq[Math.floor(seq.length / 2)].from], stops[seq[0].from]].filter((s) => s?.stopId); if (!at.length) continue;
    for (const t of r.transitRoutes || []) {
      const feed = at[0].stopId.split('_')[0]; const code = (t.shortName || (t.longName || '').slice(0, 12)).trim();
      if (!code || !t.id || !/^fr-/.test(feed) || feed === IDFM || feed.startsWith('fr-horaires-sncf')) continue;
      const id = `${feed}_${t.id}`;
      if (!out.has(id)) out.set(id, { id, feed, code, name: (t.longName || '').slice(0, 70), mode, stops: [...new Set(at.filter((s) => s.stopId.startsWith(`${feed}_`)).map((s) => s.parentId || s.stopId))], lat: at[0].lat, lon: at[0].lon });
    }
  }
  return [...out.values()];
}

/* ---------- Au démarrage : le plus récent de l'embarqué et du téléchargé ---------- */
let titles = {};
export async function loadTables(setLines) {
  const [a, b, c, d] = await Promise.all([bundled('lines.json').catch(() => ({})), saved('lines'), bundled('gps.json').catch(() => ({})), saved('gps')]);
  setLines({ ...a, ...b }); setFeeds({ ...c, ...d });
}
export async function loadDirectory() {
  const [a, b, t, found] = await Promise.all([bundled('networks.json'), saved('networks'), saved('titles'), saved('found')]);
  titles = t || {}; setNetworks(b?.built > a.built ? b : a); if (found) addLines(found, titles);
}

/* ---------- Actualisation ---------- */
const state = () => { try { return JSON.parse(localStorage.getItem('vl:sync')) || {}; } catch { return {}; } };
const mark = (k) => { const s = state(); s[k] = Date.now(); try { localStorage.setItem('vl:sync', JSON.stringify(s)); } catch { /* sans effet */ } };
export const syncedAt = () => state().all || null;
let running = null;
/** Une fois par semaine, ou tout de suite si force. Chaque source est indépendante : une panne n'empêche pas les autres. */
export function refreshData(setLines, force = false) {
  if (running) return running; if (!force && Date.now() - (state().all || 0) < 7 * DAY) return Promise.resolve(null);
  running = (async () => {
    const jobs = await Promise.allSettled([
      get(LINES).then(async (rows) => { const t = idfTable(rows); await keep('lines', t); setLines({ ...await bundled('lines.json'), ...t }); }),
      Promise.all([get(DATASETS), get(SOURCES)]).then(async ([d, { sources }]) => { const g = gpsFeeds(d, sources, await bundled('gps.json')); titles = feedTitles(d, sources); await keep('gps', g); await keep('titles', titles); setFeeds(g); }),
      get(DIRECTORY).then(async (n) => { const now = await bundled('networks.json'); if (n.nets?.length > 200 && n.built > now.built) { await keep('networks', n); await loadDirectory(); } }),
    ]);
    const ok = jobs.slice(0, 2).filter((j) => j.status === 'fulfilled').length; if (ok) mark('all'); return ok === 2;
  })().finally(() => { running = null; });
  return running;
}
/** Demande à Transitous les lignes desservant une zone et ajoute celles qui manquent. Renvoie leur nombre. */
export async function discover(p) {
  const tile = `${p.lat.toFixed(1)},${p.lon.toFixed(1)}`; if (Date.now() - (state()[tile] || 0) < 7 * DAY) return 0;
  const q = new URLSearchParams({ zoom: 14, min: `${(p.lat - 0.05).toFixed(3)},${(p.lon - 0.07).toFixed(3)}`, max: `${(p.lat + 0.05).toFixed(3)},${(p.lon + 0.07).toFixed(3)}` });
  const lines = addLines(routesToLines(await get(`${ROUTES}?${q}`)), titles); mark(tile);
  if (lines.length) await keep('found', [...new Map([...(await saved('found') || []), ...lines].map((l) => [l.id, l])).values()].slice(-3000));
  return lines.length;
}
