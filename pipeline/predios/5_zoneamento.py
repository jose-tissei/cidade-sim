"""Zoneamento oficial da prefeitura (SIGMARINGÁ, "Zuos: Zonas de Uso e Ocupação do Solo"): baixa SÓ o polígono e a sigla e assa public/data/zonas.json.
ATENÇÃO: o serviço não informa licença. Para retirar o zoneamento do site, apague public/data/zonas.json (o app funciona sem ele).
O download é reaproveitado se data/raw/predios/zonas.json já existir."""
import collections, datetime, json, math, os, urllib.request
import numpy as np
from shapely import Polygon, box, make_valid, set_precision
from shapely.ops import unary_union
from comum import BBOX, RAW
# a mesma projeção de base.py, sem depender do duckdb
R = 6371008.8 * math.pi / 180; O = ((BBOX[0] + BBOX[2]) / 2, (BBOX[1] + BBOX[3]) / 2)
local = lambda c: np.column_stack(((c[:, 0] - O[0]) * R * math.cos(math.radians(O[1])), (c[:, 1] - O[1]) * R))
U = 'https://geoproc.maringa.pr.gov.br/arcgis/rest/services/SIGMARINGA/LEI_USO_OCUPACAO/MapServer/4/query'
ARQ = f'{RAW}/zonas.json'; OUT = 'public/data/zonas.json'
if not os.path.exists(ARQ):
    r = json.loads(urllib.request.urlopen(f'{U}?where=1%3D1&outFields=ZUOS&outSR=4326&geometryPrecision=6&f=json', timeout=120).read().decode('utf8', 'replace'))
    assert not r.get('exceededTransferLimit') and len(r['features']) > 500
    json.dump(dict(data=str(datetime.date.today()), z=[(f['attributes']['ZUOS'], f['geometry']['rings']) for f in r['features'] if f.get('geometry', {}).get('rings')]), open(ARQ, 'w'))
D = json.load(open(ARQ))
# grupos da legenda, na ordem de ZONES em src/geo/types.ts; None = rural, que é o próprio fundo do mapa
def grupo(z):
    if z == 'ZRU': return None
    if z in ('ZR1', 'ZR2', 'ZUE'): return 0
    if z.startswith('ZR'): return 1
    if z == 'ZEIS': return 2
    if z == 'ZCC' or z.startswith('ZE1A') or z.startswith('ZE1B') or z.startswith('ZE1C'): return 3
    if z == 'ZCS': return 4
    if z.startswith('ZI') or z in ('ZE10', 'ZE17', 'ZE18'): return 5
    if z.startswith('ZP') or z in ('ZE19', 'ZE20'): return 7
    return 6
area = box(*np.array(local(np.array([[BBOX[0], BBOX[1]], [BBOX[2], BBOX[3]]]))).ravel())
G = collections.defaultdict(list)
for z, rings in D['z']:
    k = grupo(z)
    if k is None: continue
    # ArcGIS: anel horário = contorno, anti-horário = buraco
    P = [Polygon(local(np.array(r))) for r in rings if len(r) > 3]; cw = [not p.exterior.is_ccw for p in P]
    g = unary_union([make_valid(p) for p, c in zip(P, cw) if c]) if any(cw) else unary_union([make_valid(p) for p in P])
    b = [make_valid(p) for p, c in zip(P, cw) if not c]
    if any(cw) and b: g = g.difference(unary_union(b))
    G[k].append(g.intersection(area))
# cada polígono: 1 contorno e `rings` - 1 buracos, em sequência em off/ring
cls, rings, off, ring = [], [], [0], []; feito = None
# onde duas zonas se sobrepõem vale a mais específica
for k in (7, 3, 4, 2, 6, 5, 1, 0):
    g = unary_union(G[k]).buffer(.5, join_style=2).buffer(-.5, join_style=2)
    if feito is not None: g = g.difference(feito)
    feito = g if feito is None else unary_union([feito, g]); g = set_precision(g.simplify(1.5), 1)
    n = 0
    for p in getattr(g, 'geoms', [g]):
        if p.geom_type != 'Polygon' or p.area < 300: continue
        A = [r for r in [p.exterior, *p.interiors] if Polygon(r).area >= 60]; cls.append(k); rings.append(len(A)); n += 1
        for r in A: c = np.round(np.asarray(r.coords)).astype(int)[:-1]; ring += c.ravel().tolist(); off.append(len(ring) // 2)
    print(k, n, 'polígonos', round(g.area / 1e6, 2), 'km²')
s = json.dumps(dict(date=D['data'], cls=cls, rings=rings, off=off, ring=ring), separators=(',', ':')); open(OUT, 'w').write(s)
print(len(D['z']), 'zonas;', len(cls), 'polígonos;', round(len(s) / 1e3), 'kB')
