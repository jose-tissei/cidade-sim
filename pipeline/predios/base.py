"""Carrega contornos + alturas + CNEFE já alinhados, na projeção local do jogo (metros, equirretangular)."""
import json, math
import duckdb, numpy as np
from shapely import STRtree, area, from_wkb, points, transform
from comum import BBOX, RAW
Rt = 6371008.8; RAD = math.pi / 180
O = ((BBOX[0] + BBOX[2]) / 2, (BBOX[1] + BBOX[3]) / 2); KX = Rt * math.cos(O[1] * RAD) * RAD; KY = Rt * RAD
local = lambda c: np.column_stack(((c[:, 0] - O[0]) * KX, (c[:, 1] - O[1]) * KY))

def carrega():
    r = duckdb.sql(f"SELECT id, height, num_floors, class, name, ds, conf, wkb FROM '{RAW}/overture.parquet' ORDER BY id").fetchall()
    ids, hosm, fl, cls, nm, ds, conf, wkb = map(list, zip(*r))
    a = np.load(f'{RAW}/alturas.npz'); assert list(a['ids']) == ids, 'rode 2_alturas.py de novo'
    geo = transform(from_wkb(wkb), local)
    f = lambda v: np.array([np.nan if x is None else float(x) for x in v])
    d = dict(ids=ids, cls=cls, name=nm, ds=np.array(ds), hosm=f(hosm), fl=f(fl), conf=f(conf), geo=geo, area=area(geo), **{k: a[k].astype(float) for k in ('n', 'hit', 'p50', 'p75', 'p95')})
    # CNEFE: cada ponto de endereço vai ao contorno mais próximo (até 25 m; a coordenada cai na frente do lote)
    L = json.load(open('public/data/lots.json', encoding='utf-8')); k = np.array(L['kind']); n = np.array(L['n'], float)
    pi, bi = STRtree(geo).query_nearest(points(np.column_stack((L['x'], L['y']))), max_distance=25, all_matches=False)
    d['lots'] = len(k); d['lots_ok'] = len(pi); d['dom_ok'] = n[pi][k[pi] <= 1].sum() / n[k <= 1].sum()
    d['dom'] = np.zeros(len(geo)); np.add.at(d['dom'], bi[k[pi] <= 1], n[pi][k[pi] <= 1])
    d['est'] = np.zeros((len(geo), 8)); np.add.at(d['est'], (bi, k[pi]), 1)
    return d
