# render3d — cidade em 3D (Three.js)
- `renderer3d.ts`: câmera (`Viewport` + inclinação e giro; de longe, a vista vai para cima da cidade), luz pelo relógio, carga e descarte de células, veículos, seleção.
- `buildings-mesh.ts`: volume, telhado, fachada procedural (janelas acesas à noite) e a Catedral.
- `ground.ts`: áreas verdes e lotes.
- `roads-mesh.ts`: malha viária contínua. Esquinas com raio de curva, larguras que se afunilam, cor do congestionamento que transita entre trechos, faixas, retenção e faixa de pedestres (pintura ilustrativa), em blocos de 2 km.
- `far-roads.ts`: vias principais com largura mínima em pixels, para o trânsito aparecer na vista da cidade toda.
- `road-levels.ts`: altura das vias. Onde o OSM diz que uma via passa por cima de outra (`bridge`/`layer`), ela sobe a 6,2 m e desce em rampa pela rede; ruas ligadas à rampa sobem junto. Ponte vira laje com pilares, rampa vira aterro com muro.
- `car-path.ts`: trajetória desenhada dos veículos: para na retenção, faz a curva no cruzamento e acompanha a rampa.

**Limites dos desníveis:** o terreno é plano, então o que na vida real é trincheira (via rebaixada) aparece como via de cima elevada; altura e rampas são estimadas; pontes sobre córrego ou ferrovia ficam no chão. Diagnóstico: `scripts/diag-niveis.ts` e `scripts/diag-movimento.ts`.

**Ilustrativo, não é dado:** telhados, cores, janelas e árvores (a densidade segue só o total do inventário municipal). Sombras apenas no computador.
