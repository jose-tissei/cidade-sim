"""Lotes da prefeitura (ArcGIS público do SIGMARINGÁ): baixa SÓ o polígono e assa public/data/lotes no formato PRD1.
Nenhum atributo é pedido além do OBJECTID (usado para paginar) e nem ele é publicado.
ATENÇÃO: o serviço não informa licença. Para retirar os lotes do site, apague public/data/lotes (o app funciona sem eles).
O download é reaproveitado se data/raw/predios/lotes.json já existir."""
import collections, glob, gzip, json, os, struct, time, urllib.request
import numpy as np
from shapely import Polygon, make_valid, normalize, orient_polygons, simplify
from base import local
from comum import RAW
U = 'https://geoproc.maringa.pr.gov.br/arcgis/rest/services/SIGMARINGA/LOTE/MapServer/0/query'
OUT = 'public/data/lotes'; CELL = 1000; ARQ = f'{RAW}/lotes.json'
def get(q):
    for t in range(5):
        try: return json.load(urllib.request.urlopen(f'{U}?{q}&f=json', timeout=90))
        except Exception as e: print('retry', e, flush=True); time.sleep(5 * (t + 1))
    raise SystemExit('serviço indisponível')
def baixa():
    ids = sorted(get('where=1%3D1&returnIdsOnly=true')['objectIds']); out = []
    for i in range(0, len(ids), 1000):
        a, b = ids[i], ids[min(i + 999, len(ids) - 1)]
        r = get(f'where=OBJECTID%3E%3D{a}+AND+OBJECTID%3C%3D{b}&outFields=OBJECTID&outSR=4326&geometryPrecision=6')
        out += [f['geometry']['rings'][0] for f in r['features'] if f.get('geometry', {}).get('rings')]
        time.sleep(0.3)
    json.dump(out, open(ARQ, 'w'))
if not os.path.exists(ARQ): baixa()
L = json.load(open(ARQ)); cel = collections.defaultdict(list); fora = 0
for r in L:
    if len(r) < 4: fora += 1; continue
    g = make_valid(Polygon(local(np.array(r))))
    if g.geom_type != 'Polygon': g = max(getattr(g, 'geoms', [g]), key=lambda p: p.area)
    g = simplify(g, .15) if g.geom_type == 'Polygon' else g
    if g.geom_type != 'Polygon' or g.area < 20: fora += 1; continue
    q = np.asarray(orient_polygons(normalize(g)).exterior.coords)[:-1]; x, y = g.centroid.x, g.centroid.y; i, j = int(x // CELL), int(y // CELL)
    q = np.round((q - [(i + .5) * CELL, (j + .5) * CELL]) * 10)
    if not 3 <= len(q) <= 255 or np.abs(q).max() > 32767: fora += 1; continue
    cel[f'{i}_{j}'].append(q.astype('<i2'))
os.makedirs(OUT, exist_ok=True); [os.remove(f) for f in glob.glob(f'{OUT}/*')]
idx = dict(cell=CELL, total=0, cells={}, names={}); tam = 0
for k, qs in sorted(cel.items()):
    qs.sort(key=lambda q: q.tolist()); n = len(qs)
    b = struct.pack('<III', 0x31445250, n, sum(map(len, qs))) + bytes(map(len, qs)) + bytes(3 * n)
    z = gzip.compress(b + b'\0' * (len(b) % 2) + np.concatenate(qs).tobytes(), 9, mtime=0)
    open(f'{OUT}/{k}.bin', 'wb').write(z); tam += len(z); idx['cells'][k] = n; idx['total'] += n
json.dump(idx, open(f'{OUT}/index.json', 'w'), separators=(',', ':'))
print(len(L), 'baixados;', idx['total'], 'assados;', fora, 'fora;', len(cel), 'células;', round(tam / 1e6, 2), 'MB')
