# trafego — roteamento, filas e cruzamentos
**Arquivos:** `router.ts` (A*, custo = tempo andando + espera na fila), `intersections.ts` (semáforos e preferenciais), `traffic-system.ts` (veículos e filas).

**Fila espacial.** Cada trecho tem lotação (faixas × comprimento ÷ 7,5 m). Cheio, não recebe ninguém: quem vem atrás fica parado e a fila **recua para o cruzamento anterior** (*spillback*). A saída é por ordem de chegada; com várias faixas, quem tem o destino livre passa por até (faixas − 1) pacotes barrados. Fila barrada por mais de 90 s se espreme e passa, um pacote a cada 20 s, para que filas em círculo não travem para sempre.

**Semáforos.** Nós `highway=traffic_signals` do OSM a até 45 m viram um só cruzamento com 2 fases (eixo principal × transversal), amarelo de 3 s e vermelho geral de 2 s. Ciclo de 90 s, verde repartido pela demanda (Webster, reajuste a cada 5 min, mínimo 15 s) e defasagem para onda verde num sentido. **Os tempos são estimados:** não há plano semafórico público usado aqui.

**Semáforos do jogador.** `setSignal(nós, liga)` instala ou retira; `setGreen(nó, s)` fixa o verde da via principal e `setGreen(nó, null)` volta ao automático. Cruzamento de pista dupla é tratado como um só (interseções a até 30 m). `meanWait(arestas, 1)` devolve a espera de ontem no mesmo horário (guardada a cada 15 min). O ciclo é sempre 90 s. Compare com `npx tsx scripts/ab-semaforo.ts`.

**Sem semáforo.** Preferência por hierarquia: pista de rotatória > classe da via. Quem cede tem capacidade por aceitação de brechas (forma do HCM: brecha crítica 6 s, seguimento 3,3 s).

**Saturação:** 1.800 veículos/h por faixa em via estruturante e 1.500 em via local. Ônibus = 2,5 carros; no ponto, sai da pista (baia).

**Saídas:** `congestion[e]` (0 livre … 1 parado: só o atraso ALÉM da espera normal do cruzamento), `vNow`, `queued`, `storage`, `spill`, `spillbacks`, `forced`.
**Desenho:** `locate(id, lead)` devolve onde o veículo estava dentro do último passo, percorrendo o caminho que ele fez. A tela anda um passo (10 s simulados) atrás da simulação; por isso os semáforos usam `shownTime`. Quem chegou fica em `leaving` por um passo, até completar o percurso.
**Eventos emitidos:** `vehicle:arrived|blocked|stuck|busEdge`. **Escuta:** `road:changed`. Mudança de semáforo: `Interventions` emite `signals:changed`.
**Diagnóstico:** `npx tsx scripts/diag-transito.ts 8` lista as maiores filas às 8h.
**Limites:** sem conversão à esquerda com conflito, sem faixas por movimento, sem proibições de conversão do OSM, sem estacionamento; a fila anda em passos de 10 s; carros viajam em pacotes de `escala ÷ 1,3`; não calibrado com contagens reais.

**Faixa de ônibus** (`setBusLane`): os carros perdem uma faixa (saturação e lotação); o ônibus não entra na fila nem ocupa lugar nela, só espera o verde, a brecha ou espaço adiante.
**Conversões:** proibir conversão ainda não existe. No modelo quem vira à esquerda não atrapalha ninguém; sem esse conflito, proibir só alongaria caminhos.

**Cruzamento do replay (`previa.ts`).** Microssimulação de um cruzamento só, para a tela: os carros chegam no ritmo gravado para aquela hora (`mandato/traffic-log.ts`) e obedecem ao sinal, às faixas e à preferência de agora. Não altera a cidade nem o resultado medido às 9h, e a fila dela **não é** previsão exata: não vê o que acontece nos cruzamentos vizinhos nem as rotas que mudam depois da obra. Via sem semáforo com espera acima de 40 s libera, por faixa, o que liberou no pico medido.

**`previsao.ts`**: "melhorou ou piorou", com os carros da manhã gravada. Repete a conta da cidade (verde, verde automático, brecha, faixas) sem sorteio e desconta parte do aumento, porque motoristas mudam de caminho. Conferida com 1.212 obras simuladas (`npx tsx scripts/validar-previsao.ts <GUARDA>`): quando a espera mudou 15% ou mais e a previsão apontou mudança, o sentido estava certo em 95% dos casos; a própria simulação, com outra semente, concorda consigo em 94%. **Erra mais** em mudanças pequenas (6% a 10%: 78%) e às vezes diz "quase igual" quando houve mudança.

**Semáforo novo ou retirado** muda também o caminho dos motoristas, então o painel mostra uma faixa, não um número. Para o novo, a espera antiga (de quem aguardava uma brecha) diz pouco: a previsão combina a conta do sinal em si com a conta geral, numa fórmula ajustada em 132 instalações simuladas. Conferência com 180 instalações em 3 sementes (`npx tsx scripts/validar-semaforo-novo.ts <semente> <n>`, minutos): valor central sem viés (mediana 1,02), sentido certo em 89%. A faixa (0,6 a 1,8 vez o valor central) contém 88% das manhãs, e 80% nos cruzamentos onde já se esperava 8 s ou mais. Parte desses cruzamentos também entrou no ajuste, então em lugares novos pode acertar menos.

**Faixa e tempo de sinal.** A conta geral erra sempre do mesmo jeito em certos cruzamentos: uns têm rua paralela por onde os motoristas fogem, outros recebem a fila do vizinho. `ajuste.json` guarda a correção de 105 cruzamentos com semáforo (os de chamado e os que mais esperam), medida com 2.955 obras simuladas em 3 sementes. Conferida em semente fora do ajuste, a espera real fica entre 0,86 e 1,17 vez a prevista em 80% dos casos (sem a tabela, 0,81 a 1,27). Nos 5 cruzamentos de sinal e faixa da partida guiada, em 2 sementes novas e 17 obras, a primeira manhã ficou a até 14% da prevista em 16 e a 21% em uma. **Erra mais** em cruzamentos que recebem fila do vizinho: numa semente nova, entre os 40 com mais espera e com o melhor verde escolhido, a faixa foi de 0,67 a 1,20. A própria cidade varia cerca de 10% a 15% de uma manhã para outra, então não dá para ir muito além. Até 15% acima da meta o painel diz "Perto: pode chegar à meta".
- Refazer (só se mudar o mapa ou o modelo de trânsito; cerca de 20 min por semente): `npx tsx scripts/coletar-previsao.ts <semente> 90 <arquivo>` em 3 sementes, depois `npx tsx scripts/ajustar-previsao.ts <arquivos>`. Conferir: `npx tsx scripts/validar-obras-juntas.ts <semente nova> 40`.
