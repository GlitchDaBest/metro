#!/usr/bin/env python3
"""Ajoute à www/networks.json le logo de chaque réseau, pris au catalogue national transport.data.gouv.fr, et l'enregistre dans www/logos.
À lancer après tools/networks.py (demande Pillow). Usage : python3 tools/logos.py [dossier de cache]
Le catalogue donne le logo du réseau ou, à défaut, celui de la collectivité qui l'organise. Les agrégateurs, éditeurs de logiciels et portails open data sont écartés."""
import colorsys, hashlib, html, io, json, math, os, re, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageChops, PngImagePlugin

PngImagePlugin.MAX_TEXT_CHUNK = 1 << 24  # profils de couleur volumineux

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'); OUT = os.path.join(ROOT, 'www', 'logos'); DIR = os.path.join(ROOT, 'www', 'networks.json')
CACHE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'build', 'logos')
SITE = 'https://transport.data.gouv.fr'; W, H, PAD = 168, 120, 9  # vignettes de 56 x 40, nettes sur un écran 3x
# Organisme dont l'image n'est pas le logo du réseau -> mot du nom de réseau pour lequel elle convient quand même (None : aucun)
BY_PUBLISHER = {'Oùra': None, 'Zenbus': None, 'JVMALIN': None, 'Nouvelle-Aquitaine Mobilités': None, 'Syndicat mixte Atoumod': None, 'Transdev': None, 'Pysae': None,
                "Oise Mobilité - Syndicat mixte des transports collectifs de l'Oise": None, 'Fluo Grand Est': 'Fluo', 'Région Bretagne': 'BreizhGo', 'Région des Pays de la Loire': 'Aléop', 'Région Occitanie': 'liO'}
WRONG = {'Irigo', 'Tam', 'TUC', 'Move', 'Pybus', 'Le TACO', 'Nosbus', "REZO'BUS", 'Herault Transport', 'Trains régionaux ZOU ! - exploités par Transdev'}  # portail open data, capture d'écran, exploitant
DIRECT = {'TCL Lyon': 'horaires-theoriques-du-reseau-transports-en-commun-lyonnais', 'BlaBlaCar Bus': 'blablacar-bus-horaires-theoriques-et-temps-reel-du-reseau-europeen', 'FlixBus et FlixTrain': 'flixbus-horaires-theoriques-du-reseau-europeen-1', 'TWISTO': 'caen-la-mer-reseau-twisto-gtfs-siri-3'}
# Absents du catalogue, trouvés sur Wikidata (propriété P154) : (réseau, ville) -> fichier de Wikimedia Commons
COMMONS = {('Rémi', ''): 'Logo Réseau Mobilité Interurbaine.png', ('Oléane', "Les Sables-d'Olonne"): "Logotype d'Oléane Mobilités.svg", ('Linead', 'Dreux'): 'Logo du réseau Linéad.png', ('TUC', 'Cambrai'): 'LogoTUCCambresis.jpg',
           ('STAR', 'Roanne'): 'Logo-star-roanne-2021.png', ('ROANNE - Star', 'Roanne'): 'Logo-star-roanne-2021.png', ('Transmanche Ferries', 'Dieppe'): 'Transmanche ferries logo.svg'}
IDF = 'reseau-urbain-et-interurbain-dile-de-france-mobilites'


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'VoieLibre/1.9 (open source transit app)'}), timeout=40).read(10_000_000)


def kept(name, make):
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        data = make()
        with open(path, 'wb') as f: f.write(data)
    with open(path, 'rb') as f: return f.read()


def catalogue():
    out = {}
    for page in range(1, 80):
        try: text = get(f'{SITE}/datasets?type=public-transit&page={page}').decode()
        except urllib.error.HTTPError as e:
            if e.code == 404: break
            raise
        for src, slug in re.findall(r'<img alt="[^"]*" src="(https://[^"]*)"[^>]*>.*?href="/datasets/([^"/?]+)"', text, re.S): out[slug] = html.unescape(src)
    if len(out) < 300: raise SystemExit(f'Catalogue incomplet : {len(out)} logos')
    return json.dumps(out).encode()


def image(url):
    name = hashlib.sha256(url.encode()).hexdigest()[:12]
    for u in dict.fromkeys([url.replace('-100.', '.') if 'udata' in url else url, url]):  # l'original, puis la vignette
        try: return name, kept(name, lambda: get(u))
        except OSError: continue
    return name, None


def thumb(data):
    """Rogne les marges, centre le logo sur une étiquette blanche (ou bleu nuit s'il est lui-même blanc)."""
    im = Image.open(io.BytesIO(data)); im.load(); im = im.convert('RGBA')
    if max(im.size) > 1200: im.thumbnail((1200, 1200))
    box = im.getchannel('A').point(lambda a: 255 if a > 16 else 0).getbbox()
    if not box: return None
    im = im.crop(box); corner = im.getpixel((0, 0))
    if corner[3] > 250 and min(corner[:3]) > 244:
        diff = ImageChops.difference(im.convert('RGB'), Image.new('RGB', im.size, corner[:3])).convert('L').point(lambda v: 255 if v > 14 else 0).getbbox()
        if diff: im = im.crop(diff)
    small = im.resize((32, 32)); px = small.tobytes(); seen = [q for q in zip(px[::4], px[1::4], px[2::4], px[3::4]) if q[3] > 128]
    pale = bool(seen) and len(seen) < 1000 and sum(min(p[:3]) > 225 for p in seen) > 0.85 * len(seen)
    scale = min((W - 2 * PAD) / im.width, (H - 2 * PAD) / im.height); im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
    tile = Image.new('RGB', (W, H), '#1b2547' if pale else '#ffffff'); tile.paste(im, ((W - im.width) // 2, (H - im.height) // 2), im)
    o = io.BytesIO(); tile.save(o, 'WEBP', quality=82, method=6); return o.getvalue()


def tint(data, ext):
    """Couleur dominante du logo : elle habille les lignes dont le réseau ne publie pas la couleur."""
    if ext == 'svg': px = [tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) for h in re.findall(r'#([0-9a-fA-F]{6})\b', data.decode('utf-8', 'ignore'))]; total = 0
    else: im = Image.open(io.BytesIO(data)).convert('RGB').resize((84, 60)); b = im.tobytes(); px = list(zip(b[::3], b[1::3], b[2::3])); total = len(px)
    bins = {}
    for p in px:
        h, l, s = colorsys.rgb_to_hls(*(v / 255 for v in p))
        if s > 0.3 and 0.12 < l < 0.82: bins.setdefault(int(h * 18 + 0.5) % 18, []).append(p)
    if not bins: return ''
    best = max(bins.values(), key=len)
    if len(best) < total * 0.015: return ''
    return '%02x%02x%02x' % tuple(sorted(c)[len(c) // 2] for c in zip(*best))


def core(name):
    """« RIOM - RLV Mobilités », « VITALIS (Grand Poitiers) » -> le nom du réseau seul."""
    s = re.sub(r'\(.*?\)', '', name.split(' - ')[-1]); s = unicodedata.normalize('NFD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]', '', re.sub(r'^(tad reseau|periurbain|transport scolaire) ', '', s.strip()))


if __name__ == '__main__':
    os.makedirs(CACHE, exist_ok=True); os.makedirs(OUT, exist_ok=True)
    logos = json.loads(kept('catalogue.json', catalogue)); datasets = json.loads(kept('datasets.json', lambda: get(f'{SITE}/api/datasets')))
    sources = json.loads(kept('fr.json', lambda: get('https://raw.githubusercontent.com/public-transport/transitous/main/feeds/fr.json')))['sources']
    by_id = {d['id']: d for d in datasets}; feed = {}
    for s in sources:
        d = by_id.get(s.get('x-data-gov-fr-dataset-id'))
        if d and d['slug'] in logos: feed.setdefault('fr-' + s['name'], d)
    region = next(logos[d['slug']] for d in datasets if d['publisher']['name'] == 'Région Auvergne-Rhône-Alpes' and 'udata' in logos.get(d['slug'], ''))
    with open(DIR, encoding='utf-8') as f: book = json.load(f)
    want = []
    for n in book['nets']:
        d = feed.get(book['feeds'][Counter(l[0] for l in n[5]).most_common(1)[0][0]]); url = None
        if (n[0], n[2]) in COMMONS: url = 'https://commons.wikimedia.org/wiki/Special:FilePath/' + urllib.parse.quote(COMMONS[n[0], n[2]]) + '?width=250'  # taille de miniature admise par Wikimedia
        elif n[0] in DIRECT: url = logos.get(DIRECT[n[0]])
        elif n[0].startswith('REGION - cars Région'): url = region
        elif d and n[0] not in WRONG:
            url = logos[d['slug']]; rule = BY_PUBLISHER.get(d['publisher']['name'], '')
            if 'udata' in url and (rule is None or rule not in n[0]): url = None
        want.append(url)
    # Le même réseau publié deux fois : l'autre fiche a parfois le logo
    for i, n in enumerate(book['nets']):
        if want[i] or n[0] in WRONG or len(core(n[0])) < 3: continue
        want[i] = next((u for u, m in zip(want, book['nets']) if u and core(m[0]) == core(n[0]) and math.hypot(m[3] - n[3], (m[4] - n[4]) * 0.68) < 0.4), None)
    idf = logos[IDF]; urls = sorted({u for u in want if u} | {idf})
    with ThreadPoolExecutor(5) as p: raw = dict(zip(urls, p.map(image, urls)))
    for f in os.listdir(OUT): os.remove(os.path.join(OUT, f))
    files, colors, failed = {}, {}, []
    for u, (name, data) in raw.items():
        try:
            if data and data.lstrip()[:5] in (b'<?xml', b'<svg ') and len(data) < 60_000: ext, body = 'svg', data
            else: ext, body = 'webp', thumb(data) if data else None
        except (OSError, SyntaxError, ValueError) as e: body = None
        if not body: failed.append(u); continue
        files[u] = f'{name}.{ext}'; colors[u] = tint(body, ext)
        with open(os.path.join(OUT, files[u]), 'wb') as f: f.write(body)
    if idf in files: ext = files[idf].split('.')[1]; os.replace(os.path.join(OUT, files[idf]), os.path.join(OUT, 'idf.' + ext))
    for n, u in zip(book['nets'], want): n[7:] = [files[u], colors[u]] if u in files and u != idf else []
    book['built'] = int(time.time())
    with open(DIR, 'w', encoding='utf-8') as f: json.dump(book, f, ensure_ascii=False, separators=(',', ':'))
    print(sum(len(n) > 7 for n in book['nets']), 'réseaux avec logo sur', len(book['nets']), '|', len(files), 'images,', sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1000, 'Ko | illisibles :', failed)
