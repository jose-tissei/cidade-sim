# Arquitetura

```
pipeline/ (offline)            public/data/*.json            src/ (runtime, browser ou Node)
 fetch-osm  ─ Overpass ─┐                                     sim/create.ts  → World + Engine
 fetch-ibge ─ IBGE FTP ─┼─ bake.ts ─► meta roads sectors lots   ├ core        (engine, relógio, eventos, métricas)
 quality.ts (métricas)  ┘            landuse                   ├ geo         (grafo, projeção, loader)
                                     facilities bus quality    ├ populacao   (lugares, residentes, empregos)
                                                               ├ agentes     (rotinas, modo, viagens)
                                                               ├ trafego     (A*, fluxo, filas)
                                                               ├ transporte-publico
                                                               ├ economia / servicos
                                                               ├ render (interface) · persistencia
 predios/*.py ─ Overture + Google 2.5D ─► predios/*.bin       └ predios (células) → render e render3d (Three.js)
```
**Princípios:** (1) subsistemas só dependem de `World` (interfaces) e de eventos; (2) simulação não importa DOM ⇒ roda em Node (`scripts/`, testes); (3) dados offline, nada de Overpass/IBGE em runtime; (4) determinístico (PRNG com seed).

**Ordem por passo (10 s):** `servicos` → `trafego` → `transporte-publico` → `agentes` → `economia` → `metricas` → `mandato`; depois eventos `minute/hour/day` disparam os demais (saídas dos agentes, ônibus, orçamento…).

**Fluxo de uma viagem:** `minute` → AgentSystem.startTrip (escolha de modo; `Router.route`) → `TrafficSystem.addVehicle` → `vehicle:arrived` → `trip:end` → retorno agendado. Ônibus: `ACCESS` (a pé) → `transit.queue` → `transit:boarded` → `transit:alighted` → `EGRESS` → `trip:end`.

**Fluxo de uma intervenção:** `Interventions.*` altera o `World`, emite `road:changed`/`facility:added`/`busline:added` e `intervention` (marcador no gráfico/registro). Tráfego recalcula custos e sinaliza veículos; serviços recalculam cobertura; transporte re-roteia linhas; agentes reroteiam.

**Mandato:** último sistema do passo. Lê trânsito, serviços e caixa, e transforma em chamados, aprovação e eleição (`src/mandato`). As ações do jogador devolvem `{ok, cost}` ou `{ok: false, why}`: a interface só mostra, a regra fica em `sim/interventions.ts`.

**Prédios:** são só visuais; a simulação não depende deles (população e empregos vêm do CNEFE). Só há visão 3D (`render3d`), num chunk separado que carrega logo depois da interface. `Viewport` guarda centro e zoom; `RenderState` (`render/state.ts`) diz ao mapa o que destacar.

Cada pasta tem README com responsabilidade, entradas/saídas, eventos e como estender. Referências estudadas (sem copiar código): Micropolis (RCI/orçamento), Citybound, A/B Street, SUMO.
