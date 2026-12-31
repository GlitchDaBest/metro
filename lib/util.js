export function distance(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180;
  const x = (bLon - aLon) * r * Math.cos(((aLat + bLat) / 2) * r);
  const y = (bLat - aLat) * r;
  return Math.sqrt(x * x + y * y) * 6371000;
}

const parisFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function parisParts(ms) {
  return Object.fromEntries(parisFmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
}
/** "20260114T183000" (heure de Paris) -> millisecondes UTC */
export function fromParis(s) {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/.exec(s || '');
  if (!m) return null;
  const wall = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  const offset = (at) => {
    const p = parisParts(at);
    return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
  };
  return wall - offset(wall - offset(wall));
}
export function toParis(ms) {
  const p = parisParts(ms);
  return `${p.year}${p.month}${p.day}T${p.hour}${p.minute}${p.second}`;
}

export function htmlToText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>|<\/(p|li|div|h\d)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (m, n) => (+n < 0x110000 ? String.fromCodePoint(+n) : m))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&eacute;/g, 'é').replace(/&egrave;/g, 'è').replace(/&agrave;/g, 'à').replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

/** Cache mémoire : dédoublonne les appels simultanés et ressert la dernière valeur si l'amont tombe. */
export class Cache {
  constructor(max = 800) { this.map = new Map(); this.max = max; }
  async get(key, ttlMs, load, staleMs = 5 * 60e3) {
    const now = Date.now();
    const hit = this.map.get(key);
    if (hit?.pending) return hit.pending;
    if (hit && now - hit.at < ttlMs) return hit.value;
    const pending = load().then(
      (value) => { this.map.delete(key); this.map.set(key, { value, at: Date.now() }); this.trim(); return value; },
      (err) => {
        if (hit && Date.now() - hit.at < ttlMs + staleMs) { this.map.set(key, hit); return hit.value; }
        this.map.delete(key);
        throw err;
      },
    );
    this.map.set(key, { ...hit, pending });
    return pending;
  }
  trim() {
    for (const [k, v] of this.map) {
      if (this.map.size <= this.max) break;
      if (!v.pending) this.map.delete(k);
    }
  }
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
