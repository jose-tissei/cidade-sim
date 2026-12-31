# Cidade-Sim — POC de simulador de cidade com Maringá/PR real

Simulador estilo *Cities: Skylines*, foco em **sistemas** (não em gráficos): OSM + IBGE (Censo 2022: setores e CNEFE) + simulação própria em TypeScript, modular. Roda no navegador, em 3D (Three.js); precisa de WebGL 2. Trânsito é **simulado** (Waze não tem API pública).
Atribuição visível na UI: © OpenStreetMap contributors e Overture Maps (ODbL) · © Google Open Buildings (CC BY 4.0) e Microsoft · © IBGE.

## Como rodar
```bash
npm install
npm run dev            # http://localhost:5173  (dados assados já em public/data)
npm test               # core, prédios, cruzamentos, grafo, tráfego, regras, mandato, integração, persistência
npx tsx scripts/jogar-mandato.ts mandato tudo   # joga um mandato inteiro sem interface
npx tsx scripts/bench.ts 24 6   # benchmark headless: 24 h simuladas, escala 6
npx tsx scripts/diag-transito.ts 8  # onde estão as maiores filas às 8h
npx tsx scripts/ab-demo.ts      # A/B: fechar a via mais carregada às 06:00
# Rebaixar/regerar os dados (offline, reprodutível; Overpass + FTP do IBGE):
npm run data           # = data:osm + data:ibge + data:bake  (gera public/data/*.json, quality.json, docs/QUALIDADE-DADOS.md)
# Prédios (contorno + altura): Python, ver pipeline/predios/README.md
npm run data:predios
npm run build          # build de produção
```
**Jogo:** escolha uma partida. *Primeiro Mandato*: começa com um tutorial de seis passos; depois, um chamado por vez, cada um com uma ferramenta nova, e eleição em até 14 dias. *Mandato completo*: 28 dias, três chamados por semana e tudo liberado. Há também *Destravar a Colombo*, *Só ônibus*, *Orçamento curto* e *Livre* (sem chamados). Começa às 6h45, antes do pico. Regras em [src/mandato/README.md](src/mandato/README.md).
Teclas: 1 a 7 escolhem a ferramenta, Espaço pausa, Esc fecha o painel. Query `?scale=10` = menos agentes (1 agente = 10 pessoas); `?cenario=livre` pula a tela inicial.

**Mapa:** arrastar = mover, roda = zoom, botão direito (ou Ctrl/Shift) + arrastar = girar e inclinar; no celular, dois dedos dão zoom, giram e inclinam. Clique num prédio para ver altura, uso e **de onde veio cada dado**. No Menu, "Cor dos prédios" colore por uso, altura ou origem da altura.

## Prédios: o que é real e o que não é
| | fonte | situação |
|---|---|---|
| Contorno | Overture Maps 2026-12-16 (OSM + Google + Microsoft) | 229.221 prédios (o OSM sozinho tinha 8.230); 99,6% dos endereços do CNEFE têm um prédio a até 25 m |
| Altura | Google Open Buildings 2.5D (2023) | 96% medida por satélite, 0,2% OSM, 3,8% estimada ou suposta |
| Lotes | Prefeitura de Maringá (SIGMARINGÁ) | divisas oficiais, só o desenho; **o serviço não informa licença** |
| Zoneamento | Prefeitura de Maringá (SIGMARINGÁ, camada "Zuos") | 975 polígonos oficiais em 8 grupos; é a **regra** de uso do solo, não o que existe em cada lote; eixos de comércio ficaram de fora; **o serviço não informa licença** (para retirar, apague `public/data/zonas.json`) |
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
| `servicos` | cobertura a pé, pela rua |
| `mandato` | chamados, aprovação, eleição, cenários |
| `render` | interface: painéis, ferramentas, nomes das ruas, textos dos chamados |
| `predios` | prédios reais por célula de 1 km, carregados sob demanda |
| `render3d` | o mapa: cidade em 3D (Three.js) |
| `persistencia` | salvar/carregar |
`src/sim/` = raiz de composição (`create.ts`), `World` e ações do jogador (`interventions.ts`). `pipeline/` = download + bake + qualidade. Detalhes: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## O que funciona
- Mapa real de Maringá; população por lote real (CNEFE) respeitando totais por setor; ~176 mil vagas de emprego derivadas de CNEFE/OSM.
- Agentes com casa→trabalho/escola e tours de compras/lazer; dia útil × fim de semana; escolha carro/ônibus/a pé.
- Filas que ocupam espaço e recuam para o cruzamento anterior; 574 semáforos do OSM em 280 cruzamentos com fases e onda verde (tempos estimados); preferenciais e rotatórias.
- Congestionamento emergente com picos 07–08h e 17–18h; ranking das vias mais lentas; gráfico hoje × ontem.
- 219 relações de ônibus do OSM com horário sintético, ônibus no tráfego, passageiros embarcando/desembarcando.
- Intervenções, todas com preço, teto e desfazer por 10 s: **fechar rua** (raio 1,5 km, mesmo nome), velocidade e faixas de trecho, **faixa de ônibus**, **intervalo e retirada de linhas**, **instalar, retirar e ajustar semáforos** (espera do cruzamento antes→depois), **nova linha de ônibus**, **nova escola/saúde/segurança** (cobertura antes→depois).
- Economia: demanda RCI, atratividade por bairro, crescimento populacional, orçamento diário.
- Mandato: chamados com lugar, meta e prazo; placar antes × depois de cada obra e de quem perdeu; balanço e cartão do resultado.
- **Replay** (botão no relógio): repassa um período gravado, na cidade toda ou num cruzamento, com escolha de dia e de horário. O trânsito é gravado das 5h às 22h, um retrato a cada 15 min, nos últimos 4 dias; não entra no jogo salvo.
- **Bairros** (camada): contorno de cada um; toque para ver moradores, escolas, saúde e segurança. 39 pontos conhecidos da cidade têm nome no mapa.
- **Decidir e voltar atrás:** cada mudança mostra antes e depois por via, e "Voltar como estava" desfaz tudo o que foi feito no lugar.
- **Mapa limpo** ao afastar: zoneamento em cores, avenidas em destaque e só os prédios altos de pé (dá para desligar no Menu).
- Salvar/carregar.
- Cidade em 3D com prédios reais, sombras (computador), dia/noite pelo relógio da simulação e trânsito em movimento.

## Desempenho
Headless (Node 24): uma semana (160 h simuladas) em 216 s ≈ **2.700× tempo real** em média, ~1.200× nas horas de dia útil, com ~68 mil agentes, sem travamento da malha; o tráfego custa ≈ todo o tempo (A* ≈ 0,3–0,7 ms/rota; ~700 nós expandidos). 3D em Chrome headless com RTX 4070: 94 fps com 8,1 mi de triângulos; janela de celular 390×844 emulada na mesma GPU: 100 fps. **Não medido em celular real.** O `Engine.advance` limita a simulação a ~10 ms/frame.

## Resultado do A/B (scripts/ab-demo.ts, seed fixa)
Escala 8, fechando a via mais carregada (Av. Dezenove de Dezembro, trechos num raio de 1,5 km) às 06:00, médias de 7h a 9h: vias arteriais lentas 8,38 → 9,51 km; filas barradas 28 → 34; tempo médio de carro 9,69 → 9,98 min; desvios 311 → 394. É uma seed só: a direção faz sentido, mas a diferença de tempo é pequena e pode ser ruído. Não afirme mais que isso.

## Qualidade dos dados — resumo (completo em docs/QUALIDADE-DADOS.md)
- **Prédios OSM: péssimo.** Só 8.230 footprints no perímetro urbano (502 ha) para ~121 mil lotes residenciais distintos / 178 mil domicílios no CNEFE: **0,4% dos lotes caem dentro de um footprint (2,1% dos domicílios)**; 79% dos setores urbanos <10% de cobertura; 332 setores sem nenhum prédio. `building:levels` em 5,3%, `height` em 4,5%, tipo específico em 46%. **Decisão:** população e empregos vêm do **CNEFE** (pontos de endereço), e a camada visual usa Overture + Google 2.5D.
- **Vias OSM: boa conectividade, atributos fracos.** 12.221 ways / 27.188 links / 3.037 km; 99,8% na maior componente fortemente conexa; `lanes` em 20,1%, `maxspeed` em 24%, `oneway` explícito em 36,3% (+174 implícitos), `name` 87,5%, `surface` 35,5%. **Faixas:** nas vias principais, 54% dos km têm o número no OSM, 19% copiam outro trecho registrado da mesma via e 28% usam o mais comum do mesmo tipo de via; nas ruas locais, 93% são estimativa. O painel da rua diz de onde veio. Velocidades que faltam = padrão da classe. 574 semáforos mapeados.
- **IBGE:** setores somam exatamente 409.657; domicílios IBGE × CNEFE por setor r = 0,983.
- **Ônibus:** 244 relações route=bus (88 linhas distintas, ~32 paradas); sem horários no OSM.
- **Serviços OSM:** 153 escolas + 84 creches/CMEI + 14 ensino superior, 106 unidades de saúde, 21 segurança.

## Limitações conhecidas
- "Melhorou ou piorou" é uma previsão com os carros da última manhã gravada: não vê a fila que chega de outro cruzamento nem motoristas mudando de caminho. O resultado que vale é o da manhã seguinte.
- Os bairros são os loteamentos da prefeitura (373 nomes): um bairro grande pode aparecer dividido.
- Trânsito mesoscópico: tempos de semáforo estimados, sem conflito de conversão à esquerda nem conversões proibidas, sem estacionamento, sem bicicleta/moto/táxi; carona implícita para quem não tem opção.
- Demografia por faixas etárias premissa (não por setor); empregos por heurística (CNEFE por tipo, não por porte real); empregos sem lotação rígida.
- Alunos/empregos sem custo de deslocamento intermunicipal (Sarandi/Paiçandu ficam fora; Maringá é polo regional ⇒ tráfego real é subestimado).
- Ônibus sem baldeação/tarifa; horários inventados; linhas circulares OSM podem ter sentido ambíguo.
- Congestionamento não calibrado contra contagens reais; parâmetros fiscais ilustrativos; escala 6 introduz granularidade (agente = 6 pessoas).
- Crescimento só populacional (não altera prédios/altura); persistência não guarda veículos em trânsito.
- Terreno plano no 3D (sem relevo); prédio é um volume único, sem recuos; pátios internos são ignorados.
- Preços, metas e aprovação são regras de jogo, sem relação com o orçamento ou a política reais. Vagas por escola são estimadas.
- Acidentes não são simulados.
- No replay, os carros de cada rua são espaçados por igual a partir da quantidade e da velocidade gravadas (não são os mesmos carros); só o cruzamento aberto é simulado de novo, com o semáforo de agora. Antes da primeira manhã gravada, vale uma manhã típica medida antes do jogo, só nos cruzamentos de chamado.
- Sem WebGL 2 o jogo não abre: não há mais mapa 2D de reserva.
- Não testado em celular real.

## Próximos passos por subsistema
- **core:** mover a simulação para Web Worker (Float32Array de posições); replay/determinismo checksum.
- **geo:** `turn:lanes`; ligar vias por hierarquia (CH) para A* mais rápido.
- **populacao:** pirâmide etária por setor (`Agregados_por_setores_demografia`) e renda; domicílios vagos do CNEFE; porte real de empregos (RAIS/CAGED se disponível).
- **agentes:** baldeação, atividades encadeadas, horários de escola por rede (municipal/estadual), motorista × passageiro, bicicleta.
- **trafego:** conflito de conversão à esquerda e, com ele, conversões proibidas; calibrar com contagens/ SUMO; roteamento por equilíbrio (iterar dias, como MATSim).
- **transporte-publico:** GTFS real da prefeitura, tarifa, frota limitada, terminais integrados.
- **economia:** crescimento de lotes/níveis, zoneamento do jogador, impostos configuráveis, valor da terra.
- **servicos:** lotação, raio por tipo, hospitais de referência, bombeiros separados de polícia.
- **render / render3d:** relevo, modelos próprios de mais marcos, árvores nas posições reais, desenho de linhas mais claro, tooltips.
- **persistencia:** salvar veículos em trânsito; múltiplos slots (IndexedDB).
