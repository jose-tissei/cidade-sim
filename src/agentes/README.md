# agentes — cidadãos, rotina, escolha de modo
**Responsabilidade:** agentes agregados (1 agente = `scale` pessoas, padrão 6 → ~68 mil agentes). Casa, trabalho (modelo gravitacional por amostragem ∝ vagas, `exp(-d/3,2 km)`), escola (mais próxima com penalização de lotação, por nível), papel, acesso a carro. Rotina diária = até 2 *tours* (ida, permanência, volta), dia útil/sábado/domingo diferentes.
**Modo:** logit sobre tempo estimado (`mode-choice.ts`, puro): a pé (≤1,5 km), carro (se tem acesso), ônibus (se há linha com paradas ≤450 m nas duas pontas). Sem opção viável → carona/carro.
**Eventos emitidos:** `trip:start`, `trip:end`. **Escuta:** `minute`, `day`, `vehicle:arrived|blocked|stuck`, `transit:alighted|boarded`.
**Reroteamento:** via fechada à frente ou espera >200 s numa fila ⇒ recalcula rota do próximo nó (ruído de custo p/ diversificar).
**Estender:** novos propósitos em `planAgent`; baldeação/bicicleta em `startTrip`/`modeCosts`.
