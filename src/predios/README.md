# predios — prédios reais por célula
Lê `public/data/predios/{i}_{j}.bin` (células de 1 km, gzip) sob demanda. Só visual: a simulação não usa.
- `decodeCell`: formato binário; `buildingAt`: prédio num ponto; `BuildingStore`: índice, fila de carga, `keysNear`, `pickRay` (clique no 3D) e nomes.
- Cada prédio tem contorno, altura, uso, fonte do contorno e **origem da altura** (0 OSM, 1 satélite, 2 estimada por domicílios, 3 suposta).

Os lotes (`public/data/lotes`) usam o mesmo formato e a mesma classe, com altura 0.

**Formato "PRD1"** (little-endian, após gunzip): `u32 magic`, `u32 n`, `u32 nv`, `u8 vértices[n]`, `u8 altura×2[n]`, `u8 origem[n]` (bits 0–1 contorno, demais altura), `u8 uso[n]`, padding, `i16 x,y` em decímetros relativos ao centro da célula; anéis anti-horários.
