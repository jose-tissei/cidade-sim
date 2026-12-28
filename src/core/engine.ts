import { EventBus, type SimEvents } from './events.ts';
import { GameClock } from './clock.ts';
import { makeRng, type Rng } from '../geo/geom.ts';

export interface SimContext<W = unknown> {
  world: W;
  bus: EventBus<SimEvents>;
  clock: GameClock;
  rng: Rng;
}

/** Contrato de todo subsistema: único ponto de integração com o loop. */
export interface System<W = unknown> {
  readonly name: string;
  /** chamado uma vez, após todos registrados (ordem de registro). Assine eventos aqui. */
  init?(ctx: SimContext<W>): void;
  /** adianta, por até `budgetMs`, trabalho do próximo passo que não depende de quando é feito; todo passo começa terminando o que falta */
  prepare?(budgetMs: number): void;
  /** passo fixo de simulação (dt em segundos simulados) */
  update?(dt: number, ctx: SimContext<W>): void;
}

export const STEP_S = 10;

export class Engine<W> {
  readonly bus = new EventBus<SimEvents>();
  readonly clock: GameClock;
  readonly rng: Rng;
  readonly ctx: SimContext<W>;
  private systems: System<W>[] = [];
  private acc = 0;
  /** tempo (ms) gasto por system no último segundo — perfil simples */
  readonly profile: Record<string, number> = {};
  private lastMin = -1; private lastHour = -1; private lastDay = -1;

  constructor(world: W, seed = 1, startHour = 5.5) {
    this.clock = new GameClock(startHour);
    this.rng = makeRng(seed);
    this.ctx = { world, bus: this.bus, clock: this.clock, rng: this.rng };
    this.lastDay = this.clock.day; this.lastHour = Math.floor(this.clock.hour); this.lastMin = this.clock.minuteOfDay;
  }
  register(s: System<W>): this { this.systems.push(s); this.profile[s.name] = 0; return this; }
  init() { for (const s of this.systems) s.init?.(this.ctx); }
  get(name: string) { return this.systems.find((s) => s.name === name); }

  /** realinha detectores de virada (minuto/hora/dia) após alterar o relógio (carregar jogo) */
  resync() { this.lastDay = this.clock.day; this.lastHour = Math.floor(this.clock.hour); this.lastMin = this.clock.minuteOfDay; this.acc = 0; }

  /** segundos simulados já decorridos desde o último passo (0..10) — só para o render extrapolar posições */
  get lead() { return Math.min(this.acc, STEP_S); }

  setSpeed(speed: number) { this.clock.speed = speed; this.clock.paused = speed === 0; this.bus.emit('speed', { speed }); }

  /** avança por tempo real `realDt` (s) respeitando orçamento de CPU (ms). Retorna passos executados. */
  advance(realDt: number, budgetMs = 12): number {
    if (this.clock.paused) return 0;
    this.acc += Math.min(realDt, 0.25) * this.clock.speed;
    const t0 = performance.now();
    let n = 0;
    while (this.acc >= STEP_S) {
      this.step(STEP_S);
      this.acc -= STEP_S;
      n++;
      if (performance.now() - t0 > budgetMs) { this.acc = Math.min(this.acc, STEP_S * 4); break; } // descarta atraso: sim "desacelera" em vez de travar a UI
    }
    if (!n) for (const s of this.systems) s.prepare?.(2);
    return n;
  }

  /** passa o tempo o mais rápido possível, por `budgetMs`, sem passar de `until` (s). Mesma simulação, sem saltos. */
  burn(budgetMs: number, until: number) {
    this.acc = 0; const t0 = performance.now();
    while (!this.clock.paused && this.clock.t < until && performance.now() - t0 < budgetMs) this.step(STEP_S);
  }

  step(dt: number) {
    const { clock, bus } = this;
    for (const s of this.systems) s.prepare?.(Infinity);
    for (const s of this.systems) {
      if (!s.update) continue;
      const t = performance.now();
      s.update(dt, this.ctx);
      this.profile[s.name] += performance.now() - t;
    }
    clock.t += dt;
    bus.emit('step', { simTime: clock.t, dt });
    const m = clock.minuteOfDay, h = Math.floor(clock.hour), d = clock.day;
    if (d !== this.lastDay) { this.lastDay = d; this.lastHour = -1; this.lastMin = -1; bus.emit('day', { day: d, weekday: clock.weekday }); if (d % 30 === 0) bus.emit('month', { month: d / 30 }); }
    if (h !== this.lastHour) { this.lastHour = h; bus.emit('hour', { simTime: clock.t, hour: h, day: d }); }
    if (m !== this.lastMin) { this.lastMin = m; bus.emit('minute', { simTime: clock.t, minuteOfDay: m, day: d }); }
  }
}
