"""Mede a altura de cada contorno no raster Google Open Buildings 2.5D (2023): percentis dentro do contorno."""
import json, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
import duckdb, numpy as np, rasterio
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.windows import from_bounds
from shapely import STRtree, box, from_wkb, transform
from comum import BBOX, G25D, G25D_MANIFESTS, RAW, UTM

ids, wkb = zip(*duckdb.sql(f"SELECT id, wkb FROM '{RAW}/overture.parquet' ORDER BY id").fetchall())
tr = Transformer.from_crs('EPSG:4326', UTM, always_xy=True)
geo = transform(from_wkb(list(wkb)), lambda c: np.column_stack(tr.transform(c[:, 0], c[:, 1])))
tree = STRtree(geo); n = len(geo)
e = np.array([g.bounds for g in geo]); X0, Y0, X1, Y1 = e[:, 0].min(), e[:, 1].min(), e[:, 2].max(), e[:, 3].max()

tiles = []
for m in G25D_MANIFESTS:
    d = json.load(urllib.request.urlopen(f'{G25D}/manifests/{m}.json'))
    for ts in d['tilesets']:
        for s in ts['sources']:
            a, dim = s['affineTransform'], s['dimensions']
            x0, y1 = a['translateX'], a['translateY']; x1, y0 = x0 + dim['width'] * .5, y1 - dim['height'] * .5
            if x0 < X1 and x1 > X0 and y0 < Y1 and y1 > Y0:
                tiles.append(((d['uriPrefix'] + s['uris'][0]).replace('gs://', 'https://storage.googleapis.com/'), (x0, y0, x1, y1)))

NB = 101                                    # caixas de 1 m (0..100 m)
hist = np.zeros((n, NB), np.uint32); tot = np.zeros(n, np.uint32)
C, R = 1024.0, 1.0                          # bloco de ~1 km, amostrado a 1 m
loc = threading.local()
def abre(u):                                # um dataset por thread (rasterio não é thread-safe)
    d = loc.__dict__.setdefault('d', {})
    if u not in d: d[u] = rasterio.open(u)
    return d[u]
def bloco(xy):
    x, y = xy
    idx = tree.query(box(x, y, x + C, y + C))
    if not len(idx): return None
    N = int(C / R); H = np.full((N, N), np.nan, np.float32); P = np.zeros((N, N), np.float32)
    for u, (a, b, c, d) in tiles:           # tiles se sobrepõem: preenche só onde ainda não há dado
        wx0, wy0, wx1, wy1 = max(a, x), max(b, y), min(c, x + C), min(d, y + C)
        if wx1 - wx0 < 1 or wy1 - wy0 < 1: continue
        i0, j0 = round((wx0 - x) / R), round((y + C - wy1) / R); w_, h_ = round((wx1 - wx0) / R), round((wy1 - wy0) / R)
        i0, j0 = min(i0, N - 1), min(j0, N - 1); w_, h_ = min(w_, N - i0), min(h_, N - j0)
        sl = np.s_[j0:j0 + h_, i0:i0 + w_]
        if not np.isnan(H[sl]).any(): continue
        for t in range(4):
            try:
                src = abre(u); v = src.read([2, 3], window=from_bounds(wx0, wy0, wx1, wy1, src.transform), out_shape=(2, h_, w_)); break
            except rasterio.errors.RasterioIOError:
                loc.d.pop(u, None); time.sleep(2)
        else: raise RuntimeError(f'falha lendo {u}')
        ok = np.isnan(H[sl]) & (v[0] > -90); H[sl][ok] = v[0][ok]; P[sl][ok] = v[1][ok]
    lab = rasterize(((geo[k], k + 1) for k in idx), out_shape=(N, N), transform=from_origin(x, y + C, R, R), dtype=np.int32)
    f = (lab > 0) & ~np.isnan(H); L = lab[f] - 1; g = P[f] > 0.3
    return L, L[g], np.clip(np.round(H[f][g]), 0, NB - 1).astype(int)
grade = [(x, y) for x in np.arange(X0, X1, C) for y in np.arange(Y0, Y1, C)]
with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MAX_RETRY=4, GDAL_CACHEMAX=512), ThreadPoolExecutor(24) as ex:
    for i, r in enumerate(ex.map(bloco, grade)):
        if r: np.add.at(tot, r[0], 1); np.add.at(hist, (r[1], r[2]), 1)
        if i % 20 == 0: print(f'{i + 1}/{len(grade)}', flush=True)
k = hist.sum(1); cum = hist.cumsum(1)
pct = lambda q: np.where(k > 0, (cum >= np.maximum(1, np.ceil(k * q))[:, None]).argmax(1), -1)
np.savez_compressed(f'{RAW}/alturas.npz', ids=np.array(ids), n=tot, hit=k, p50=pct(.5), p75=pct(.75), p95=pct(.95))
ok = k > 0
print('com medida:', ok.sum(), 'de', n, '| sem pixel:', (tot == 0).sum())
for q in ('p50', 'p75', 'p95'):
    v = pct({'p50': .5, 'p75': .75, 'p95': .95}[q])[ok]; print(q, np.percentile(v, [5, 25, 50, 75, 95, 99, 99.9, 100]))
