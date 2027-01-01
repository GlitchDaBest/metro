import test from 'node:test';
import assert from 'node:assert/strict';
import api from '../cloudflare/worker.js';

const V = { version: '1.9.1', code: 11, notes: 'Mieux', date: '2027-01-01T00:00:00Z', size: 3, sha256: 'a'.repeat(64), secret: 'x' };
/** Interroge l'API avec un faux GitHub ; `seen` garde les adresses demandées. */
async function ask(path, upstream, init) {
  const real = globalThis.fetch; const seen = []; globalThis.fetch = async (u) => { seen.push(u); return upstream(u); };
  try { const r = await api.fetch(new Request(`https://api.test${path}`, init)); return { r, seen }; } finally { globalThis.fetch = real; }
}
test('API : dernière version, sans rien relayer d’inattendu', async () => {
  const { r, seen } = await ask('/v1/version', () => Response.json(V)); const { secret, ...clean } = V;
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ...clean, url: 'https://api.test/v1/apk/1.9.1.apk' });
  assert.deepEqual(seen, ['https://github.com/GlitchDaBest/metro/releases/latest/download/version.json']);
});
test('API : pannes et réponses illisibles', async () => {
  assert.equal((await ask('/v1/version', () => new Response('', { status: 404 }))).r.status, 404);
  for (const bad of [() => new Response('', { status: 500 }), () => new Response('<html>'), () => Response.json({ ...V, sha256: 'non' }), () => Response.json({ ...V, version: '../x' }), () => { throw new Error('réseau'); }]) assert.equal((await ask('/v1/version', bad)).r.status, 502);
});
test('API : APK transmis, et seulement les nôtres', async () => {
  const { r, seen } = await ask('/v1/apk/1.9.1.apk', () => new Response('apk', { headers: { 'content-length': '3' } }));
  assert.equal(await r.text(), 'apk'); assert.equal(r.headers.get('content-type'), 'application/vnd.android.package-archive'); assert.equal(r.headers.get('content-length'), '3');
  assert.deepEqual(seen, ['https://github.com/GlitchDaBest/metro/releases/download/v1.9.1/voie-libre.apk']);
  for (const p of ['/v1/apk/..%2f..%2fx.apk', '/v1/apk/1.9.1', '/v1/apk/...apk', '/v1/autre', '/v1/apk/https://ailleurs.test/a.apk']) { const x = await ask(p, () => new Response('non')); assert.equal(x.r.status, 404, p); assert.equal(x.seen.length, 0, p); }
  const post = await ask('/v1/version', () => Response.json(V), { method: 'POST' }); assert.equal(post.r.status, 405); assert.equal(post.seen.length, 0);
});
