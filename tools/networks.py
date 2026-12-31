#!/usr/bin/env python3
"""Construit www/networks.json : tous les réseaux français de Transitous, leurs lignes et, par ligne, des arrêts où la retrouver.
Lit à distance les seules parties utiles des fichiers GTFS. Usage : python3 tools/networks.py [dossier de cache]"""
import csv, io, json, os, re, sys, time, unicodedata, urllib.parse, urllib.request, zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CACHE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'build', 'networks')
BASE = 'https://api.transitous.org/gtfs/'
UA = {'User-Agent': 'VoieLibre-Android/1.3'}
SKIP = {'reseau-urbain-et-interurbain-dile-de-france-mobilites'}  # déjà dans lines.json
EXTRA = [('eu_flixbus', 'FlixBus et FlixTrain'), ('eu_blablacar-bus', 'BlaBlaCar Bus'), ('eu_eurostar', 'Eurostar')]
TER = {'Bretagne': 'BreizhGo TER', 'Normandie': 'Nomad Train', 'Grand Est': 'TER Fluo Grand Est', 'Bourgogne-Franche-Comté': 'TER Mobigo', 'Auvergne-Rhône-Alpes': 'TER Auvergne-Rhône-Alpes', 'Nouvelle-Aquitaine': 'TER Nouvelle-Aquitaine', 'Occitanie': 'TER liO', "Provence-Alpes-Côte d'Azur": 'TER ZOU !', 'Hauts-de-France': 'TER Hauts-de-France', 'Pays de la Loire': 'TER Aléop', 'Centre-Val de Loire': 'TER Rémi'}
NAMES = {'BreizhGo Car 35 (expérimentation)': 'BreizhGo Car', 'De la Métropole Aix-Marseille-Provence': 'La Métropole Mobilité (RTM, Aix-Marseille)', 'Corse': 'Cars de Corse', 'SNCF Voyageurs': 'SNCF'}
REGIONS = {'Région Sud — Provence-Alpes-Côte d’Azur': "Provence-Alpes-Côte d'Azur"}


def get(url, headers=None, tries=4):
    for i in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={**UA, **(headers or {})}), timeout=60)
        except Exception as e:
            if getattr(e, 'code', 0) in (404, 416) or i == tries - 1: raise
            time.sleep(3 * (i + 1))


class Remote(io.RawIOBase):
    """Fichier distant lu par morceaux de 1 Mo."""
    CHUNK = 1 << 20
    def __init__(self, url):
        self.url, self.pos, self.parts = url, 0, {}
        with get(url, {'Range': 'bytes=0-0'}) as r: self.size = int(r.headers['Content-Range'].split('/')[1])
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos
    def seek(self, o, w=0): self.pos = o + (0, self.pos, self.size)[w]; return self.pos
    def readinto(self, b):
        if self.pos >= self.size: return 0
        k = self.pos // self.CHUNK
        if k not in self.parts:
            if len(self.parts) > 3: self.parts.pop(next(iter(self.parts)))
            with get(self.url, {'Range': f'bytes={k * self.CHUNK}-{min(self.size, (k + 1) * self.CHUNK) - 1}'}) as r: self.parts[k] = r.read()
        d = self.parts[k][self.pos % self.CHUNK:][:len(b)]
        b[:len(d)] = d; self.pos += len(d); return len(d)


def rows(z, name):
    if name not in z.namelist(): return
    with z.open(name) as f: yield from csv.DictReader(io.TextIOWrapper(f, 'utf-8-sig', errors='replace', newline=''))


def mode(t):
    t = int(t or 3)
    if t in (0, 5) or 900 <= t < 1000: return 'tram'
    if t == 1 or 400 <= t < 700: return 'metro'
    if t == 2 or 100 <= t < 200: return 'train'
    if t == 4 or 1000 <= t < 1100 or t == 1200: return 'boat'
    if t in (6, 7) or 1300 <= t < 1500: return 'cable'
    return 'car' if 200 <= t < 300 else 'bus'


def read(file):
    cached = os.path.join(CACHE, file + '.json')
    if os.path.exists(cached): return json.load(open(cached))
    z = zipfile.ZipFile(io.BufferedReader(Remote(f'{BASE}{urllib.parse.quote(file)}.gtfs.zip'), 1 << 16))
    today = date.today().strftime('%Y%m%d')
    ends = [r['end_date'] for r in rows(z, 'calendar.txt')] + [r['date'] for r in rows(z, 'calendar_dates.txt') if r.get('exception_type') == '1']
    if not ends or max(ends) < today: out = {'expired': max(ends, default='')}
    else:
        agencies = {r.get('agency_id', ''): r['agency_name'] for r in rows(z, 'agency.txt')}
        only = next(iter(agencies.values()), '') if len(agencies) == 1 else ''
        routes = {r['route_id']: r for r in rows(z, 'routes.txt')}
        sample = {}  # une poignée de courses par ligne suffit
        per = Counter()
        for r in rows(z, 'trips.txt'):
            k = r['route_id']
            if per[k] < 12: per[k] += 1; sample[r['trip_id']] = k
        seen = defaultdict(Counter); used = Counter()
        for r in rows(z, 'stop_times.txt'):
            k = sample.get(r['trip_id'])
            if k and r.get('stop_id'): seen[k][r['stop_id']] += 1; used[r['stop_id']] += 1
        stops = {}
        for r in rows(z, 'stops.txt'):
            try: stops[r['stop_id']] = (r.get('parent_station') or r['stop_id'], float(r['stop_lat']), float(r['stop_lon']))
            except (ValueError, TypeError): pass
        lines = []
        for k, r in routes.items():
            ids = [s for s, _ in seen[k].most_common() if s in stops]
            if not ids: continue
            pick = list(dict.fromkeys(stops[s][0] for s in (ids[0], ids[len(ids) // 2])))
            if 'sncf' in file: pick = list(dict.fromkeys(f'@{stops[s][1]:.4f},{stops[s][2]:.4f}' for s in (ids[0], ids[len(ids) // 2], ids[-1])))  # Transitous nomme autrement ces gares
            lat, lon = stops[ids[len(ids) // 2]][1:]
            lines.append([k, (r.get('route_short_name') or '').strip(), (r.get('route_long_name') or '').strip(), mode(r.get('route_type')), (r.get('route_color') or '').lower(), (r.get('route_text_color') or '').lower(), agencies.get(r.get('agency_id', ''), only) or only, pick, round(lat, 3), round(lon, 3)])
        out = {'lines': lines}
    json.dump(out, open(cached, 'w'), ensure_ascii=False)
    return out


def tidy(t):
    m = re.search(r"(interurbain|scolaire)( et scolaire)?(?: -| de la| de l'| des?| du)* ?([^-]*\(\d\w\))$", t)
    if m: return ('Cars ' if m[1] == 'interurbain' else 'Scolaire ') + m[3].strip()
    t = re.sub(r"^(Réseaux? (de transports? )?(en commun )?|Agrégat des )((européen|urbains?|interurbains?|scolaires?|bus|trains?|saisonniers?|maritimes?|régionaux|et|TAD zonal|,)\s+)*", '', t).strip(' -')
    return NAMES.get(t[:1].upper() + t[1:], t[:1].upper() + t[1:])


def region(lat, lon, memo):
    k = f'{lat:.2f},{lon:.2f}'
    if k not in memo:
        try:
            f = json.load(get(f'https://data.geopf.fr/geocodage/reverse?lat={lat}&lon={lon}&limit=1&index=address'))['features']
            memo[k] = [f[0]['properties']['context'].split(', ')[-1], f[0]['properties']['city']] if f else ['', '']
        except Exception: return ['', '']
    return memo[k]


def pack(data, sources, datasets):
    title = {d['id']: d['title'] for d in datasets}; area = {d['title']: d['covered_area'] for d in datasets}
    of = {('fr_' + s['name']): title.get(s.get('x-data-gov-fr-dataset-id'), '') for s in sources if s.get('spec') not in ('gtfs-rt', 'gbfs')}
    named = {**dict(EXTRA), 'fr_horaires-sncf': 'SNCF : TGV, Intercités et lignes nationales', 'fr_lyon-tcl': 'TCL Lyon'}
    own, grouped = defaultdict(list), defaultdict(list); where = {}
    memo_file = os.path.join(CACHE, 'regions.json')
    memo = json.load(open(memo_file)) if os.path.exists(memo_file) else {}
    with ThreadPoolExecutor(6) as p: list(p.map(lambda l: region(l[8], l[9], memo), data.get('fr_horaires-sncf', {}).get('lines', [])))
    for f, d in data.items():
        t = of.get(f, '')
        many = 'grégat' in t or 'agregat' in f or 'multimodale' in f or len({l[6] for l in d.get('lines', [])}) > 12
        for l in d.get('lines', []):
            code = l[1] if l[1] and l[1] != 'INCONNU' else ''
            if (f == 'fr_horaires-sncf' and not code) or 'vols-' in f or 'finistair' in f: continue
            if 'breizhgo-ter' in f or ('SNCF' in l[6] and f != 'fr_horaires-sncf'): continue  # repris du fichier SNCF, avec ses numéros de ligne
            row = [f, l[0], code or ('TER' if l[3] == 'train' else l[2][:12].strip()) or '?', l[2], *l[3:6], l[7], l[8], l[9], l[6]]
            ter = f == 'fr_horaires-sncf' and not re.fullmatch(r'\d{2,3}[A-Z]?', code) and TER.get(region(l[8], l[9], memo)[0])
            if ter: own[ter].append(row); where[ter] = next(k for k, v in TER.items() if v == ter)
            elif f in named: own[named[f]].append(row)
            elif many: grouped[l[6] or tidy(t) or f[3:]].append(row)
            else: own[tidy(t) or l[6] or f[3:]].append(row)
    near = defaultdict(list)  # une ligne d'un agrégat déjà présente dans le fichier propre du réseau est un doublon
    for rows_ in own.values():
        for r in rows_: near[(r[2].lower(), r[4])].append((r[8], r[9]))
    nets = {}; same = {}; words = defaultdict(set)
    def add(n, rows_):
        n = same.setdefault(n.lower(), n); nets[n] = nets.get(n, []) + rows_
        for r in rows_:
            words[n].add(r[10])
            for a in area.get(of.get(r[0], ''), []) if n in names else []: words[n].add(a['nom']); where.setdefault(n, a['nom'] if a['type'] == 'region' else '')
    names = set(own)
    for n, rows_ in own.items(): add(n, rows_)
    for n, rows_ in grouped.items():
        keep = [r for r in rows_ if not any(abs(a - r[8]) < .08 and abs(b - r[9]) < .12 for a, b in near[(r[2].lower(), r[4])])]
        if keep: add(n, keep)
    feeds, index, out = [], {}, []
    order = lambda r: [int(x) if x.isdigit() else x for x in re.split(r'(\d+)', r[2].lower())]
    def one(item):
        (n, _), rows_ = item
        some = rows_[::max(1, len(rows_) // 300)]  # centre : là où les lignes sont les plus denses
        rank = sorted(some, key=lambda r: -sum(abs(r[8] - x[8]) < .02 and abs(r[9] - x[9]) < .03 for x in some)); c = rank[0]
        lats = sorted(r[8] for r in rows_); lons = sorted(r[9] for r in rows_); i, j = len(lats) // 20, -1 - len(lats) // 20
        if lats[j] - lats[i] > 4: return n, rows_, c[8], c[9], ['National', '']
        found = ['', '']
        for r in rank[:1] + rank[1::max(1, len(rank) // 4)]:
            found = list(region(r[8], r[9], memo))
            if found[0]: break
        if 'Monaco' in n: found = ['Monaco', '']
        if where.get(n): found = [REGIONS.get(where[n], where[n]), '']
        elif lats[j] - lats[i] > .6 or lons[j] - lons[i] > .9: found = [found[0], '']
        return n, rows_, c[8], c[9], found
    # Des réseaux homonymes (« Le Bus », « TUM »...) existent dans plusieurs villes : on les sépare
    apart = {}
    for n, rows_ in nets.items():
        groups = []
        for r in rows_:
            g = next((g for g in groups if n in named.values() or where.get(n) or 'Ferries' in n or n == 'Eurostar' or abs(g[0][8] - r[8]) + abs(g[0][9] - r[9]) < 3.4), None)
            if g is None: groups.append([r])
            else: g.append(r)
        for i, g in enumerate(groups): apart[(n, i)] = g
    nets = apart
    with ThreadPoolExecutor(5) as p: items = list(p.map(one, nets.items()))
    json.dump(memo, open(memo_file, 'w'), ensure_ascii=False)
    for n, rows_, lat, lon, (reg, city) in items:
        seen, lines = set(), []
        for r in sorted(rows_, key=lambda r: str(order(r))):
            k = (r[2].lower(), r[3].lower(), r[4])
            if k in seen: continue
            seen.add(k)
            if r[0] not in index: index[r[0]] = len(feeds); feeds.append(r[0].replace('_', '-', 1))
            lines.append([index[r[0]], r[1], r[2], r[3][:70], r[4], r[5] if re.fullmatch('[0-9a-f]{6}', r[5]) else '', r[6] if re.fullmatch('[0-9a-f]{6}', r[6]) else '', r[7]])
        out.append([n, reg, city, lat, lon, lines, ' '.join(sorted(w for w in words[n] if w and w.lower() != n.lower()))[:300]])
    out.sort(key=lambda n: n[0].lower())
    # Lignes écartées ci-dessus (doublons, sans numéro) : l'application ne doit pas les prendre pour des nouveautés
    kept = {(l[0], l[1]) for n in out for l in n[5]}; dropped = {}
    for f, d in data.items():
        left = [l[0] for l in d.get('lines', []) if (index.get(f), l[0]) not in kept]
        if left: dropped[f.replace('_', '-', 1)] = left
    return {'built': int(time.time()), 'feeds': feeds, 'nets': out, 'dropped': dropped}


if __name__ == '__main__':
    os.makedirs(CACHE, exist_ok=True)
    feeds = json.load(get('https://raw.githubusercontent.com/public-transport/transitous/main/feeds/fr.json'))['sources']
    files = ['fr_' + n for n in dict.fromkeys(s['name'] for s in feeds if s.get('spec') not in ('gtfs-rt', 'gbfs') and not s.get('skip')) if n not in SKIP] + [f for f, _ in EXTRA]
    listing = get(BASE).read().decode('latin1')
    known = {unicodedata.normalize('NFC', urllib.parse.unquote(h)) for h in re.findall(r'href="([^"]+)\.gtfs\.zip"', listing)}
    files = [f for f in files if unicodedata.normalize('NFC', f) in known]
    def one(f):
        try: return f, read(f)
        except Exception as e: return f, {'error': f'{type(e).__name__} {e}'[:90]}
    with ThreadPoolExecutor(6) as p: data = dict(p.map(one, files))
    for f, d in data.items():
        if not d.get('lines'): print('ignoré :', f, d.get('error') or (f"horaires terminés le {d['expired']}" if 'expired' in d else 'aucune ligne'))
    datasets = json.load(get('https://transport.data.gouv.fr/api/datasets'))
    out = pack(data, feeds, datasets)
    if len(out['nets']) < 200: sys.exit('Résultat incomplet, fichier non modifié')
    json.dump(out, open(os.path.join(ROOT, 'www', 'networks.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print(len(files), 'fichiers,', len(out['nets']), 'réseaux,', sum(len(n[5]) for n in out['nets']), 'lignes')
