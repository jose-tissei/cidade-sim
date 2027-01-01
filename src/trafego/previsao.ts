import type { World } from '../sim/world.ts';
import { CLUSTER_M, CYCLE_S, gapCapacity, LOST, MIN_GREEN } from './intersections.ts';
import { RETIME_S, satOf } from './traffic-system.ts';
import FIX from './ajuste.json';

/** O movimento gravado de um pico (7h às 9h) nas chegadas de um cruzamento, e a espera real de cada uma: a base fixa para comparar controles com os MESMOS carros. Vai no jogo salvo. */
export interface Probe {
  /** arestas que chegam; carros por hora de 15 em 15 min; espera média gravada (s) */
  e: number[]; q: number[][]; w: number[];
  /** espera que a conta abaixo dá para o controle daquele momento */
  f: number[];
  /** chegadas que já tinham semáforo */
  s?: boolean[];
  /** faixas em cada chegada naquele momento; nó que identifica o cruzamento na tabela de ajuste */
  l?: number[]; n?: number;
}
const dir = (g: World['graph'], e: number) => Math.atan2(g.nodeY[g.eTo[e]] - g.nodeY[g.eFrom[e]], g.nodeX[g.eTo[e]] - g.nodeX[g.eFrom[e]]);
/** parcela do aumento de espera que aparece mesmo: o resto some porque motoristas mudam de caminho. Ajustado com scripts/validar-previsao.ts (1.212 obras simuladas) */
const WORSE = 0.6;
const DT = 15, SLOT = 900;

/**
 * Espera média (s por carro) em cada chegada, com o controle de AGORA (verde, semáforo, faixas) e o movimento gravado. É a conta da simulação
 * da cidade (mesma capacidade por verde, brecha e faixa) sem sorteio: fila = o que chega menos o que cabe sair. Não vê a fila de outro cruzamento.
 */
export function delays(w: World, e: number[], q: number[][]): number[] {
  const g = w.graph, N = w.traffic.nodes, flow = new Float32Array(g.nE), n = q[0]?.length ?? 0, Q = e.map(() => 0), lost = e.map(() => 0), came = e.map(() => 0), T = CYCLE_S - 2 * LOST;
  const S = [...new Set(e.map((x) => N.sig[x]).filter((s) => s >= 0 && N.phases(s) === 2 && !N.manual[s]))], G0 = new Map<number, number>();
  /** verde automático: reparte pela demanda, como na cidade */
  const share = (s: number) => { const y = [0.02, 0.02]; e.forEach((x, k) => { if (N.sig[x] === s) y[N.phase[x]] = Math.max(y[N.phase[x]], (flow[x] / 3600 + Q[k] / 600) / (satOf(g.eCls[x]) * g.carLanes(x))); }); return Math.max(MIN_GREEN, Math.min(T - MIN_GREEN, (T * y[0]) / (y[0] + y[1]))); };
  // onde cada chegada cede a vez: na própria esquina e nos trechos curtos logo depois (canteiro de avenida dupla), que não aparecem como chegada
  const cede = e.map((x) => { const L: number[] = []; let c = x; for (let i = 0; i < 4; i++) { if (N.sig[c] >= 0) break; if (!N.inner[c] && N.yields(c)) L.push(c); const m = g.eTo[c]; let b = -1, bs = 0.7; for (let j = g.outStart[m]; j < g.outStart[m + 1]; j++) { const y = g.outEdges[j], v = Math.cos(dir(g, y) - dir(g, c)); if (g.eLink[y] !== g.eLink[c] && g.eLen[y] <= CLUSTER_M * 1.5 && v > bs) { bs = v; b = y; } } if (b < 0 || e.includes(b)) break; c = b; } return L; });
  for (let t = 0; t < (n - 1) * SLOT; t += DT) {
    const i = Math.floor(t / SLOT), f = (t % SLOT) / SLOT; e.forEach((x, k) => { flow[x] = q[k][i] * (1 - f) + q[k][i + 1] * f; });
    if (t % RETIME_S === 0) for (const s of S) { const want = share(s), was = G0.get(s) ?? want; G0.set(s, was + Math.max(-6, Math.min(6, want - was))); }
    e.forEach((x, k) => {
      const lanes = g.carLanes(x), sat = satOf(g.eCls[x]) * lanes, s = N.sig[x], own = G0.get(s); let a = flow[x] / 3600; let cap = sat, red = 0.5;
      if (N.sig[x] >= 0) { const G = own === undefined ? N.green(x) : N.phase[x] ? T - own : own, r = CYCLE_S - G; cap = (sat * G) / CYCLE_S; red = (r * r) / (2 * CYCLE_S * (1 - Math.min(0.9, Math.min(a, cap) / sat))); }
      else if (cede[k].length) { for (const y of cede[k]) cap = Math.min(cap, gapCapacity(N.conflicting(y, flow)) * Math.min(2, g.carLanes(y))); const u = Math.min(0.9, a / cap); red = Math.min(20, 1 / cap) + (u * u) / (2 * (1 - u) * cap); }
      a *= Math.min(1, Math.exp((20 - Q[k] / cap - red) / 30)); // espera longa faz parte dos motoristas desviar
      const q1 = Math.max(0, Q[k] + (a - cap) * DT); lost[k] += ((Q[k] + q1) / 2) * DT + red * a * DT; came[k] += a * DT; Q[k] = q1;
    });
  }
  return e.map((_, k) => (came[k] > 0 ? lost[k] / came[k] : 0));
}
/** guarda a base de comparação com o controle de agora; `flowAt`/`waitAt`: o que foi gravado na hora t */
export function probe(w: World, edges: number[], frames: { inflow: ArrayLike<number>; wait: ArrayLike<number> }[]): Probe {
  const q = edges.map((e) => frames.map((f) => Math.round(f.inflow[e]))), W = edges.map((e) => { let a = 0, b = 0; for (const f of frames) { a += f.wait[e] * f.inflow[e]; b += f.inflow[e]; } return b > 0 ? a / b : 0; });
  return { e: [...edges], q, w: W.map((v) => +v.toFixed(2)), f: delays(w, edges, q).map((v) => +v.toFixed(2)), s: edges.map((e) => w.traffic.nodes.sig[e] >= 0), l: edges.map((e) => w.graph.carLanes(e)), n: known(w, edges) };
}
/** O que a obra mudou, em três números: quanto a vez passou para a via da fase 0, quanto para a da fase 1 (em log da espera que a conta dá), e se abriu ou fechou faixa. */
export function traits(before: number[], after: number[], q: number[][], phase: number[], lanes0: number[], lanes1: number[]): [number, number, number] {
  const d = [0, 0], m = [0, 0]; phase.forEach((h, k) => { if (h < 0) return; const n = q[k].reduce((a, b) => a + b, 0) + 1; d[h] += n * Math.log(Math.max(0.1, before[k]) / Math.max(0.1, after[k])); m[h] += n; });
  const x = Math.max(-2.5, Math.min(2.5, (m[0] ? d[0] / m[0] : 0) - (m[1] ? d[1] / m[1] : 0))), L = lanes1.reduce((a, v, k) => a + Math.sign(v - lanes0[k]), 0); return [Math.max(x, 0), Math.max(-x, 0), Math.sign(L)];
}
const TABLE = FIX as unknown as Record<string, [number, number, number]>;
const known = (w: World, edges: number[]) => { for (const e of edges) for (const n of w.traffic.nodes.nodesAt(w.graph.eTo[e])) if (TABLE[n]) return n; return undefined; };
/**
 * A conta erra sempre do mesmo jeito em certos cruzamentos: uns têm rua paralela por onde os motoristas fogem, outros recebem a fila do vizinho.
 * `ajuste.json` guarda quanto, medido com obras simuladas em cada um (scripts/coletar-previsao.ts e ajustar-previsao.ts). Fora da tabela, vale 1.
 */
function local(w: World, p: Probe, f: number[]): number {
  const c = p.n === undefined ? undefined : TABLE[p.n], N = w.traffic.nodes; if (!c || !p.l || p.s?.some((s, k) => s !== (N.sig[p.e[k]] >= 0))) return 1;
  const x = traits(p.f, f, p.q, p.e.map((e) => (N.sig[e] >= 0 ? N.phase[e] : -1)), p.l, p.e.map((e) => w.graph.carLanes(e))); return Math.exp(Math.max(-0.7, Math.min(0.7, x[0] * c[0] + x[1] * c[1] + x[2] * c[2])));
}
export interface Effect { was: number; now: number }
/** espera [antes, agora] por chegada: parte da espera real e aplica a mudança que a conta prevê */
export function effect(w: World, p: Probe): Effect[] {
  const f = delays(w, p.e, p.q), E = p.e.map((_, k) => ({ was: p.w[k], now: f[k] < p.f[k] ? p.w[k] * (f[k] / Math.max(0.1, p.f[k])) : p.w[k] + (f[k] - p.f[k]) * WORSE }));
  if (!fresh(w, p)) { const c = local(w, p, f); return c === 1 ? E : E.map((x) => ({ was: x.was, now: x.now * c })); }
  // semáforo novo: a espera por uma brecha acaba, então a espera antiga diz pouco. Vale mais a conta do sinal em si, com a outra como apoio.
  const A = mean(p, p.e.map((_, k) => ({ was: 0, now: f[k] })), p.e).now, B = mean(p, E, p.e).now, V = E.map((x, k) => ({ was: x.was, now: Math.sqrt(Math.max(0.1, f[k]) * Math.max(0.1, x.now)) })), m = mean(p, V, p.e).now;
  const r = m > 0 ? (NEW.k * Math.max(0.5, A) ** NEW.a * Math.max(0.5, B) ** NEW.b) / m : 1; return V.map((x) => ({ was: x.was, now: x.now * r }));
}
/** Semáforo novo, ajustado com scripts/validar-semaforo-novo.ts: 132 instalações simuladas em 3 sementes, conferido em cruzamentos fora do ajuste. */
const NEW = { k: 1.7, a: 0.317, b: 0.421 };
/** Em 8 de cada 10 manhãs simuladas, a espera real ficou entre estas parcelas da prevista: semáforo novo onde já se esperava 8 s ou mais (validar-semaforo-novo.ts) e semáforo retirado (validar-previsao.ts). */
const SPREAD = { on: [0.6, 1.8], off: [0.44, 2] } as const;
/** faixa em volta da previsão quando o cruzamento ganhou ou perdeu o semáforo; null = a previsão erra pouco (cerca de 20%) e basta um número */
export function spread(w: World, p: Probe): readonly [number, number] | null { return fresh(w, p) ? SPREAD.on : p.s && p.e.some((e, k) => p.s![k] && w.traffic.nodes.sig[e] < 0) ? SPREAD.off : null; }
/** Sem semáforo novo, a previsão também erra (80% das vezes, a espera real fica entre 0,86 e 1,17 da prevista). Até esta distância da meta, ainda há chance real de chegar: scripts/validar-obras-juntas.ts */
export const near = (now: number, goal: number) => now > goal && now * 0.85 <= goal;
/** o semáforo daqui é novo? */
export const fresh = (w: World, p: Probe) => !!p.s && p.e.some((e, k) => !p.s![k] && w.traffic.nodes.sig[e] >= 0);
/** média por carro num conjunto de chegadas */
export function mean(p: Probe, E: Effect[], edges: number[]): Effect {
  let a = 0, b = 0, n = 0; p.e.forEach((e, k) => { if (!edges.includes(e)) return; const c = p.q[k].reduce((x, y) => x + y, 0); a += E[k].was * c; b += E[k].now * c; n += c; }); return n ? { was: a / n, now: b / n } : { was: 0, now: 0 };
}
/** espera prevista no cruzamento e em cada via, na escala da espera medida no chamado (`base`), com o controle de agora. `k` = essa escala */
export function outlook(w: World, p: Probe, sides: number[][], base?: number) {
  const E = effect(w, p), all = mean(p, E, p.e), k = base !== undefined && all.was > 0 ? base / all.was : 1, x = (m: Effect): Effect => ({ was: m.was * k, now: m.now * k }); return { all: x(all), sides: sides.map((e) => x(mean(p, E, e))) };
}
/** diferença que o jogador perceberia: menos de meio segundo ou de 6% é a mesma coisa */
export const verdict = (x: Effect): -1 | 0 | 1 => { const d = x.now - x.was; return Math.abs(d) < Math.max(0.5, x.was * 0.06) ? 0 : d < 0 ? -1 : 1; };
