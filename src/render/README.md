# render/ui — visualização e controles (sem regra de simulação)
Canvas 2D em duas camadas: *base* (uso do solo, setores coropleto, contornos reais dos prédios a partir de 0,3 px/m, serviços; redesenhada só ao mover/zoom/trocar camada) e *dinâmica* (vias coloridas por congestionamento em cache de 350 ms, agentes, ônibus, ferramentas).
Camadas: Tráfego, População (hab/ha), Cobertura (escola/saúde/segurança), Atratividade. Painéis: métricas, gráfico de congestionamento hoje×ontem com marcadores de intervenção, ranking de vias, RCI, cobertura, orçamento.
Ferramentas: inspecionar/editar via (fechar, ±10 km/h, ±faixa), fechar rua inteira, criar linha de ônibus, construir escola/saúde/segurança. Atalhos: Espaço = pausa, Esc = cancelar.
O botão 3D troca o canvas pelo `render3d` (mesmo `Viewport`, mesmas ferramentas).
Depuração: `window.__sim` (engine+world) e `window.__ui`.
