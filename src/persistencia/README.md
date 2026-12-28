# persistencia — salvar/carregar (JSON)
Salva só o que muda sobre a cidade determinística (mesmos dados + seed): relógio, RNG, intervenções (vias fechadas, velocidades, faixas, faixas de ônibus, semáforos, linhas novas ou alteradas, serviços), mandato, agentes (identidade/localização), deltas de população por lugar, economia e estatísticas. Botões Salvar (baixa JSON + localStorage) e Carregar.
**Limite:** veículos em trânsito não são salvos; quem viajava é reposicionado no destino e volta para casa depois.
**Teste:** round-trip em `tests/sim.test.ts`.
