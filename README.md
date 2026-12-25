# Cidade-Sim — POC de simulador de cidade com Maringá/PR real

Simulador estilo *Cities: Skylines*, foco em **sistemas** (não em gráficos): OSM + IBGE (Censo 2022: setores e CNEFE) + simulação própria em TypeScript, modular. Roda no navegador (canvas 2D). Trânsito é **simulado** (Waze não tem API pública).
Atribuição visível na UI: © OpenStreetMap contributors (ODbL) · © IBGE.

## Como rodar
```bash
npm install
npm run dev            # http://localhost:5173  (dados assados já em public/data)
npm test               # 14 testes (core, grafo, roteamento, tráfego, integração, persistência)
npx tsx scripts/bench.ts 24 6   # benchmark headless: 24 h simuladas, escala 6
npx tsx scripts/ab-demo.ts      # A/B: fechar a via mais carregada às 06:00
# Rebaixar/regerar os dados (offline, reprodutível; Overpass + FTP do IBGE):
npm run data           # = data:osm + data:ibge + data:bake  (gera public/data/*.json, quality.json, docs/QUALIDADE-DADOS.md)
npm run build          # build de produção
```
Uso: abrir → **60×** (ou Espaço) → ver carros/ônibus/pedestres; comece às 05:30, pico 07–08h. Camada Tráfego mostra vias por congestionamento. Query `?scale=10` = menos agentes (1 agente = 10 pessoas).

## Recorte e escala
Perímetro urbano do município (772 setores urbanos, bbox −52.075,−23.53,−51.855,−23.35; exclui 21 setores rurais ≈0,1% da população): **população total 409.657 = Censo 2022** (conferido com CSV do IBGE). 3.037 km de vias, 17,8 mil nós. Agentes agregados: 1 agente = 6 pessoas (~68 mil agentes).

## Subsistemas (cada um com README próprio em `src/<pasta>/README.md`)
| pasta | papel |
|---|---|
| `core` | engine, relógio, pub/sub, métricas |
| `geo` | grafo viário, projeção, importação/normalização |
| `populacao` | residentes por lote (CNEFE+IBGE), empregos, demografia |
| `agentes` | rotina diária, escolha de modo, viagens |
| `trafego` | A*, fluxo mesoscópico, filas, semáforos simplificados |
| `transporte-publico` | linhas OSM, ônibus, embarque/desembarque |
| `economia` | RCI, atratividade, crescimento, orçamento |
| `servicos` | cobertura por tempo de viagem |
| `render` | canvas, camadas, painéis, ferramentas |
| `persistencia` | salvar/carregar |
`src/sim/` = raiz de composição (`create.ts`), `World` e ações do jogador (`interventions.ts`). `pipeline/` = download + bake + qualidade. Detalhes: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## O que funciona
- Mapa real de Maringá; população por lote real (CNEFE) respeitando totais por setor; ~176 mil vagas de emprego derivadas de CNEFE/OSM.
- Agentes com casa→trabalho/escola e tours de compras/lazer; dia útil × fim de semana; escolha carro/ônibus/a pé.
- Congestionamento emergente (gargalos e filas) com picos 07–08h e 17–18h; ranking das vias mais lentas; gráfico hoje × ontem.
- 219 relações de ônibus do OSM com horário sintético, ônibus no tráfego, passageiros embarcando/desembarcando.
- Intervenções: **fechar rua** (raio 1,5 km, mesmo nome), editar velocidade/faixas de trecho, **nova linha de ônibus**, **nova escola/saúde/segurança** (cobertura antes→depois, custo no orçamento).
- Economia: demanda RCI, atratividade por bairro, crescimento populacional, orçamento diário.
- Salvar/carregar.

## Desempenho
Headless (Node 24): dia inteiro (24 h simuladas) em ~29 s ≈ **1.600–3.000× tempo real** com ~68 mil agentes; o tráfego custa ≈ todo o tempo (A* ≈ 0,3–0,7 ms/rota; ~700 nós expandidos). Render: camada dinâmica ≈ 0,5 ms/frame; base ≈ 16 ms só ao mover/zoom. *Não medi FPS real no navegador visível* (a aba de teste estava em segundo plano); o `Engine.advance` limita a simulação a ~10 ms/frame.

## Resultado do A/B (scripts/ab-demo.ts, seed fixa)
Fechando a Av. Colombo (trechos num raio de 1,5 km) às 06:00: desvios de rota 452 → 782; km de vias arteriais lentas 7–9h 1,92 → 2,14; tempo médio de carro ≈ inalterado (8,3 vs 8,1 min). O efeito **local** é claro; o efeito agregado é pequeno e dentro do ruído estocástico (a malha viária de Maringá é bem redundante no modelo). Não afirme mais que isso.

## Qualidade dos dados — resumo (completo em docs/QUALIDADE-DADOS.md)
- **Prédios OSM: péssimo.** Só 8.230 footprints no perímetro urbano (502 ha) para ~121 mil lotes residenciais distintos / 178 mil domicílios no CNEFE: **0,4% dos lotes caem dentro de um footprint (2,1% dos domicílios)**; 79% dos setores urbanos <10% de cobertura; 332 setores sem nenhum prédio. `building:levels` em 5,3%, `height` em 4,5%, tipo específico em 46%. **Decisão:** população e empregos vêm do **CNEFE** (pontos de endereço), footprints OSM só como camada visual.
- **Vias OSM: boa conectividade, atributos fracos.** 12.221 ways / 27.188 links / 3.037 km; 99,8% na maior componente fortemente conexa; `lanes` em 20,1%, `maxspeed` em 24%, `oneway` explícito em 36,3% (+174 implícitos), `name` 87,5%, `surface` 35,5%. Faltantes = defaults por classe (estimativas). 574 semáforos mapeados.
- **IBGE:** setores somam exatamente 409.657; domicílios IBGE × CNEFE por setor r = 0,983.
- **Ônibus:** 244 relações route=bus (88 linhas distintas, ~32 paradas); sem horários no OSM.
- **Serviços OSM:** 153 escolas + 84 creches/CMEI + 14 ensino superior, 106 unidades de saúde, 21 segurança.

## Limitações conhecidas
- Trânsito mesoscópico: sem spillback entre arestas, sem fases/conversões de semáforo, sem estacionamento, sem bicicleta/moto/táxi; carona implícita para quem não tem opção.
- Demografia por faixas etárias premissa (não por setor); empregos por heurística (CNEFE por tipo, não por porte real); jobs/escola sem lotação rígida.
- Alunos/empregos sem custo de deslocamento intermunicipal (Sarandi/Paiçandu ficam fora; Maringá é polo regional ⇒ tráfego real é subestimado).
- Ônibus sem baldeação/tarifa; horários inventados; linhas circulares OSM podem ter sentido ambíguo.
- Congestionamento não calibrado contra contagens reais; parâmetros fiscais ilustrativos; escala 6 introduz granularidade (agente = 6 pessoas).
- Crescimento só populacional (não altera prédios/altura); persistência não guarda veículos em trânsito.
- Footprints multipolígono (relations) do OSM não foram baixados.
- FPS no navegador não medido em aba visível.

## Próximos passos por subsistema
- **core:** mover a simulação para Web Worker (Float32Array de posições); replay/determinismo checksum.
- **geo:** relações multipolígono de prédios; restrições de conversão e `turn:lanes`; ligar vias por hierarquia (CH) para A* mais rápido.
- **populacao:** pirâmide etária por setor (`Agregados_por_setores_demografia`) e renda; domicílios vagos do CNEFE; porte real de empregos (RAIS/CAGED se disponível).
- **agentes:** baldeação, atividades encadeadas, horários de escola por rede (municipal/estadual), motorista × passageiro, bicicleta.
- **trafego:** fila física com spillback; fases de semáforo; calibrar com contagens/ SUMO; roteamento por equilíbrio (iterar dias, como MATSim).
- **transporte-publico:** GTFS real da prefeitura, tarifa, frota limitada, terminais integrados.
- **economia:** crescimento de lotes/níveis, zoneamento do jogador, impostos configuráveis, valor da terra.
- **servicos:** lotação, raio por tipo, hospitais de referência, bombeiros separados de polícia.
- **render:** MapLibre com camada de base, extrusão real dos footprints, desenho de linhas mais claro, tooltips.
- **persistencia:** salvar veículos em trânsito; múltiplos slots (IndexedDB).
