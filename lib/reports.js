import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { distance, HttpError } from './util.js';

const MIN = 60e3;
/**
 * Types de signalement et durée de vie. Pas de texte libre (aucune modération à faire), et pas de
 * type « contrôleurs » : diffuser leur présence est un délit (code des transports, art. L2242-10).
 */
export const REPORT_TYPES = {
  crowd: { label: 'Bondé', ttl: 20 * MIN },
  delay: { label: 'Retard', ttl: 25 * MIN },
  stopped: { label: 'À l’arrêt', ttl: 20 * MIN },
  skipped: { label: 'Arrêt non desservi', ttl: 60 * MIN },
  incident: { label: 'Incident', ttl: 40 * MIN },
  access: { label: 'Ascenseur ou escalator en panne', ttl: 6 * 60 * MIN },
  heat: { label: 'Trop chaud', ttl: 30 * MIN },
  clear: { label: 'Tout roule', ttl: 15 * MIN },
};
const MAX_AGE = 12 * 60 * MIN;

export class Reports {
  constructor(dir, onChange = () => {}) {
    this.file = dir && join(dir, 'reports.json');
    this.onChange = onChange;
    this.list = new Map();
    if (this.file) {
      mkdirSync(dir, { recursive: true });
      try { for (const r of JSON.parse(readFileSync(this.file, 'utf8'))) this.list.set(r.id, r); }
      catch (e) { if (e.code !== 'ENOENT') console.warn('Signalements illisibles, on repart de zéro :', e.message); }
    }
  }
  active(now = Date.now()) {
    for (const [id, r] of this.list) if (r.expires <= now) this.list.delete(id);
    return [...this.list.values()].sort((a, b) => b.at - a.at).map(publicView);
  }
  add({ device, type, line, stop, lat, lon }, now = Date.now()) {
    const kind = Object.hasOwn(REPORT_TYPES, type) && REPORT_TYPES[type];
    if (!kind) throw new HttpError(400, 'Type de signalement inconnu.');
    if (!line && !stop) throw new HttpError(400, 'Indiquez une ligne ou un arrêt.');
    this.active(now);
    const mine = [...this.list.values()].filter((r) => r.device === device && now - r.at < 10 * MIN);
    if (mine.length >= 6) throw new HttpError(429, 'Trop de signalements. Réessayez dans quelques minutes.');
    // Même problème déjà signalé au même endroit : ça compte comme une confirmation.
    const same = [...this.list.values()].find((r) => r.type === type && r.line?.id === line?.id
      && (r.stop && stop ? r.stop.id === stop.id : r.lat != null && lat != null && distance(r.lat, r.lon, lat, lon) < 400));
    if (same) return same.device === device ? publicView(same) : this.vote(same.id, device, true, now);
    const r = { id: randomUUID(), device, type, line, stop, lat, lon, at: now, expires: now + kind.ttl, votes: {} };
    this.list.set(r.id, r);
    this.changed(now);
    return publicView(r);
  }
  vote(id, device, yes, now = Date.now()) {
    const r = this.list.get(id);
    if (!r || r.expires <= now) throw new HttpError(404, 'Ce signalement a expiré.');
    if (r.device === device) {
      if (yes) return publicView(r);
      this.list.delete(id); // l'auteur retire son signalement
      this.changed(now);
      return null;
    }
    const before = r.votes[device];
    r.votes[device] = yes ? 1 : -1;
    const { up, down } = count(r);
    if (yes && before !== 1) r.expires = Math.min(r.at + MAX_AGE, Math.max(r.expires, now + REPORT_TYPES[r.type].ttl));
    if (down >= 2 && down > up) { this.list.delete(id); this.changed(now); return null; }
    this.changed(now);
    return publicView(r);
  }
  changed(now) {
    this.onChange(this.active(now));
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.save(); }, 500);
    this.timer.unref?.();
  }
  save() {
    if (!this.file) return;
    try {
      writeFileSync(`${this.file}.tmp`, JSON.stringify([...this.list.values()]));
      renameSync(`${this.file}.tmp`, this.file);
    } catch (e) { console.error('Sauvegarde des signalements impossible :', e.message); }
  }
}
function count(r) {
  const v = Object.values(r.votes);
  return { up: v.filter((x) => x > 0).length, down: v.filter((x) => x < 0).length };
}
function publicView(r) {
  const { device, votes, ...rest } = r;
  return { ...rest, ...count(r) };
}

/** Voyageurs « à bord » qui partagent leur GPS. En mémoire seulement, effacé après 90 s. */
export class Riders {
  constructor(ttl = 90e3) { this.ttl = ttl; this.map = new Map(); }
  set(device, line, lat, lon, now = Date.now()) {
    if (this.map.size > 20000) this.purge(now);
    this.map.set(device, { line, lat, lon, at: now });
  }
  remove(device) { this.map.delete(device); }
  purge(now) { for (const [k, r] of this.map) if (now - r.at > this.ttl) this.map.delete(k); }
  /** Regroupe les voyageurs proches : on publie un véhicule, jamais une personne identifiable. */
  onLine(line, now = Date.now()) {
    this.purge(now);
    const groups = [];
    for (const r of this.map.values()) {
      if (r.line !== line) continue;
      const g = groups.find((x) => distance(x.lat, x.lon, r.lat, r.lon) < 250);
      if (g) { g.lat = (g.lat * g.count + r.lat) / (g.count + 1); g.lon = (g.lon * g.count + r.lon) / (g.count + 1); g.count++; g.at = Math.max(g.at, r.at); }
      else groups.push({ lat: r.lat, lon: r.lon, count: 1, at: r.at });
    }
    return groups.map((g) => ({ ...g, lat: +g.lat.toFixed(4), lon: +g.lon.toFixed(4) }));
  }
}
