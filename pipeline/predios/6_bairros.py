"""Bairros (loteamentos e zonas) e marcos da cidade, da prefeitura (SIGMARINGÁ), em public/data/bairros.json.
Partes de um mesmo loteamento ("II PARTE", "3ª ETAPA") viram um bairro só; lotes sem nome próprio ficam de fora.
ATENÇÃO: o serviço não informa licença. Para retirar, apague public/data/bairros.json (o app funciona sem ele).
O download é reaproveitado se já existir em data/raw/predios."""
import collections, datetime, json, math, os, re, urllib.parse, urllib.request
import numpy as np
from shapely import Polygon, box, make_valid, set_precision
from shapely.ops import unary_union
from comum import BBOX, RAW
R = 6371008.8 * math.pi / 180; O = ((BBOX[0] + BBOX[2]) / 2, (BBOX[1] + BBOX[3]) / 2)
local = lambda c: np.column_stack(((c[:, 0] - O[0]) * R * math.cos(math.radians(O[1])), (c[:, 1] - O[1]) * R))
B = 'https://geoproc.maringa.pr.gov.br/arcgis/rest/services/SIGMARINGA/'
def baixa(arq, camadas):
    p = f'{RAW}/{arq}'
    if not os.path.exists(p):
        L = []
        for c, campos in camadas:
            q = lambda d: json.loads(urllib.request.urlopen(urllib.request.Request(f'{B}{c}/query', urllib.parse.urlencode(dict(d, f='json')).encode()), timeout=120).read().decode('utf8', 'replace'))
            ids = sorted(q(dict(where='1=1', returnIdsOnly='true'))['objectIds'])
            for i in range(0, len(ids), 500): L += q(dict(objectIds=','.join(map(str, ids[i:i + 500])), outFields=campos, outSR=4326, geometryPrecision=6))['features']
        json.dump(L, open(p, 'w', encoding='utf8'), ensure_ascii=False)
    return json.load(open(p, encoding='utf8'))
MIN = {'de', 'da', 'do', 'das', 'dos', 'e'}
def titulo(s):
    w = [x if re.fullmatch(r'[IVX]+|JK', x) else x.lower() if x.lower() in MIN and i else x.capitalize() for i, x in enumerate(s.split())]
    return re.sub(r"(?<=D')\w|(?<=D’)\w", lambda m: m.group().upper(), ' '.join(w))
def nome(n):
    n = n.strip(); m = re.search(r'\(([^)]*)\)', n)
    if re.match(r'(?i)^(sub|lt|rem)', n): n = m.group(1) if m else ''
    n = re.sub(r'\([^)]*\)|"[^"]*"', '', n)
    n = re.sub(r'(?i)\s*[-–]?\s*\b(\d+|[IVX]+)\s*[ªº°aA]?\s*(PARTE|ETAPA|FASE)\b.*$', '', n); n = re.sub(r'(?i)\s*[-–]\s*(SETOR|GLEBA|QUADRA|AMPLIAÇÃO).*$|\s+AMPLIAÇÃO$', '', n)
    if not re.match(r'(?i)^(zona|gleba)', n): n = re.sub(r'\s+(?:[IVX]+|\d+)$', '', n.strip())
    n = re.sub(r'(?i)^zona 0', 'ZONA ', re.sub(r'\s+', ' ', n).strip())
    for a, b in ((r'^CONJ(UNTO|\.)? (HABITACIONAL|RESIDENCIAL|RES\.) (JOÃO DE BARRO (?=\w))?|^CJ\. (HAB\.|RESIDENCIAL) |^NUCLEO (HABITACIONAL|SOCIAL) ', 'CONJ. '), (r'^CONDOMÍNIO (FECHADO |HORIZONTAL |RESIDENCIAL |HABITACIONAL |INDUSTRIAL )*|^LOTEAMENTO FECHADO ', 'COND. '), (r'^LOTEAMENTO ', ''), (r'^PARQUE RESIDENCIAL ', 'PARQUE '), (r'^PIONEIRO ', ''), (r'^CONJUNTO ', 'CONJ. '), (r'^CONJ. PIONEIR[OA] ', 'CONJ. ')): n = re.sub(a, b, n)
    return '' if len(n) < 3 or re.search(r'\bLt\b|Rem\.', n) else titulo(n)
area = box(*np.array(local(np.array([[BBOX[0], BBOX[1]], [BBOX[2], BBOX[3]]]))).ravel())
G = collections.defaultdict(list)
for f in baixa('bairros.json', [('MAPA_BASE/MapServer/5', 'NOME,ZONA')]):
    n = nome(f['attributes']['NOME'] or ''); rings = (f.get('geometry') or {}).get('rings')
    if not n or not rings: continue
    P = [Polygon(local(np.array(r))) for r in rings if len(r) > 3]; g = unary_union([make_valid(p) for p in P if not p.exterior.is_ccw] or [make_valid(p) for p in P]); h = [make_valid(p) for p in P if p.exterior.is_ccw]
    if h and any(not p.exterior.is_ccw for p in P): g = g.difference(unary_union(h))
    G[n].append(g.intersection(area))
names, cx, cy, km2, of, off, ring = [], [], [], [], [], [0], []
for n in sorted(G):
    # as ruas ficam fora dos loteamentos: junta as partes separadas só por uma rua
    g = set_precision(unary_union(G[n]).buffer(12, join_style=2).buffer(-12, join_style=2).simplify(2), 1); P = [p for p in getattr(g, 'geoms', [g]) if p.geom_type == 'Polygon' and p.area > 3000]
    if not P: continue
    c = max(P, key=lambda p: p.area).representative_point(); names.append(n); cx.append(round(c.x)); cy.append(round(c.y)); km2.append(round(sum(p.area for p in P) / 1e6, 3))
    for p in P: k = np.round(np.asarray(p.exterior.coords)).astype(int)[:-1]; of.append(len(names) - 1); ring += k.ravel().tolist(); off.append(len(ring) // 2)
# marcos: nome oficial → nome curto e importância (1 = aparece na cidade toda). O que não está aqui não vai para o mapa.
MARCOS = {'CATEDRAL METROPOLITANA': ('Catedral', 1), 'PARQUE DO INGÁ': ('Parque do Ingá', 1), 'AEROPORTO REGIONAL': ('Aeroporto', 1), 'PARQUE DO JAPÃO': ('Parque do Japão', 1), 'SHOPPING CATUAÍ': ('Shopping Catuaí', 1), 'HOSPITAL UNIVERSITÁRIO': ('Hospital Universitário', 1), 'PARQUE INTERNACIONAL DE EXPOSIÇÕES': ('Parque de Exposições', 1), 'VILA OLÍMPICA': ('Vila Olímpica', 1),
  'BOSQUE 2': ('Bosque 2', 2), 'HORTO FLORESTAL': ('Horto Florestal', 2), 'PARQUE ALFREDO WERNER': ('Parque Alfredo Nyffeler', 2), 'TERMINAL RODOVIÁRIO': ('Rodoviária', 2), 'TERMINAL URBANO': ('Terminal Urbano', 2), 'PAÇO MUNICIPAL': ('Prefeitura', 2), 'HOSPITAL MUNICIPAL': ('Hospital Municipal', 2), 'MERCADO MUNICIPAL': ('Mercadão', 2), 'TEATRO CALIL': ('Teatro Calil Haddad', 2), 'TEMPLO BUDISTA': ('Templo Budista', 2), 'BOSQUE DAS GREVILEAS': ('Bosque das Grevíleas', 2), 'COCAMAR': ('Cocamar', 2), 'CEMITÉRIO MUNICIPAL': ('Cemitério Municipal', 2), 'SHOPPING MANDACARU': ('Shopping Mandacaru', 2), 'SHOPPING CIDADE DE MARINGÁ': ('Shopping Cidade', 2), 'PARQUE DAS PALMEIRAS': ('Parque das Palmeiras', 2), 'MARINGÁ GOLF': ('Golf Club', 2), 'ODY PARK': ('Ody Park', 2),
  'SHOPPING MARINGÁ PARK': ('Maringá Park', 3), 'SHOPPING AVENIDA CENTER': ('Avenida Center', 3), 'MONUMENTO AO DESBRAVADOR': ('Desbravador', 3), 'BIBLIOTECA MUNICIPAL': ('Biblioteca Municipal', 3), 'CÂMARA DE VEREADORES': ('Câmara Municipal', 3), 'FÓRUM': ('Fórum', 3), 'MESQUITA': ('Mesquita', 3), 'CAPELA SANTA CRUZ': ('Capela Santa Cruz', 3), 'HOTEL BANDEIRANTES': ('Hotel Bandeirantes', 3), 'SANTUÁRIO SANTA RITA': ('Santuário Santa Rita', 3), 'MUSEU DA BACIA': ('Museu da Bacia do Paraná', 3), 'TEATRO REVIVER': ('Teatro Reviver', 3), 'OBELISCO': ('Obelisco', 3), 'MUSEU DINÂMICO': ('Museu Dinâmico', 3)}
M = dict(name=[], x=[], y=[], rank=[])
def poe(n, r, x, y):
    if n not in M['name'] and area.contains(box(x - 1, y - 1, x + 1, y + 1)): M['name'].append(n); M['x'].append(round(x)); M['y'].append(round(y)); M['rank'].append(r)
T = baixa('marcos.json', [('PONTO_TURISTICO/MapServer/0', 'NOME'), ('TURISMO/MapServer/2', 'NOME')])
for k, (n, r) in MARCOS.items():
    f = next((f for f in T if f['attributes']['NOME'].strip().startswith(k) and f.get('geometry')), None)
    if f: poe(n, r, *local(np.array([[f['geometry']['x'], f['geometry']['y']]]))[0])
    else: print('sem', k)
# a universidade não está na lista de turismo: vem do OpenStreetMap
for e in json.load(open('data/raw/osm/pois.json', encoding='utf8'))['elements']:
    t = e.get('tags', {}); c = e.get('center') or e
    if t.get('amenity') == 'university' and re.search('Estadual de Maring', t.get('name', '')): poe('UEM', 1, *local(np.array([[c['lon'], c['lat']]]))[0]); break
s = json.dumps(dict(date=str(datetime.date.today()), name=names, cx=cx, cy=cy, km2=km2, of=of, off=off, ring=ring, marks=M), ensure_ascii=False, separators=(',', ':')); open('public/data/bairros.json', 'w', encoding='utf8').write(s)
print(len(names), 'bairros;', len(of), 'contornos;', len(M['name']), 'marcos;', round(len(s) / 1e3), 'kB'); print(names[::7]); print(list(zip(M['name'], M['x'], M['y'])))
