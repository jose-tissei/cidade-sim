"""SÓ VALIDAÇÃO LOCAL: baixa os polígonos de lote do ArcGIS público da prefeitura para medir cobertura.
O serviço não informa licença: o resultado fica em data/raw (fora do git) e NUNCA vai para public/data."""
import json, time, urllib.request
from comum import RAW
U = 'https://geoproc.maringa.pr.gov.br/arcgis/rest/services/SIGMARINGA/LOTE/MapServer/0/query'
def get(q):
    for t in range(5):
        try: return json.load(urllib.request.urlopen(f'{U}?{q}&f=json', timeout=90))
        except Exception as e: print('retry', e, flush=True); time.sleep(5 * (t + 1))
    raise SystemExit('serviço indisponível')
ids = sorted(get('where=1%3D1&returnIdsOnly=true')['objectIds']); out = []
for i in range(0, len(ids), 1000):
    a, b = ids[i], ids[min(i + 999, len(ids) - 1)]
    r = get(f'where=OBJECTID%3E%3D{a}+AND+OBJECTID%3C%3D{b}&outFields=OBJECTID&outSR=4326&geometryPrecision=6')
    out += [f['geometry']['rings'][0] for f in r['features'] if f.get('geometry', {}).get('rings')]
    time.sleep(0.3)
json.dump(out, open(f'{RAW}/lotes.json', 'w')); print(len(out), 'lotes de', len(ids))
