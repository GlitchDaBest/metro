/* API de mise à jour de Voie Libre, sur Cloudflare Workers. Aucune clé, aucune base, aucun journal.
 *   GET /v1/version          la dernière version publiée : { version, code, notes, date, size, sha256, url }
 *   GET /v1/apk/1.9.1.apk    son fichier
 * Tout vient des Releases publiées du dépôt, où le robot range version.json à côté de l'APK : un brouillon reste invisible. */
const RELEASES = 'https://github.com/GlitchDaBest/metro/releases/';
const VERSION = /^\d{1,4}(\.\d{1,4}){1,3}$/;

const json = (body, status = 200, age = 0) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': age ? `public, max-age=${age}` : 'no-store', 'x-content-type-options': 'nosniff' } });
/** Lecture gardée en mémoire par Cloudflare, pour ne pas solliciter GitHub à chaque téléphone. */
const read = (path, ttl) => fetch(RELEASES + path, { headers: { 'user-agent': 'VoieLibre-API' }, cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': ttl, 404: 30, '500-599': 0 } } });

async function version(origin) {
  const r = await read('latest/download/version.json', 300);
  if (r.status === 404) return json({ error: 'Aucune version publiée.' }, 404);
  if (!r.ok) return json({ error: 'GitHub ne répond pas.' }, 502);
  const v = await r.json().catch(() => null);
  if (!v || !VERSION.test(v.version) || !Number.isInteger(v.code) || !(v.size > 0) || !/^[0-9a-f]{64}$/.test(v.sha256)) return json({ error: 'Version illisible.' }, 502);
  return json({ version: v.version, code: v.code, notes: String(v.notes || ''), date: String(v.date || ''), size: v.size, sha256: v.sha256, url: `${origin}/v1/apk/${v.version}.apk` }, 200, 300);
}
async function apk(name) {
  const r = await read(`download/v${name}/voie-libre.apk`, 86400);
  if (!r.ok) return json({ error: r.status === 404 ? 'Version inconnue.' : 'GitHub ne répond pas.' }, r.status === 404 ? 404 : 502);
  const headers = { 'content-type': 'application/vnd.android.package-archive', 'content-disposition': `attachment; filename="voie-libre-${name}.apk"`, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' };
  const size = r.headers.get('content-length'); if (size) headers['content-length'] = size;
  return new Response(r.body, { headers });
}

export default {
  async fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Méthode refusée.' }, 405);
    const { origin, pathname } = new URL(request.url); const file = /^\/v1\/apk\/([\d.]+)\.apk$/.exec(pathname);
    try {
      if (pathname === '/v1/version') return await version(origin);
      if (file && VERSION.test(file[1])) return await apk(file[1]);
    } catch { return json({ error: 'GitHub ne répond pas.' }, 502); }
    return pathname === '/' ? json({ name: 'Voie Libre', version: `${origin}/v1/version` }) : json({ error: 'Adresse inconnue.' }, 404);
  },
};
