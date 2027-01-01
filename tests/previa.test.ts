import { beforeAll, describe, expect, it } from 'vitest';
import { loadCityFs } from '../scripts/node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { JunctionPreview } from '../src/trafego/previa.ts';
import { sidesOf } from '../src/render/state.ts';
import { emptyFlow, problems, TrafficLog } from '../src/mandato/traffic-log.ts';
import { Replay } from '../src/render/replay.ts';
import { LESSONS } from '../src/mandato/scenarios.ts';

let w: ReturnType<typeof createSimulation>['world'];
beforeAll(async () => { w = createSimulation(await loadCityFs(), { scale: 40, scenario: 'mandato' }).world; });
const open = (node: number) => { const ns = [...w.traffic.nodes.nodesAt(node)], S = sidesOf(w, ns), E = S.flatMap((z) => z.edges), d = w.mandate.log.reference(ns)!, v = d.series(E), at = d.time(v.indexOf(Math.max(...v))); return { ns, S, p: new JunctionPreview(w, ns, E, d.frame(at, emptyFlow(w.graph.nE)), at) }; };
const run = (p: JunctionPreview, s: number) => { for (let t = 0; t < s; t += 0.5) p.advance(0.5); };

describe('prévia do pico no cruzamento', () => {
  it('há movimento de referência para toda lição de trânsito antes da primeira manhã', () => { for (const L of Object.values(LESSONS)) if (L.node) expect(w.mandate.log.reference(w.traffic.nodes.nodesAt(L.node))).not.toBeNull(); });
  it('dar verde à via A diminui a fila de A e aumenta a de B', () => {
    const { S, p } = open(LESSONS.verde.node!), a0 = p.queue(S[0].edges), b0 = p.queue(S[1].edges); expect(a0).toBeGreaterThan(8);
    w.traffic.setGreen(LESSONS.verde.node!, 60); run(p, 360); expect(p.queue(S[0].edges)).toBeLessThan(a0 * 0.6); expect(p.queue(S[1].edges)).toBeGreaterThan(b0); w.traffic.setGreen(LESSONS.verde.node!, 15);
  });
  it('o semáforo novo desfaz a fila da rua que cede, e a prévia não mexe na cidade', () => {
    const n = LESSONS.instalar.node!, { ns, S, p } = open(n), q0 = p.queue(S[1].edges), t = w.clock.t, m = w.traffic.active.length; expect(q0).toBeGreaterThan(20);
    w.traffic.setSignal(ns, true); run(p, 360); expect(p.queue(S[1].edges)).toBeLessThan(q0 / 3); expect([w.clock.t, w.traffic.active.length]).toEqual([t, m]); w.traffic.setSignal(ns, false);
  });
  it('ninguém passa do fim do trajeto nem ocupa o lugar do carro da frente', () => {
    const { p } = open(LESSONS.faixas.node!); run(p, 60); const by = new Map<string, number[]>(); let n = 0;
    p.forEach((P, i, d, c) => { n++; expect(d).toBeLessThanOrEqual(w.graph.eLen[P[i]] + 0.01); if (c.v < 0.1) { const k = `${P[0]}|${c.lane}`; by.set(k, [...(by.get(k) ?? []), c.s]); } });
    expect(n).toBeGreaterThan(10); for (const L of by.values()) for (let i = 1; i < L.length; i++) expect(L[i - 1] - L[i]).toBeGreaterThan(6.5);
  });
});

describe('gravação do trânsito e replay', () => {
  it('acha os trechos ruins do dia, do pior para o menos ruim, com folga dos dois lados', () => {
    expect(problems([0, 1, 9, 12, 8, 1, 0, 0, 0, 7, 1, 0], 4)).toEqual([[1, 5], [8, 10]]); expect(problems([0, 1, 2, 1], 4)).toEqual([]);
  });
  it('grava um retrato a cada 15 min, guarda 4 dias e devolve o que foi medido', () => {
    const L = new TrafficLog(w), T = w.traffic, e = 100, q0 = T.inflow[e], t0 = T.wait[e];
    for (let d = 0; d < 6; d++) for (let m = 0; m < 1440; m++) { if (m === 420) { T.inflow[e] = 800; T.wait[e] = 60; } if (m === 435) { T.inflow[e] = 400; T.wait[e] = 20; } L.minute(d, m); }
    T.inflow[e] = q0; T.wait[e] = t0; expect(L.days.map((d) => d.day)).toEqual([5, 4, 3, 2]); const d = L.days[0], f = emptyFlow(w.graph.nE); expect(d.slices.length).toBe(69); expect([d.t0, d.end]).toEqual([5 * 3600, 22 * 3600]);
    d.frame(7 * 3600, f); expect(Math.abs(f.inflow[e] - 800)).toBeLessThan(20); expect(Math.abs(f.wait[e] - 60)).toBeLessThan(2); d.frame(7 * 3600 + 450, f); expect(Math.abs(f.inflow[e] - 600)).toBeLessThan(20);
  });
  it('o replay repete o trecho pior, sem mexer na cidade', () => {
    const ns = [...w.traffic.nodes.nodesAt(LESSONS.verde.node!)], R = new Replay(w, w.mandate.log.tapes(ns), ns, sidesOf(w, ns).flatMap((z) => z.edges), true), t = w.clock.t;
    expect(R.tape.ref).toBe(true); expect(R.from).toBeGreaterThanOrEqual(6 * 3600); expect(R.to).toBeLessThanOrEqual(10 * 3600); R.speed = 300; let back = false, last = R.t;
    expect(R.to - R.from).toBeLessThan(4 * 3600); for (let i = 0; i < 1200; i++) { R.advance(0.05); expect(R.t).toBeGreaterThanOrEqual(R.from); expect(R.t).toBeLessThanOrEqual(R.to); if (R.t < last) back = true; last = R.t; } expect(back).toBe(true); expect(w.clock.t).toBe(t);
  });
  it('ao arrastar a linha do tempo, os carros do cruzamento passam para a hora mostrada', async () => {
    const ns = [...w.traffic.nodes.nodesAt(LESSONS.verde.node!)], R = new Replay(w, w.mandate.log.tapes(ns), ns, sidesOf(w, ns).flatMap((z) => z.edges), true), cars = () => { let n = 0; R.preview!.forEach(() => n++); return n; };
    R.open(0, -1); const calm = cars(), top = R.tape.time(R.series.indexOf(Math.max(...R.series)));
    R.seek(top, true); await new Promise((r) => setTimeout(r, 700)); R.settle(); expect(Math.abs(R.preview!.t - top)).toBeLessThan(1); expect(cars()).toBeGreaterThan(calm);
  });
});
