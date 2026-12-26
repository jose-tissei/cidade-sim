"""Funde contorno + altura + uso e grava public/data/predios/{i_j}.bin (gzip) + index.json + relatório.
Altura: OSM → satélite (Google 2.5D) → estimativa por domicílios (CNEFE) → suposição. A origem fica gravada em cada prédio."""
import collections, glob, gzip, json, os, struct
import numpy as np
from shapely import centroid, get_x, get_y, normalize, orient_polygons, simplify
from base import carrega
from comum import OVERTURE
OUT = 'public/data/predios'; CELL = 1000
d = carrega(); n0 = len(d['ids'])
osm = d['ds'] == 'OpenStreetMap'; goo = d['ds'] == 'Google Open Buildings'
fr = d['hit'] / np.maximum(1, d['n'])
# --- filtro: detecção fraca do Google que o raster 2.5D não confirma e sem endereço perto
drop = (goo & (d['conf'] < .75) & (fr < .1) & (d['est'].sum(1) == 0)) | (d['area'] < 8)
# --- altura
def satelite():
    p50, p75, p95, a = d['p50'], d['p75'], d['p95'], d['area']
    low = np.maximum(3, p50 * .85)                    # casas: o raster superestima ~1 m
    h = np.where((p75 >= 12) & (a >= 120), p95 * .95, # torre: topo do contorno (bordas são borradas)
        np.where((p75 >= 12), p50, np.where(p95 >= 12, np.minimum(p75, 12) * .9, low)))
    return np.maximum(3, h)
sat = satelite(); medido = (d['hit'] >= 4) & (fr >= .1)
osmh = np.where(~np.isnan(d['hosm']), d['hosm'], d['fl'] * 3)
porandar = np.maximum(1, d['area'] * .8 / 70)
est = np.clip(np.ceil(d['dom'] / porandar), 1, 15) * 3
h = np.where(~np.isnan(osmh), osmh, np.where(medido, sat, np.where(d['dom'] >= 4, est, 4.0)))
src = np.where(~np.isnan(osmh), 0, np.where(medido, 1, np.where(d['dom'] >= 4, 2, 3)))
h = np.clip(np.round(h * 2) / 2, 2.5, 125)
# --- uso: classe OSM, senão endereços CNEFE ligados ao prédio
C = dict(house=0, residential=0, detached=0, terrace=0, apartments=1, dormitory=1, hotel=2, commercial=2, retail=2, office=2, supermarket=2, public=2, industrial=3, warehouse=3, hangar=3, factory=3, silo=3, storage_tank=3, school=4, university=4, kindergarten=4, college=4, library=4, hospital=5, clinic=5, church=6, chapel=6, cathedral=6, temple=6)
E = d['est']; use = np.full(n0, 7); res = E[:, 0] + E[:, 1]
use = np.where(res > 0, 0, use); use = np.where(E[:, 2] > res, 2, use); use = np.where(E[:, 3] > res + E[:, 2], 3, use)
use = np.where(E[:, 6] > res, 6, use); use = np.where(E[:, 5] > res, 5, use); use = np.where((E[:, 4] > 0) & (d['area'] > 150), 4, use)
use = np.where((d['dom'] >= 4) & (res >= E[:, 2]), 1, use); use = np.where((h >= 15) & np.isin(use, [0, 7]), 1, use)
for i, c in enumerate(d['cls']):
    if c in C: use[i] = 1 if C[c] == 0 and h[i] >= 12 else C[c]
drop |= np.isin(np.array([str(c) for c in d['cls']]), ['roof']) & np.isnan(osmh)
# --- validação contra OSM (altura/pavimentos mapeados à mão)
v = ~np.isnan(osmh) & medido & (osmh != 114) & ~np.isin(np.array([str(c) for c in d['cls']]), ['roof', 'silo', 'storage_tank', 'hangar'])
er = np.abs(sat - osmh); val = {f: dict(n=int((v & m).sum()), mediana_erro_m=round(float(np.median(er[v & m])), 1), media_erro_m=round(float(er[v & m].mean()), 1)) for f, m in (('ate_12m', osmh < 12), ('12_a_30m', (osmh >= 12) & (osmh < 30)), ('30m_ou_mais', osmh >= 30))}
# --- grava
geo = orient_polygons(simplify(normalize(d['geo']), .35)); c = centroid(geo); X, Y = np.floor(get_x(c) / CELL).astype(int), np.floor(get_y(c) / CELL).astype(int)
SRC = {'OpenStreetMap': 0, 'Google Open Buildings': 1, 'Microsoft ML Buildings': 2}
cel = collections.defaultdict(list)
for i in np.where(~drop)[0]: cel[f'{X[i]}_{Y[i]}'].append(i)
os.makedirs(OUT, exist_ok=True); [os.remove(f) for f in glob.glob(f'{OUT}/*')]
idx = dict(cell=CELL, total=0, cells={}, names={}); tam = 0
for k, ii in sorted(cel.items()):
    ci, cj = map(int, k.split('_')); ox, oy = (ci + .5) * CELL, (cj + .5) * CELL; cnt, ring, nomes, fica = [], [], {}, []
    for i in ii:
        g = geo[i]; g = max(g.geoms, key=lambda p: p.area) if g.geom_type == 'MultiPolygon' else g
        q = np.asarray(g.exterior.coords)[:-1]
        if len(q) > 255: q = q[::len(q) // 255 + 1]
        if len(q) < 3: continue
        if d['name'][i]: nomes[str(len(fica))] = d['name'][i]
        cnt.append(len(q)); ring.append(np.clip(np.round((q - [ox, oy]) * 10), -32767, 32767).astype('<i2')); fica.append(i)
    f = np.array(fica); nv = sum(cnt)
    b = struct.pack('<III', 0x31445250, len(f), nv) + np.array(cnt, 'u1').tobytes() + (h[f] * 2).astype('u1').tobytes() + (np.array([SRC[s] for s in d['ds'][f]]) | (src[f] << 2)).astype('u1').tobytes() + use[f].astype('u1').tobytes()
    b += b'\0' * (len(b) % 2) + np.concatenate(ring).tobytes()
    z = gzip.compress(b, 9, mtime=0); open(f'{OUT}/{k}.bin', 'wb').write(z); tam += len(z)
    idx['cells'][k] = len(f); idx['total'] += len(f)
    if nomes: idx['names'][k] = nomes
K = ~drop; pct = lambda m: round(100 * float(m[K].mean()), 1)
rel = dict(overture=OVERTURE, contornos_overture=n0, descartados=int(drop.sum()), predios=idx['total'], celulas=len(cel), mb=round(tam / 1e6, 2),
    contorno_pct={s: pct(d['ds'] == s) for s in SRC}, altura_pct={s: pct(src == i) for i, s in enumerate(('osm', 'satelite', 'estimada_domicilios', 'suposta'))},
    enderecos_cnefe_com_predio_25m_pct=round(100 * d['lots_ok'] / d['lots'], 1), domicilios_pct=round(100 * float(d['dom_ok']), 1), uso_conhecido_pct=pct(use != 7),
    torres_30m_ou_mais=int((K & (h >= 30)).sum()), validacao_altura_satelite_vs_osm=val)
idx['stats'] = rel; json.dump(idx, open(f'{OUT}/index.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(json.dumps(rel, indent=1, ensure_ascii=False)); print('alturas pct', np.percentile(h[K], [5, 25, 50, 75, 95, 99, 99.9]), 'uso', np.bincount(use[K]))
