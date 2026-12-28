# render3d — cidade em 3D (Three.js)
- `renderer3d.ts`: câmera (`Viewport` + inclinação e giro; de longe, a vista vai para cima da cidade), luz pelo relógio, carga e descarte de células, veículos, seleção.
- `buildings-mesh.ts`: volume, telhado, fachada procedural (janelas acesas à noite) e a Catedral.
- `ground.ts`: áreas verdes e lotes.
- `roads-mesh.ts`: malha viária contínua. Esquinas com raio de curva, larguras que se afunilam, cor do congestionamento que transita entre trechos, faixas, retenção e faixa de pedestres (pintura ilustrativa), em blocos de 2 km.
- `far-roads.ts`: vias principais com largura mínima em pixels, para o trânsito aparecer na vista da cidade toda.
- `road-levels.ts`: altura das vias. Onde o OSM diz que uma via passa por cima de outra (`bridge`/`layer`), ela sobe a 6,2 m e desce em rampa pela rede; ruas ligadas à rampa sobem junto. Ponte vira laje com pilares, rampa vira aterro com muro.
- `models.ts`: modelos próprios. Semáforo com as medidas do Manual de Sinalização Urbana da CET-SP, vol. 6 (coluna, braço de 4 ou 6 m, foco a 5,2 m do chão, anteparo preto com orla e tarja brancas). UBS inspirada na perspectiva do Manual de uso do projeto de referência Novo PAC Saúde (platibanda, cobogó, letreiro). Escola e base de segurança são desenhos genéricos.
- `sites.ts`: `SiteSearch` procura terrenos à venda nos lotes reais, um pedaço por quadro, e devolve até três opções; os prédios do terreno comprado somem do desenho.
- `street-models.ts`: ônibus, pessoas, abrigos e placas das unidades que já existem.
- `drawHeat`: calor da prévia do cruzamento; a cor é a parcela do tempo com carro parado em cada 8 m de pista.
- `car-path.ts`: trajetória desenhada dos veículos: para na retenção, faz a curva no cruzamento e acompanha a rampa.

**Desempenho (o que muda com o zoom, em pixels por metro):**
- Prédios: cada célula é montada primeiro em volume simples (`lite`); o modelo completo só entra acima de 0,62 e com o zoom parado, uma tarefa pesada por quadro.
- Árvores: copa de 8 faces abaixo de 2; abaixo de 0,8 parte delas some, até 40%; nenhuma abaixo de 0,22.
- Objetos móveis (`stale`): com a câmera longe, posições recalculadas 30 vezes por segundo (20 abaixo de 0,2); se só a câmera anda, nada é recalculado.
- Semáforos: abaixo de 1,3 só a luz colorida. Árvores: três modelos (nitidez 9 e 2) e sombra só acima de 0,7.
- Rotas das viagens: preparadas aos poucos entre dois passos (`System.prepare`), com o mesmo resultado.
- Ruas: sem meio-fio abaixo de 0,7; abaixo de `ROADS_K` (0,36) a malha detalhada dá lugar às fitas de `far-roads.ts`.
- Lotes só acima de 0,55; carros e semáforos têm versão simples para longe.
- Jogo pausado e câmera parada: não redesenha (só 3 vezes por segundo, por segurança). Toda mudança visual nova precisa entrar na chave de `frame()`.
- Se o quadro passa de 25 ms por um tempo, a resolução cai aos poucos (`adapt`).

**Limites dos desníveis:** o terreno é plano, então o que na vida real é trincheira (via rebaixada) aparece como via de cima elevada; altura e rampas são estimadas; pontes sobre córrego ou ferrovia ficam no chão. Diagnóstico: `scripts/diag-niveis.ts` e `scripts/diag-movimento.ts`.

**Ilustrativo, não é dado:** posição e tipo de coluna dos semáforos, terreno e aparência das unidades construídas pelo jogador, telhados, cores, janelas e árvores (a densidade segue só o total do inventário municipal). Sombras apenas no computador.
