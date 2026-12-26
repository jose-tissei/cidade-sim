"""Constantes do pipeline de prédios. Rode os scripts a partir da raiz do projeto."""
BBOX = (-52.075, -23.53, -51.855, -23.35)  # igual a pipeline/config.ts
OVERTURE = '2026-12-16.0'
UTM = 'EPSG:32722'
RAW = 'data/raw/predios'
# raster Google Open Buildings 2.5D Temporal (CC BY 4.0), época mais recente
G25D = 'https://storage.googleapis.com/open-buildings-temporal-data/v1'
G25D_MANIFESTS = ['95_EPSG_32722_2023_06_30', '93_EPSG_32722_2023_06_30']
