# geo — cidade: grafo viário, geometrias, importação
**Responsabilidade:** formatos dos dados assados (`types.ts`), normalização OSM→grafo (`graph-builder.ts`, pura e testável), grafo direcionado em SoA com CSR (`road-graph.ts`), projeção local em metros, utilidades geométricas (grade espacial, simplificação, PRNG).
**Grafo:** nós = interseções/pontas; *links* entre interseções viram 1 aresta (mão única) ou 2 (mão dupla) com faixas/sentido, velocidade, classe. Pontes/túneis não criam interseção; a camada (`layer`) vai para o 3D. Mantém só a maior componente fortemente conexa. Defaults por classe quando faltam tags (ver `graph-builder.ts`).
**Mutável pelo jogador:** `closed`, `eVf` (velocidade), `eLanes` via `setLink*`.
**Eventos:** nenhum (é dado). Quem altera emite `road:changed`.
**Estender:** novos atributos de via → `RoadsData` + `buildRoadGraph` + `RoadGraph`; rode `npm run data:bake`.
**Teste:** `tests/geo-traffic.test.ts`.
