import { beforeAll, describe, expect, it } from 'vitest';
import { loadCityFs } from '../scripts/node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';
import { effect, mean, near, probe, spread, traits, verdict } from '../src/trafego/previsao.ts';
import { emptyFlow, typicalPeak } from '../src/mandato/traffic-log.ts';
import { sidesOf } from '../src/render/state.ts';
import { bairroAt, inBairro } from '../src/render/labels.ts';
import { callText } from '../src/render/call-text.ts';
import { LESSONS, type Lesson } from '../src/mandato/scenarios.ts';

type Sim = ReturnType<typeof createSimulation>; let city: Awaited<ReturnType<typeof loadCityFs>>, s: Sim, iv: Interventions;
beforeAll(async () => { city = await loadCityFs(); s = createSimulation(city, { scale: 40, seed: 3, scenario: 'mandato' }); iv = new Interventions(s.engine); });
const base = (n: number) => { const w = s.world, ns = [...w.traffic.nodes.nodesAt(n)], S = sidesOf(w, ns), E = S.flatMap((z) => z.edges), d = w.mandate.log.reference(ns)!; return { ns, S, E, p: probe(w, E, Array.from({ length: 9 }, (_, i) => d.frame(7 * 3600 + i * 900, emptyFlow(w.graph.nE)))) }; };

describe('previsão: melhorou ou piorou', () => {
  it('sem mudança, nada muda', () => { const { p, E } = base(LESSONS.verde.node!), m = mean(p, effect(s.world, p), E); expect(m.was).toBeGreaterThan(1); expect(m.now).toBeCloseTo(m.was, 1); expect(verdict(m)).toBe(0); });
  it('tirar verde de um lado piora esse lado e melhora o outro', () => {
    const n = LESSONS.verde.node!, { p, S } = base(n), N = s.world.traffic.nodes, g0 = N.mainGreen(N.at[n]), was = N.manual[N.at[n]] ? g0 : null; s.world.traffic.setGreen(n, g0 + 20); const F = effect(s.world, p), a = mean(p, F, S[0].edges), b = mean(p, F, S[1].edges); s.world.traffic.setGreen(n, was);
    expect(a.now).toBeLessThan(a.was); expect(b.now).toBeGreaterThan(b.was);
  });
  it('resume a obra: para quem foi a vez do sinal, e se abriu faixa', () => {
    // fase 0 cai de 20 para 10 s (ln 2) e fase 1 dobra de 5 para 10 s: a vez passou para a fase 0 em 2·ln 2 = 1,386
    const q = [[100, 100], [100, 100]]; const a = traits([20, 5], [10, 10], q, [0, 1], [2, 2], [2, 2]); expect(a[0]).toBeCloseTo(1.386, 2); expect(a[1]).toBe(0); expect(a[2]).toBe(0);
    const b = traits([10, 10], [20, 5], q, [0, 1], [2, 2], [3, 2]); expect(b[0]).toBe(0); expect(b[1]).toBeCloseTo(1.386, 2); expect(b[2]).toBe(1);
  });
  it('mudança grande de sinal: a previsão fica a até 15% do que a cidade simulada mostrou', () => {
    // Praça Rocha Pombo com 25 s para a via A: 10,6 a 12,3 s em seis manhãs, contra 13,4 a 14,6 s antes (scripts/validar-obras-juntas.ts, 3 sementes)
    const n = 742, { p, E } = base(n), N = s.world.traffic.nodes; expect(N.manual[N.at[n]]).toBeFalsy(); s.world.traffic.setGreen(n, 25); const m = mean(p, effect(s.world, p), E); s.world.traffic.setGreen(n, null); const r = m.now / m.was;
    expect(r).toBeGreaterThan(0.79 * 0.85); expect(r).toBeLessThan(0.79 * 1.15); // 11,2 ÷ 14,1
  });
  it('perto da meta, o painel não diz que não chega', () => {
    // previsto e meta vistos na quarta partida às cegas: o painel negou a meta nas três, e as três chegaram (9,8, 5,7 e 3,5 s)
    for (const [now, goal] of [[13, 11.3], [7.5, 7], [4.9, 4.8]]) expect(near(now, goal)).toBe(true);
    expect(near(14.5, 11.3)).toBe(false); expect(near(11, 11.3)).toBe(false); // longe demais; já na meta
  });
  it('semáforo novo: a previsão é uma faixa e contém o que a cidade simulada mostrou na lição', () => {
    // 14,0 a 23,8 s: manhãs medidas com o semáforo instalado, em 3 sementes (scripts/validar-semaforo-novo.ts); antes, 37 a 42 s
    const n = LESSONS.instalar.node!, { ns, p, E } = base(n); expect(spread(s.world, p)).toBeNull(); s.world.traffic.setSignal(ns, true); const m = mean(p, effect(s.world, p), E).now, z = spread(s.world, p)!; s.world.traffic.setSignal(ns, false);
    expect(z).not.toBeNull(); expect(m * z[0]).toBeLessThan(14); expect(m * z[1]).toBeGreaterThan(20); expect(m).toBeGreaterThan(12); expect(m).toBeLessThan(24);
  });
  it('a lição das cores tem um retrato do pico com ruas cheias e ruas livres', async () => {
    const g = s.world.graph, r = (await typicalPeak(g.nE))!; expect(r.t).toBe(7.5 * 3600); let slow = 0, free = 0; for (let e = 0; e < g.nE; e++) if (g.eCls[e] <= 4 && /^Avenida/.test(g.name(g.eLink[e])) && g.eLen[e] >= 70) { if (r.flow.jam[e] > 0.5 && r.flow.inflow[e] >= 300) slow++; if (r.flow.jam[e] < 0.1) free++; }
    expect(slow).toBeGreaterThanOrEqual(5); // avenidas com nome, cheias de carros, para tocar
    expect(free).toBeGreaterThan(slow); expect(await typicalPeak(g.nE + 1)).toBeNull();
  });
  it('diferença que ninguém nota não é melhora nem piora', () => { expect(verdict({ was: 30, now: 29 })).toBe(0); expect(verdict({ was: 30, now: 25 })).toBe(-1); expect(verdict({ was: 30, now: 40 })).toBe(1); });
});

describe('voltar como estava', () => {
  it('desfaz várias mudanças de uma vez, mesmo dias depois, e devolve o dinheiro do pedido aberto', () => {
    const w = s.world, g = w.graph, n = LESSONS.faixas.node!, ns = [...w.traffic.nodes.nodesAt(n)], l = LESSONS.faixas.link!, e = g.linkFwd[l], lanes = g.eLanes[e], o = iv.remember(ns, [l]), b = w.econ.budget.balance; iv.blocked = {}; expect(iv.changed(o)).toBe(false);
    const r = iv.setLanes(l, lanes + 1); expect(r.ok).toBe(true); o.cost += (r as { cost: number }).cost; expect(iv.changed(o)).toBe(true); expect(w.econ.budget.balance).toBeLessThan(b);
    expect(iv.refund(o)).toBeGreaterThan(0); iv.revert(o); expect(g.eLanes[e]).toBe(lanes); expect(w.econ.budget.balance).toBeCloseTo(b); expect(iv.origin(ns)).toBeUndefined();
  });
  it('volta o semáforo e o verde originais', () => {
    const w = s.world, N = w.traffic.nodes, n = LESSONS.verde.node!, ns = [...N.nodesAt(n)], G = N.mainGreen(N.at[n]), o = iv.remember(ns, []); iv.setGreen(n, G + 25); expect(iv.changed(o)).toBe(true); iv.revert(o); expect(N.mainGreen(N.at[n])).toBeCloseTo(G, 0);
  });
});

describe('o jogo não entrega a resposta', () => {
  it('pedido e dicas de trânsito não dizem quantos segundos ou faixas usar', () => {
    const w = s.world, one = w.mandate.s.calls[0], ls = Object.keys(LESSONS) as Lesson[]; let n = 0;
    for (const l of ls) { const L = LESSONS[l]; if (!L.node) continue; n++; const t = callText(w, { ...one, kind: 'transito', lesson: l, nodes: [...w.traffic.nodes.nodesAt(L.node)], link: L.link, base: 30, goal: 20 }); expect(t.hints.length).toBe(3); expect(t.hints.join(' ')).not.toMatch(/[0-9]/); expect(t.title).not.toMatch(/semáforo novo|mais uma faixa|mais tempo/i); }
    expect(n).toBe(3);
  });
  it('a escola mostra quem mudaria antes de construir', () => {
    const w = s.world, F = w.city.facilities, A = w.agents; let f = 0; for (let i = 0; i < F.x.length; i++) if (F.type[i] === 0 && A.schoolExcess(i) > A.schoolExcess(f)) f = i;
    const near = A.wouldMove(F.x[f] + 50, F.y[f], 600, f), far = A.wouldMove(F.x[f] + 30_000, F.y[f], 600, f); expect(near.mine).toBeGreaterThan(0); expect(near.mine).toBeLessThanOrEqual(near.all); expect(near.all).toBeLessThanOrEqual(600); expect(near.homes.length).toBeGreaterThan(0); expect(far.mine).toBe(0);
  });
});

describe('bairros e lugares', () => {
  it('todo contorno tem nome, área e contém algum ponto; o de fora não pertence a nenhum', () => {
    const P = city.places!; expect(P.name.length).toBeGreaterThan(300); expect(P.name.every((n) => n.trim().length > 2)).toBe(true); expect(P.km2.every((a) => a > 0)).toBe(true); expect(bairroAt(P, 90_000, 90_000)).toBe(-1);
    const g = s.world.graph; let hit = 0; for (let n = 0; n < g.nN; n += 40) { const b = bairroAt(P, g.nodeX[n], g.nodeY[n]); if (b >= 0) { hit++; expect(inBairro(P, b, g.nodeX[n], g.nodeY[n])).toBe(true); } } expect(hit).toBeGreaterThan(50);
  });
});
