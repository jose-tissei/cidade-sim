# mandato: o jogo sobre a simulação
**Responsabilidade:** abrir chamados, medir obras, somar a aprovação e decidir a eleição. Só LÊ os outros sistemas; a única coisa que escreve fora daqui é dinheiro (`econ.spend`).
**Regras** (`RULES`, em `mandate-system.ts`)
- Segunda-feira: até 3 chamados (trânsito, serviço, sorteado), com lugar, meta e prazo de 5 dias úteis. Atender todos soma 36 pontos e perder todos tira 48, divididos pelos chamados do cenário (no Mandato completo, +3 e −4 cada). Resolver não rende dinheiro. Obra viária que piora um cruzamento vizinho em mais de 4 s tira 2 pontos (`RULES.harm`), fora da partida guiada.
- Trânsito: espera das 7h às 9h 20% menor em dois dias úteis seguidos. Serviço: 70% dos moradores a até 700 m com unidade a pé. Escola: zerar os alunos acima das vagas.
- Domingo: trânsito da cidade (±5), serviços (até +5), caixa negativo (−5).
- Dia da eleição: 60 reelege, 75 é destaque. Abaixo de 25, ou 7 dias no vermelho, o mandato acaba antes.
- Num mandato, o semáforo não sai de um cruzamento entre duas avenidas. A simulação não mede acidentes; a regra os representa.

**Primeiro Mandato (guiado):** `LESSONS`, em `scenarios.ts`. Um chamado por vez, e cada um libera uma ferramenta (`can`): saúde, instalar semáforo, tempo do semáforo, escola, faixas, intervalo do ônibus, segurança. O próximo chega assim que a obra do atual está feita (`acted`), ou depois de dois dias; depois do primeiro semáforo, só com o resultado. A lição do ônibus espera haver um dia útil medido. Acabadas as lições, chegam três chamados juntos (`stage2`), sem ferramenta nova; resolvidos, dá para ir direto à eleição (`vote`).
- Pontos: começa em 40%. Lição +3, sem perda, e basta uma manhã na meta. Segunda etapa ±10: resolver dois dos três reelege. O domingo não tira pontos por trânsito.
- A lição do tempo de semáforo começa com o sinal **fixo em 15 s** para a Av. Guaiapó, de propósito: é um cenário montado, não o tempo real daquele sinal.
- A lição da faixa fica onde a Av. Morangueira passa mesmo de 3 para 2 faixas (OSM). Com as faixas reais, alargar uma rua sozinho quase nunca basta: por isso a meta dela é 12% menor, não 20% (`cut`).
- Lição de trânsito não se resolve sem obra, mesmo num dia de sorte.

**`base.json`** é gerado por `npx tsx scripts/medir-chamados.ts` (cerca de meia hora): espera normal no pico por cruzamento e lista dos que têm solução ao alcance do jogador, testada em 2 sementes. **Refaça se mudar o mapa, o modelo de trânsito, o custo das vias ou a escala padrão.** `GUARDA=arquivo` grava cada rodada, continua se for interrompido e serve de gabarito para `scripts/validar-previsao.ts`.
**Cenários:** `scenarios.ts`. **Calibrar:** `npx tsx scripts/jogar-mandato.ts <cenário> <nada|tudo|cauto> <semente>` joga o mandato inteiro sem interface.
**Eventos:** escuta `minute`, `day`, `trip:end`, `services:updated`, `intervention`; emite `mandate:call|week|end`, `work:result`.
**Limite:** chamados são problemas da simulação, não queixas reais destes lugares.

**`diary.ts`**: histórico de cada cruzamento em que o jogador mexeu: o que mudou, a espera prevista antes e depois de cada mudança e a medida oficial das 9h (só de mudança feita antes das 7h). Vai no jogo salvo.

**`traffic-log.ts`**: grava fluxo, espera e lentidão de cada aresta das 5h às 22h, a cada 15 min, por 4 dias (3 bytes por aresta e retrato, ~9 MB por dia; fora do jogo salvo). `problems()` acha os trechos ruins do dia.

**`manha.json`**, do mesmo script: retrato da cidade inteira às 7h30, carregado só na lição das cores, que acontece às 6h45, quando as ruas ainda estão vazias. O relógio mostra "07:30, manhã típica" enquanto ele está na tela.

**`pico.json`** (`npx tsx scripts/medir-picos.ts`, segundos): manhã típica (6h às 10h) de cada cruzamento de chamado, usada pelo replay antes da primeira manhã gravada. Refaça junto com `base.json`.

Na partida guiada, cruzamentos que só se resolvem **retirando** o semáforo ficam fora dos chamados: essa ferramenta não é ensinada ali (`trafficCall`, coberto em `tests/regras.test.ts`).
