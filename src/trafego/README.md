# trafego — roteamento e fluxo mesoscópico
**Responsabilidade:** `Router` (A* em heap binário, custo = tempo + semáforo + fila/capacidade; ruído opcional por viagem; Dijkstra multi-fonte) e `TrafficSystem`.
**Modelo:** por aresta: fluxo médio (EMA 5 min) / capacidade → fator tipo BPR; fila no fim da aresta (descarga limitada por *orçamento de veículos* = capacidade × tempo; verde efetivo ≈50% em nós semaforizados) → congestionamento **emergente** em gargalos. Veículos avançam pelo trajeto à velocidade corrente. Ônibus = 2,5 PCE.
**Eventos emitidos:** `vehicle:arrived|blocked|stuck|busEdge`. **Escuta:** `road:changed` (recalcula capacidade/custos e sinaliza veículos com via fechada à frente).
**Visualização:** `congestion[e]` (0 livre … 1 parado), `vNow`, `inflow`.
**Limites:** sem *spillback* entre arestas, sem conversões/fases reais de semáforo, FIFO aproximado.
