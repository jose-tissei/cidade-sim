import { beforeAll, describe, expect, it } from 'vitest';
import { loadCityFs } from '../scripts/node-city.ts';
import { createSimulation, type Simulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';
import { baselineOf, restore, serialize } from '../src/persistencia/save.ts';
import { LESSONS } from '../src/mandato/scenarios.ts';
import { describe as say, diaryOf, morning, note, setupOf, type Diary, type Setup } from '../src/mandato/diary.ts';

const at = (green: number, auto = false, lanes: Setup['lanes'] = []): Setup => ({ light: true, green, auto, lanes });
const H = 3600, move = (t: number, title = 'x') => ({ kind: 'mudou' as const, t, title, cost: 0 });
describe('histórico de mudanças', () => {
  it('diz o que mudou em cada via', () => {
    expect(say(at(15), at(20), 80)).toBe('Sinal: A 15 → 20 s, B 65 → 60 s'); expect(say(at(40), at(40, true), 80)).toBe('Sinal no automático'); expect(say(at(40), at(40), 80)).toBe('');
    expect(say(at(40, false, [[7, 2, 'Rua X'], [8, 2, 'Rua X']]), at(40, false, [[7, 3, 'Rua X'], [8, 3, 'Rua X']]), 80)).toBe('Rua X: 2 → 3 faixas por sentido');
    expect(say({ light: false, green: 0, auto: false, lanes: [] }, at(40, true), 80)).toBe('Instalou semáforo');
  });
  it('a manhã só mede mudança feita antes do pico, uma vez; com pedido aberto, todas as manhãs', () => {
    const L: Diary[] = []; note(L, [1, 2], ['A'], move(6 * H)); note(L, [9], ['C'], move(8 * H)); morning(L, 9 * H, 7 * H, [], () => 12); expect(diaryOf(L, [2])!.entries.at(-1)).toEqual({ kind: 'manha', t: 9 * H, real: 12 }); expect(diaryOf(L, [9])!.entries.length).toBe(1);
    morning(L, 33 * H, 31 * H, [], () => 14); expect(diaryOf(L, [1])!.entries.length).toBe(2); expect(diaryOf(L, [9])!.entries.length).toBe(2); morning(L, 57 * H, 55 * H, [{ nodes: [2, 3] }], (n) => n.length * 10); expect(diaryOf(L, [1])!.entries.at(-1)).toMatchObject({ real: 20 }); expect(diaryOf(L, [9])!.entries.length).toBe(2);
  });
  let s: Simulation; let city: Awaited<ReturnType<typeof loadCityFs>>; beforeAll(async () => { city = await loadCityFs(); s = createSimulation(city, { scale: 40, scenario: 'mandato' }); });
  it('lê o controle da rua de verdade e vai no jogo salvo', () => {
    const w = s.world, ns = [...w.traffic.nodes.nodesAt(LESSONS.verde.node!)], iv = new Interventions(s.engine), b = baselineOf(s); iv.setGreen(ns[0], 30); const a = setupOf(w, ns, []); iv.setGreen(ns[0], 45);
    const t = say(a, setupOf(w, ns, []), 80); expect(t).toBe('Sinal: A 30 → 45 s, B 50 → 35 s'); note(w.mandate.s.diary, ns, ['A', 'B'], { ...move(100, t), was: { all: 30, sides: [50, 3] }, now: { all: 16, sides: [20, 10] } });
    const file = JSON.parse(JSON.stringify(serialize(s, b, b.facilities, b.lines))), s2 = createSimulation(city, { scale: 40, scenario: 'mandato' }); restore(s2, file); expect(diaryOf(s2.world.mandate.s.diary, ns)!.entries[0]).toMatchObject({ title: t, was: { all: 30 }, now: { sides: [20, 10] } });
  });
});
