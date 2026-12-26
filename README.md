# Cidade-Sim — POC de simulador de cidade com Maringá/PR real

Simulador estilo *Cities: Skylines*, foco em **sistemas** (não em gráficos): OSM + IBGE (Censo 2022: setores e CNEFE) + simulação própria em TypeScript, modular. Roda no navegador (mapa 2D em canvas, ou cidade em 3D com Three.js). Trânsito é **simulado** (Waze não tem API pública).
Atribuição visível na UI: © OpenStreetMap contributors e Overture Maps (ODbL) · © Google Open Buildings (CC BY 4.0) e Microsoft · © IBGE.

## Como rodar
```bash
npm install
npm run dev            # http://localhost:5173  (dados assados já em public/data)
npm test               # 30 testes (core, prédios, cruzamentos, grafo, roteamento, tráfego, integração, persistência)
npx tsx scripts/bench.ts 24 6   # benchmark headless: 24 h simuladas, escala 6
npx tsx scripts/diag-transito.ts 8  # onde estão as maiores filas às 8h
npx tsx scripts/ab-demo.ts      # A/B: fechar a via mais carregada às 06:00
# Rebaixar/regerar os dados (offline, reprodutível; Overpass + FTP do IBGE):
npm run data           # = data:osm + data:ibge + data:bake  (gera public/data/*.json, quality.json, docs/QUALIDADE-DADOS.md)
# Prédios (contorno + altura): Python, ver pipeline/predios/README.md
npm run data:predios
npm run build          # build de produção
```
Uso: abrir → **60×** (ou Espaço) → ver carros/ônibus/pedestres; comece às 05:30, pico 07–08h. Camada Tráfego mostra vias por congestionamento. Query `?scale=10` = menos agentes (1 agente = 10 pessoas).

**3D:** botão **🏙 3D** (ou `?3d` na URL). Arrastar = mover, roda = zoom, botão direito (ou Ctrl/Shift) + arrastar = girar e inclinar; no celular, dois dedos dão zoom, giram e inclinam. Clique num prédio para ver altura, uso e **de onde veio cada dado**. O seletor "Prédios" colore por uso, altura ou origem da altura.

## Prédios: o que é real e o que não é
| | fonte | situação |
|---|---|---|
| Contorno | Overture Maps 2026-12-16 (OSM + Google + Microsoft) | 229.221 prédios (o OSM sozinho tinha 8.230); 99,6% dos endereços do CNEFE têm um prédio a até 25 m |
| Altura | Google Open Buildings 2.5D (2023) | 96% medida por satélite, 0,2% OSM, 3,8% estimada ou suposta |
| Lotes | Prefeitura de Maringá (SIGMARINGÁ) | divisas oficiais, só o desenho; **o serviço não informa licença** |
| Uso | OSM + CNEFE | conhecido em 34% dos prédios |
| Telhado, cor, janelas, árvores | gerados por regra | **ilustrativos**, não são dado |

Erro mediano da altura por satélite contra a do OSM: 3,0 m (prédios < 12 m, n=95), 7,5 m (12–30 m, n=103) e 12,3 m (≥ 30 m, n=266). Prédios posteriores a 2023 podem faltar ou estar baixos (ex.: Ed. Wyou, 81 m, não tem sinal no satélite). Só a Catedral tem modelo próprio.

## Recorte e escala
Perímetro urbano do município (772 setores urbanos, bbox −52.075,−23.53,−51.855,−23.35; exclui 21 setores rurais ≈0,1% da população): **população total 409.657 = Censo 2022** (conferido com CSV do IBGE). 3.037 km de vias, 17,8 mil nós. Agentes agregados: 1 agente = 6 pessoas (~68 mil agentes).

## Subsistemas (cada um com README próprio em `src/<pasta>/README.md`)
| pasta | papel |
|---|---|
| `core` | engine, relógio, pub/sub, métricas |
| `geo` | grafo viário, projeção, importação/normalização |
| `populacao` | residentes por lote (CNEFE+IBGE), empregos, demografia |
| `agentes` | rotina diária, escolha de modo, viagens |
| `trafego` | A*, filas que ocupam espaço, semáforos com fases, preferenciais |
| `transporte-publico` | linhas OSM, ônibus, embarque/desembarque |
| `economia` | RCI, atratividade, crescimento, orçamento |
| `servicos` | cobertura por tempo de viagem |
| `render` | canvas 2D, camadas, painéis, ferramentas |
| `predios` | prédios reais por célula de 1 km, carregados sob demanda |
| `render3d` | cidade em 3D (Three.js, carregado só ao abrir) |
| `persistencia` | salvar/carregar |
`src/sim/` = raiz de composição (`create.ts`), `World` e ações do jogador (`interventions.ts`). `pipeline/` = download + bake + qualidade. Detalhes: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## O que funciona
- Mapa real de Maringá; população por lote real (CNEFE) respeitando totais por setor; ~176 mil vagas de emprego derivadas de CNEFE/OSM.
- Agentes com casa→trabalho/escola e tours de compras/lazer; dia útil × fim de semana; escolha carro/ônibus/a pé.
- Filas que ocupam espaço e recuam para o cruzamento anterior; 574 semáforos do OSM em 280 cruzamentos com fases e onda verde (tempos estimados); preferenciais e rotatórias.
- Congestionamento emergente com picos 07–08h e 17–18h; ranking das vias mais lentas; gráfico hoje × ontem.
- 219 relações de ônibus do OSM com horário sintético, ônibus no tráfego, passageiros embarcando/desembarcando.
- Intervenções: **fechar rua** (raio 1,5 km, mesmo nome), editar velocidade/faixas de trecho, **nova linha de ônibus**, **nova escola/saúde/segurança** (cobertura antes→depois, custo no orçamento).
- Economia: demanda RCI, atratividade por bairro, crescimento populacional, orçamento diário.
- Salvar/carregar.
- Cidade em 3D com prédios reais, sombras (computador), dia/noite pelo relógio da simulação e trânsito em movimento.

## Desempenho
Headless (Node 24): uma semana (160 h simuladas) em 216 s ≈ **2.700× tempo real** em média, ~1.200× nas horas de dia útil, com ~68 mil agentes, sem travamento da malha; o tráfego custa ≈ todo o tempo (A* ≈ 0,3–0,7 ms/rota; ~700 nós expandidos). Render: camada dinâmica ≈ 0,5 ms/frame; base ≈ 16 ms só ao mover/zoom. 3D em Chrome headless com RTX 4070: 94 fps com 8,1 mi de triângulos; janela de celular 390×844 emulada na mesma GPU: 100 fps. **Não medido em celular real.** O `Engine.advance` limita a simulação a ~10 ms/frame.

## Resultado do A/B (scripts/ab-demo.ts, seed fixa)
Escala 8, fechando a via mais carregada (Av. Dezenove de Dezembro, trechos num raio de 1,5 km) às 06:00, médias de 7h a 9h: vias arteriais lentas 8,38 → 9,51 km; filas barradas 28 → 34; tempo médio de carro 9,69 → 9,98 min; desvios 311 → 394. É uma seed só: a direção faz sentido, mas a diferença de tempo é pequena e pode ser ruído. Não afirme mais que isso.

## Qualidade dos dados — resumo (completo em docs/QUALIDADE-DADOS.md)
- **Prédios OSM: péssimo.** Só 8.230 footprints no perímetro urbano (502 ha) para ~121 mil lotes residenciais distintos / 178 mil domicílios no CNEFE: **0,4% dos lotes caem dentro de um footprint (2,1% dos domicílios)**; 79% dos setores urbanos <10% de cobertura; 332 setores sem nenhum prédio. `building:levels` em 5,3%, `height` em 4,5%, tipo específico em 46%. **Decisão:** população e empregos vêm do **CNEFE** (pontos de endereço), e a camada visual usa Overture + Google 2.5D.
- **Vias OSM: boa conectividade, atributos fracos.** 12.221 ways / 27.188 links / 3.037 km; 99,8% na maior componente fortemente conexa; `lanes` em 20,1%, `maxspeed` em 24%, `oneway` explícito em 36,3% (+174 implícitos), `name` 87,5%, `surface` 35,5%. Faltantes = defaults por classe (estimativas). 574 semáforos mapeados.
- **IBGE:** setores somam exatamente 409.657; domicílios IBGE × CNEFE por setor r = 0,983.
- **Ônibus:** 244 relações route=bus (88 linhas distintas, ~32 paradas); sem horários no OSM.
- **Serviços OSM:** 153 escolas + 84 creches/CMEI + 14 ensino superior, 106 unidades de saúde, 21 segurança.

## Limitações conhecidas
- Trânsito mesoscópico: tempos de semáforo estimados, sem conflito de conversão à esquerda nem conversões proibidas, sem estacionamento, sem bicicleta/moto/táxi; carona implícita para quem não tem opção.
- Demografia por faixas etárias premissa (não por setor); empregos por heurística (CNEFE por tipo, não por porte real); jobs/escola sem lotação rígida.
- Alunos/empregos sem custo de deslocamento intermunicipal (Sarandi/Paiçandu ficam fora; Maringá é polo regional ⇒ tráfego real é subestimado).
- Ônibus sem baldeação/tarifa; horários inventados; linhas circulares OSM podem ter sentido ambíguo.
- Congestionamento não calibrado contra contagens reais; parâmetros fiscais ilustrativos; escala 6 introduz granularidade (agente = 6 pessoas).
- Crescimento só populacional (não altera prédios/altura); persistência não guarda veículos em trânsito.
- Terreno plano no 3D (sem relevo); prédio é um volume único, sem recuos; pátios internos são ignorados.
- 3D não testado em celular real.

## Próximos passos por subsistema
- **core:** mover a simulação para Web Worker (Float32Array de posições); replay/determinismo checksum.
- **geo:** `turn:lanes`; ligar vias por hierarquia (CH) para A* mais rápido.
- **populacao:** pirâmide etária por setor (`Agregados_por_setores_demografia`) e renda; domicílios vagos do CNEFE; porte real de empregos (RAIS/CAGED se disponível).
- **agentes:** baldeação, atividades encadeadas, horários de escola por rede (municipal/estadual), motorista × passageiro, bicicleta.
- **trafego:** conversões (proibidas, à esquerda, faixa por movimento); jogador ajustar/instalar semáforo; calibrar com contagens/ SUMO; roteamento por equilíbrio (iterar dias, como MATSim).
- **transporte-publico:** GTFS real da prefeitura, tarifa, frota limitada, terminais integrados.
- **economia:** crescimento de lotes/níveis, zoneamento do jogador, impostos configuráveis, valor da terra.
- **servicos:** lotação, raio por tipo, hospitais de referência, bombeiros separados de polícia.
- **render / render3d:** relevo, modelos próprios de mais marcos, árvores nas posições reais, desenho de linhas mais claro, tooltips.
- **persistencia:** salvar veículos em trânsito; múltiplos slots (IndexedDB).
