# render3d — cidade em 3D (Three.js)
- `renderer3d.ts`: câmera (mesmo `Viewport` do 2D + inclinação e giro), luz pelo relógio, carga e descarte de células, veículos, seleção.
- `buildings-mesh.ts`: volume, telhado, fachada procedural (janelas acesas à noite) e a Catedral.
- `ground.ts`: áreas verdes e lotes.
- `roads-mesh.ts`: malha viária contínua. Esquinas com raio de curva, larguras que se afunilam, cor do congestionamento que transita entre trechos, faixas, retenção e faixa de pedestres (pintura ilustrativa), em blocos de 2 km.

**Ilustrativo, não é dado:** telhados, cores, janelas e árvores (a densidade segue só o total do inventário municipal). Sombras apenas no computador. Terreno plano.
