# Qualidade dos dados — Maringá/PR

> Gerado automaticamente por `npm run data` (pipeline/quality.ts) em 2026-12-26T12:43:37.739Z. Não editar à mão.

Recorte: perímetro urbano (bbox [-52.075,-23.53,-51.855,-23.35]) — ver README. Fontes: OpenStreetMap (Overpass), IBGE Censo 2022 (setores + CNEFE).

## IBGE (Censo 2022)
- Setores censitários do município: **793** (772 urbanos). População somada na malha: **409657** · CSV básico: 409657 · oficial: 409.657 ✔.
- Domicílios (urbano): IBGE 178871 vs CNEFE 177447; correlação por setor r = **0.983**.
- CNEFE: 209669 endereços → 146653 lotes agrupados por coordenada. Espécies: {"1":179976,"2":141,"3":340,"4":335,"5":795,"6":22848,"7":4750,"8":484} (1=domicílio particular, 2=coletivo, 3=agro, 4=ensino, 5=saúde, 6=outras finalidades, 7=em construção, 8=religioso).

## Prédios (OSM) — **ponto crítico**
- Footprints no recorte: **8230** (área 502.03 ha). O CNEFE tem **121405** lotes residenciais distintos / 178097 domicílios.
- **Cobertura**: só **0.4%** dos lotes residenciais do CNEFE caem dentro de um footprint OSM (2.1% dos domicílios). Mediana de footprints/lotes por setor: 0.005. 79.4% dos setores urbanos têm <10% de cobertura; 332 setores sem nenhum footprint.
- Atributos: `building:levels` em **5.3%**, `height` em **4.5%**, tipo específico (≠ yes) em **46%**.
- **Decisão**: footprints OSM NÃO servem como base de população. A distribuição de residentes usa os **lotes CNEFE** (pontos reais de endereço). A camada visual usa os contornos do Overture + alturas do Google 2.5D (pipeline/predios), não só o OSM medido aqui.

## Vias (OSM)
- 12221 ways → 27188 links / 17767 nós, **3037 km**; 99.8% dos links na maior componente fortemente conexa (o resto é descartado p/ garantir roteamento).
- Tag `lanes` em **20.1%** dos ways · `maxspeed` em **24%** · `oneway` explícito em **36.3%** (+174 implícitos: rotatória/motorway) · `name` 87.5% · `surface` 35.5%.
- Onde faltam tags usam-se defaults por classe (ver `src/geo/graph-builder.ts`): faixas e velocidade são **estimativas**.
- Semáforos mapeados no OSM: 574.
- Por classe: unclassified 599 ways/399 km · tertiary 1481 ways/326 km · secondary 1611 ways/299 km · residential 7525 ways/1825 km · trunk 253 ways/44 km · primary 193 ways/34 km · motorway 376 ways/126 km · living_street 183 ways/16 km.

## Serviços e ônibus
- POIs OSM (amenity): {"pharmacy":118,"fuel":88,"restaurant":56,"library":9,"fast_food":1,"newsstand":1,"fire_station":6,"bank":38,"theatre":8,"doctors":6,"marketplace":4,"place_of_worship":212,"hospital":36,"school":153,"kindergarten":84,"police":15,"clinic":64,"college":9,"dentist":2,"pub":1,"cinema":3,"bus_station":10,"townhall":4,"university":5}.
- Usados como serviços: 244 escolas/universidades, 97 unidades de saúde, demais segurança/terminais.
- Ônibus: **244** relações `route=bus` (ida e volta separadas), 88 linhas distintas, ~32 paradas/linha (rede Transporte Coletivo Cidade Canção). Horários NÃO existem no OSM → headway sintético.
