# Pipeline de prédios (offline, Python)
```bash
python -m venv .venv            # no Windows use um caminho SEM acento (GDAL falha)
pip install -r pipeline/predios/requirements.txt
npm run data:predios            # com o venv ativo e PYTHONUTF8=1; exige data/raw de data:osm e data:ibge
```
1. `1_overture.py`: contornos do Overture (ODbL).
2. `2_alturas.py`: amostra o raster Google Open Buildings 2.5D 2023 (CC BY 4.0) em cada contorno (~13 min).
3. `3_assar.py`: funde contorno, altura e uso, descarta detecções fracas (5.968) e grava `public/data/predios/`.
4. `4_lotes.py`: polígonos de lote da prefeitura → `public/data/lotes/`.

Prioridade da altura: OSM → satélite → domicílios do CNEFE → 4 m supostos.

**Lotes:** o serviço público da prefeitura não informa licença; a publicação foi decisão do autor do projeto. Só o desenho do lote é usado: nenhum atributo (proprietário, empresa, inscrição) é publicado. Para retirar, apague `public/data/lotes/`; o app funciona sem eles.
