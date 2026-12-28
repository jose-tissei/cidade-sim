# transporte-publico — linhas, ônibus, embarque
**Responsabilidade:** linhas a partir de relações OSM `route=bus` (219 relações/88 linhas; ida e volta separadas): paradas ordenadas encaixadas no grafo e ligadas por A* em tempo livre. **Horário sintético** (OSM não tem): headway 18 min pico / 36 fora-pico (config. por linha), 40+ aos fins de semana, serviço 5:30–23h.
**Dinâmica:** ônibus são veículos no tráfego; paradas param o ônibus (10 s + 1,2 s/pax); passageiros (agentes agregados) esperam na parada, embarcam se houver lotação (75), descem na parada de destino e caminham até o destino; desistem após 50 min.
**Escolha das pessoas:** espera = metade do intervalo real da linha; viagem = distância a 4,8 m/s + atraso das filas de carros nos trechos sem faixa de ônibus (`updateDelays`, a cada 15 min).
**Jogador:** linha nova nasce com ida e volta; qualquer linha pode mudar de intervalo (3 a 60 min) ou ser retirada.
**API:** `findRide(ox,oy,dx,dy)` (opção sem baldeação), `addLine(...)` (usada pela intervenção "nova linha").
**Eventos:** emite `transit:boarded|alighted`; escuta `minute`, `vehicle:busEdge|arrived|blocked`, `road:changed` (re-roteia linhas com via fechada).
**Limites:** sem baldeação, sem tarifa, sem sentido de linha circular.
