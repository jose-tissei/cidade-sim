# Pipeline de prédios (offline, Python)
```bash
python -m venv .venv            # no Windows use um caminho SEM acento (GDAL falha)
pip install -r pipeline/predios/requirements.txt
npm run data:predios            # com o venv ativo e PYTHONUTF8=1; exige data/raw de data:osm e data:ibge
```
1. `1_overture.py`: contornos do Overture (ODbL).
2. `2_alturas.py`: amostra o raster Google Open Buildings 2.5D 2023 (CC BY 4.0) em cada contorno (~13 min).
3. `3_assar.py`: funde contorno, altura e uso, descarta detecções fracas (5.968) e grava `public/data/predios/`.

Prioridade da altura: OSM → satélite → domicílios do CNEFE → 4 m supostos.

`lotes_validacao.py` compara com os lotes da prefeitura **só localmente**: o serviço não informa licença, então nada dele é publicado, e camadas com dados de proprietários não são usadas.
