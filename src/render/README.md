# render: interface e textos (sem regra de simulação)
O mapa em si está em `render3d`. A interface diz o que destacar por `RenderState` (`state.ts`): vias A e B de um cruzamento, área de um chamado, linha de ônibus.

**Interface "Encosta da Catedral"**: tudo se inclina 12°, o ângulo do cone da Catedral; roxo e amarelo dos ipês, vermelho da terra roxa. Fontes locais: Anybody (títulos) e Atkinson Hyperlegible Next (texto), ambas SIL OFL 1.1.
| arquivo | papel |
|---|---|
| `ui.ts` | HUD, câmera, ferramentas, avisos (um por vez), telas de início e fim |
| `ui-panels.ts` | conteúdo dos painéis: funções que leem o estado e devolvem HTML |
| `ui-kit.ts` | números em pt-BR, ícones, peças e `patch()` |
| `state.ts` | o que o mapa deve destacar; `sidesOf` separa as duas vias de um cruzamento |
| `labels.ts` | nomes das ruas, num canvas por cima do mapa |
| `call-text.ts` | textos dos chamados e das lições: sempre dizem a rua |
| `tutorial.ts` | tutorial de 6 passos; aparece uma vez, e o Menu repete |
| `som.ts` | trânsito ao fundo e avisos curtos, sintetizados na hora; o Menu desliga |
| `result-card.ts` | cartão PNG do resultado |
| `ui.css` | todo o visual |

`patch(el, html)` atualiza o que mudou e **mantém os nós**: foco e toque não se perdem quando o painel se atualiza 4 vezes por segundo. Todo botão usa `data-act="ação:argumento"`, tratado em `UI.act`. Texto vindo dos dados passa por `esc()`.
Teclas: 1 a 7 ferramentas, Espaço pausa, Esc fecha. Parâmetros de URL: `?cenario=livre`, `?scale=10`.
Depuração: `window.__sim` (engine+world) e `window.__ui`.

**Replay (`replay.ts`).** Repassa um período gravado, em laço, no mesmo relógio e com os mesmos botões de velocidade. Pelo botão do relógio, a cidade toda: cores e quantidades gravadas. Com o jogo parado e um cruzamento aberto, entra sozinho no pior trecho e simula o cruzamento de novo (`trafego/previa.ts`) com o controle de agora; “fila de N” é a maior fila do último ciclo. Quando o tempo do jogo anda, o replay sai. O resultado oficial continua sendo medido às 9h.

**Mapa limpo.** Abaixo de ~0,3 px/m, `Renderer3D.clean` liga o zoneamento (`render3d/zones.ts`), afunda os prédios baixos e troca a cor das vias livres; a legenda é `#zonas`.

**`news.ts`**: resultados de pedidos e obras que chegam juntos viram um aviso só, que cresce no lugar em vez de formar fila. Quem está passando o tempo recebe tudo na chegada.
