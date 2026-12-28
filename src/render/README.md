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
| `tutorial.ts` | tutorial de 6 passos e o treino do semáforo (miniatura, fora da simulação); aparece uma vez, e o Menu repete |
| `result-card.ts` | cartão PNG do resultado |
| `ui.css` | todo o visual |

`patch(el, html)` atualiza o que mudou e **mantém os nós**: foco e toque não se perdem quando o painel se atualiza 4 vezes por segundo. Todo botão usa `data-act="ação:argumento"`, tratado em `UI.act`. Texto vindo dos dados passa por `esc()`.
Teclas: 1 a 7 ferramentas, Espaço pausa, Esc fecha. Parâmetros de URL: `?cenario=livre`, `?scale=10`.
Depuração: `window.__sim` (engine+world) e `window.__ui`.
