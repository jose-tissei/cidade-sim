import { beforeAll, describe, expect, it } from 'vitest';
import { loadCityFs } from '../scripts/node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { JunctionPreview } from '../src/trafego/previa.ts';
import { sidesOf } from '../src/render/state.ts';
import { LESSONS } from '../src/mandato/scenarios.ts';

let w: ReturnType<typeof createSimulation>['world'];
beforeAll(async () => { w = createSimulation(await loadCityFs(), { scale: 40, scenario: 'mandato' }).world; });
const open = (node: number) => { const ns = [...w.traffic.nodes.nodesAt(node)], S = sidesOf(w, ns), s = w.mandate.peaks.worst(ns)!; return { ns, S, p: new JunctionPreview(w, ns, S.flatMap((z) => z.edges), s) }; };
const run = (p: JunctionPreview, s: number) => { for (let t = 0; t < s; t += 0.5) p.advance(0.5); };

describe('prévia do pico no cruzamento', () => {
  it('há movimento de referência para toda lição de trânsito antes da primeira manhã', () => { for (const L of Object.values(LESSONS)) if (L.node) expect(w.mandate.peaks.worst(w.traffic.nodes.nodesAt(L.node))).not.toBeNull(); });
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
