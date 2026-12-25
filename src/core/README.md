# core — engine, relógio, eventos, métricas
**Responsabilidade:** loop de simulação (passo fixo de 10 s simulados), relógio do jogo (dia/semana, velocidade 0–900×, pausa), barramento de eventos tipado e métricas ao vivo. Não conhece regras de cidade.
**Entradas/saídas:** `Engine.advance(realDt, budgetMs)` (UI) ou `Engine.step(dt)` (testes/headless). Contrato `System { name, init(ctx), update(dt, ctx) }`.
**Eventos emitidos:** `step`, `minute`, `hour`, `day`, `month`, `speed`. Catálogo completo em `events.ts` (`SimEvents`).
**Escuta (métricas):** `trip:end`, `intervention`, `minute`, `day`.
**Orçamento de CPU:** `advance` interrompe ao estourar `budgetMs` e descarta atraso (a simulação desacelera, a UI não trava).
**Estender:** crie uma classe `System`, adicione o campo ao `World` (`src/sim/world.ts`), registre em `src/sim/create.ts` (a ordem = ordem de `update`), assine eventos em `init`.
**Teste:** `tests/core.test.ts`.
