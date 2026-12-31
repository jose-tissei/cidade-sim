import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { loadCityFs } from '../scripts/node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';
import { serialize, restore, baselineOf } from '../src/persistencia/save.ts';
import { FISCAL } from '../src/economia/params.ts';
import { RULES } from '../src/mandato/mandate-system.ts';
import { SCENARIOS } from '../src/mandato/scenarios.ts';
import { sidesOf } from '../src/render/state.ts';
import { callText } from '../src/render/call-text.ts';
import BASE from '../src/mandato/base.json';

const has = existsSync('public/data/meta.json');
describe.skipIf(!has)('regras honestas', { timeout: 60_000 }, async () => {
  const city = await loadCityFs();
  const mk = (scenario = 'livre') => { const s = createSimulation(city, { scale: 24, seed: 3, scenario }); return { ...s, w: s.world, iv: new Interventions(s.engine) }; };
  const midnight = (s: ReturnType<typeof mk>) => { const d = s.engine.clock.day; s.engine.clock.t = (d + 1) * 86400 - 20; while (s.engine.clock.day === d) s.engine.step(10); };

  it('a cidade carregada não é alterada pela partida (não duplica unidades)', () => {
    const n = city.facilities.x.length, a = mk(); a.iv.addFacility(0, 0, 0); expect(a.w.city.facilities.x.length).toBe(n + 1); expect(city.facilities.x.length).toBe(n);
  });
  it('construir compra o terreno, leva dias de obra, sobrevive ao salvar e devolve tudo ao desfazer', () => {
    const s = mk(), F = s.w.city.facilities, n = F.x.length, b = s.w.econ.budget.balance, cost = FISCAL.facilityBuild[1] + 700_000, plot = { land: 700_000, site: { x: 0, y: 0, nx: 0, ny: 1, w: 32, d: 27 } };
    const r = s.iv.build(1, 0, 0, plot as any); expect(r.ok).toBe(true); expect(b - s.w.econ.budget.balance).toBe(cost); expect(F.x.length).toBe(n); expect(s.w.services.projects.length).toBe(1);
    s.iv.undo(); expect(s.w.econ.budget.balance).toBe(b); expect(s.w.services.projects.length).toBe(0);
    s.iv.build(1, 0, 0, plot as any); const t = mk(), base = baselineOf(t); restore(t, JSON.parse(JSON.stringify(serialize(s, base, base.facilities, base.lines)))); expect(t.w.services.projects.length).toBe(1); expect(t.w.services.projects[0].site).toMatchObject({ w: 32, d: 27 });
    const ready = t.w.services.projects[0].ready; expect(ready - s.engine.clock.t).toBe(FISCAL.facilityDays[1] * 86400); t.engine.clock.t = ready - 20; for (let i = 0; i < 12; i++) t.engine.step(10); expect(t.w.services.projects.length).toBe(0); expect(t.w.city.facilities.x.length).toBe(n + 1);
  });
  it('resolver um pedido não põe dinheiro no caixa', () => { const s = mk('completo'), M = s.w.mandate, c = M.open.find((c) => c.kind === 'cobertura')!, b = s.w.econ.budget.balance; if (!c) return; s.iv.addFacility(c.service, c.x, c.y); expect(c.status).toBe('resolvido'); expect(s.w.econ.budget.balance).toBe(b - FISCAL.facilityBuild[c.service]); });
  it('cobertura usa distância a pé e é parecida com a realidade do mapa', () => {
    const [e, s, g] = mk().w.services.cityCoverage; expect(e).toBeGreaterThan(0.8); expect(s).toBeGreaterThan(0.5); expect(g).toBeGreaterThan(0.2); expect(g).toBeLessThan(e);
  });
  it('escola nova recebe os excedentes na virada do dia, até a lotação', () => {
    const s = mk(), F = s.w.city.facilities, A = s.w.agents; let f = 0; for (let i = 0; i < F.x.length; i++) if (A.schoolExcess(i) > A.schoolExcess(f)) f = i;
    const before = A.schoolExcess(f), r = s.iv.addFacility(0, F.x[f] + 50, F.y[f]); expect(before).toBeGreaterThan(0); expect(A.enrolled(r.id!)).toBe(0);
    midnight(s); expect(A.enrolled(r.id!)).toBeGreaterThan(0); expect(A.enrolled(r.id!)).toBeLessThanOrEqual(F.cap[r.id!] + A.scale); expect(A.schoolExcess(f)).toBeLessThan(before);
  });
  it('cobra a obra, recusa sem saldo com o motivo e devolve ao desfazer', () => {
    const s = mk(), b = s.w.econ.budget; b.balance = FISCAL.facilityBuild[0] + 1; const cov = s.w.services.cityCoverage[0], n = s.w.city.facilities.x.length;
    expect(s.iv.addFacility(0, 0, 0).ok).toBe(true); expect(b.balance).toBeCloseTo(1); const no = s.iv.addFacility(0, 0, 0); expect(no.ok).toBe(false); expect((no as any).why).toMatch(/Faltam/);
    expect(s.iv.undo()).toBe(true); expect(b.balance).toBeCloseTo(FISCAL.facilityBuild[0] + 1); expect(s.w.services.cityCoverage[0]).toBe(cov); expect(s.w.city.facilities.x.length).toBe(n); expect(s.iv.undo()).toBe(false);
  });
  it('velocidade e faixas têm teto', () => {
    const { iv, w } = mk(), g = w.graph; let l = 0; while (g.data.cls[l] !== 6) l++;
    expect(iv.setSpeed(l, 110).ok).toBe(false); const n = g.baseLanes[g.linkFwd[l]]; expect(iv.setLanes(l, n + 1).ok).toBe(true); expect(iv.setLanes(l, n + 2).ok).toBe(false); expect(iv.setLanes(l, 0).ok).toBe(false);
  });
  it('linha de ônibus nasce com volta; passar mais vezes encurta a viagem percebida e custa mais', () => {
    const { iv, w, engine } = mk(), T = w.transit; engine.clock.t = 8 * 3600; const r = iv.addBusLine([[0, 0], [1500, 0], [3000, 0]], 20); expect(r.ok).toBe(true); const L = T.pair(r.id!); expect(L.length).toBe(2);
    for (const l of T.lines) if (!L.includes(l)) l.active = false;
    const go = () => T.findRide(L[0].stopX[0], L[0].stopY[0], L[0].stopX.at(-1)!, L[0].stopY.at(-1)!)!.minutes, a = go(), k = T.kmPerDay(L[0]); iv.setHeadway(r.id!, 6);
    expect(a - go()).toBeCloseTo(7, 1); expect(T.kmPerDay(L[0])).toBeGreaterThan(2 * k); expect(T.pair(r.id!).every((l) => l.headwayPeak === 6)).toBe(true);
    iv.setLineActive(r.id!, false); expect(T.findRide(L[0].stopX[0], L[0].stopY[0], L[0].stopX.at(-1)!, L[0].stopY.at(-1)!)).toBeNull();
  });
  it('faixa de ônibus: só em via com duas faixas, cobra, poupa o ônibus da fila e desfaz', () => {
    const { iv, w } = mk(), g = w.graph, T = w.traffic; let one = 0, two = 0; while (g.eLanes[g.linkFwd[one]] > 1) one++; while (g.eLanes[g.linkFwd[two]] < 2 || g.data.cls[two] > 3) two++;
    expect(iv.setBusLane(one, true).ok).toBe(false); const e = g.linkFwd[two], b = w.econ.budget.balance; T.wait[e] += 60; expect(T.busDelay(e)).toBeGreaterThan(50);
    const r = iv.setBusLane(two, true); expect(r.ok).toBe(true); expect(w.econ.budget.balance).toBeLessThan(b); expect(T.busDelay(e)).toBe(0); expect(g.carLanes(e)).toBe(g.eLanes[e] - 1); iv.undo(); expect(g.carLanes(e)).toBe(g.eLanes[e]); expect(w.econ.budget.balance).toBeCloseTo(b);
  });
  it('demanda comercial não nasce travada no mínimo', () => { const s = mk(); midnight(s); expect(s.w.econ.demand.C).toBeGreaterThan(-0.5); });

  // ---------------- mandato ----------------
  it('há cruzamentos solúveis para um mandato inteiro, com semáforo onde duas avenidas se cruzam', () => {
    expect(BASE.pool.length).toBeGreaterThanOrEqual(20); const { iv, w } = mk('completo'), N = w.traffic.nodes; let kept = 0;
    for (const p of BASE.pool) { const ns = N.nodesAt(p.node); if (iv.needsSignal(ns)) { kept++; expect(p.fix).not.toMatch(/^sinal/); expect(iv.setSignal(ns, false).ok).toBe(false); } } expect(kept).toBeGreaterThan(0);
  });
  it('abre três chamados com lugar, meta e prazo; construir no lugar pedido resolve', () => {
    const s = mk('completo'), M = s.w.mandate; expect(M.open.length).toBe(3); expect(M.open[0].kind).toBe('transito'); for (const c of M.open) { expect(c.title).not.toBe(''); expect(c.due).toBe(RULES.workdays); }
    const c = M.open.find((c) => c.kind === 'cobertura'); if (!c) return; const b = s.w.econ.budget.balance;
    s.iv.addFacility(c.service, c.x, c.y); expect(c.status).toBe('resolvido'); expect(M.s.approval).toBe(RULES.start + M.solve); expect(s.w.econ.budget.balance).toBe(b - FISCAL.facilityBuild[c.service]);
  });
  it('chamado vencido tira aprovação; sete dias no vermelho encerram o mandato', () => {
    const s = mk('completo'), M = s.w.mandate; for (let d = 0; d < 5; d++) midnight(s); expect(M.open.length).toBe(0); expect(M.s.approval).toBe(RULES.start - 3 * M.expire);
    s.w.econ.budget.balance = -1e9; for (let d = 0; d < 7; d++) midnight(s); expect(M.s.outcome).toBe('falencia'); expect(M.on).toBe(false);
  });
  it('cenário bloqueia as ferramentas que promete bloquear', () => {
    for (const c of SCENARIOS) { const M = createSimulation(city, { scale: 60, seed: 3, scenario: c.id }).world.mandate; expect(M.open.length).toBe(c.weeks ? 1 : c.calls.length); }
    const s = mk('onibus'); s.iv.blocked = s.w.mandate.rules.blocked!; expect(s.iv.setLanes(0, 2).ok).toBe(false);
  });
  it('partida guiada: um chamado por vez, cada um libera a sua ferramenta, e a segunda etapa vale voto', () => {
    const s = mk('mandato'), M = s.w.mandate, c = M.open[0]; expect(M.open.length).toBe(1); expect(c.lesson).toBe('saude'); expect(M.can('service1')).toBe(true); for (const t of ['signal', 'green', 'lanes', 'bus', 'unsignal'] as const) expect(M.can(t)).toBe(false);
    s.iv.addFacility(1, c.x, c.y); expect(c.status).toBe('resolvido'); expect(M.open.map((x) => x.lesson)).toEqual(['instalar']); expect(M.can('signal')).toBe(true); expect(M.can('green')).toBe(false);
    const N = s.w.traffic.nodes; expect(N.at[M.open[0].nodes[0]]).toBe(-1); expect(M.loss(M.open[0])).toBe(0); expect(M.s.approval).toBe(M.rules.start! + RULES.lesson); const a = M.s.approval;
    s.iv.setSignal([...M.open[0].nodes], true); expect(M.open.map((x) => x.lesson)).toEqual(['instalar']); // primeiro semáforo: ver o resultado antes de seguir
    for (let d = 0; d < 2; d++) midnight(s); const v = M.open.find((c) => c.lesson === 'verde')!; expect(v).toBeTruthy(); expect(M.can('lanes')).toBe(false); const n = N.at[v.nodes[0]]; expect(N.mainGreen(n) + 5).toBeLessThanOrEqual(N.greenRange(n)[1]); expect(M.can('unsignal')).toBe(false);
    expect(M.acted(v)).toBe(false); s.iv.setGreen(v.nodes[0], RULES.green); expect(M.acted(v)).toBe(true); const e = M.open.find((c) => c.lesson === 'escola')!; expect(e).toBeTruthy(); // feito o atual, o próximo chega na hora
    s.iv.addFacility(0, e.x, e.y); expect(M.acted(e)).toBe(true); expect(M.open.some((c) => c.lesson === 'faixas')).toBe(true); expect(M.s.approval).toBe(a); expect(M.canVote).toBe(false);
    const all = 7 * RULES.lesson, st = M.rules.start!; expect(st + all + RULES.vote).toBeGreaterThanOrEqual(RULES.win); expect(st + all - RULES.vote).toBeLessThan(RULES.win + 5);
  });
  it('partida guiada: lição vencida não tira pontos, a segunda etapa vem inteira e a eleição pode ser antecipada', () => {
    const s = mk('mandato'), M = s.w.mandate; for (let d = 0; d < 7; d++) midnight(s); expect(M.s.calls.some((c) => c.status === 'vencido')).toBe(true); expect(M.s.approval).toBe(M.rules.start!);
    for (let d = 0; d < 6 && !M.s.stage2; d++) { for (const c of M.open) c.status = 'resolvido'; M.s.ride.day = 500; midnight(s); } expect(M.s.stage2).toBe(true); const last = M.open.filter((c) => !c.lesson); expect(last.length).toBe(3); expect(last.filter((c) => c.kind === 'transito' && c.fix!.startsWith('sinal') && s.w.traffic.nodes.at[c.nodes[0]] >= 0)).toEqual([]); /* retirar semáforo não foi ensinado */ expect(M.loss(last[0])).toBe(RULES.vote); expect(M.guided).toBe(true);
    M.vote(); expect(M.s.outcome).toBeNull(); for (const c of M.open) c.status = 'resolvido'; expect(M.canVote).toBe(true); M.vote(); expect(M.s.outcome).not.toBeNull();
  });
  it('todo chamado diz a rua, e as duas vias do cruzamento têm nome e trechos no mapa', () => {
    const { w } = mk('completo'), N = w.traffic.nodes; for (const p of BASE.pool) { const S = sidesOf(w, N.nodesAt(p.node)); expect(S.length, String(p.node)).toBeGreaterThan(0); for (const z of S) { expect(z.links.length).toBeGreaterThan(0); expect(z.x).not.toBe(0); } if (S[1]) expect(S[0].name).not.toBe(S[1].name); }
    for (const c of w.mandate.open) { const t = callText(w, c); expect(t.title.length).toBeGreaterThan(8); expect(t.place).not.toBe(''); if (c.kind === 'transito') for (const z of sidesOf(w, c.nodes)) expect(t.title + t.place).toContain(z.name); }
  });
  it('salvar e abrir mantém mandato, obras, linhas alteradas e dinheiro', () => {
    const a = mk('completo'), base = baselineOf(a); a.iv.addFacility(2, 500, 500); a.iv.setHeadway(3, 9); a.iv.setLineActive(5, false); let bl = 0; while (a.w.graph.eLanes[a.w.graph.linkFwd[bl]] < 2 || a.w.graph.data.cls[bl] > 3) bl++; a.iv.setBusLane(bl, true); const x = a.w.mandate.open.find((c) => c.kind === 'transito')!; a.iv.setGreen(x.nodes[0], 40);
    const f = JSON.parse(JSON.stringify(serialize(a, base, base.facilities, base.lines))), b = mk('completo'); restore(b, f);
    expect(b.w.mandate.s.calls).toEqual(JSON.parse(JSON.stringify(a.w.mandate.s.calls))); expect(b.w.mandate.s.approval).toBe(a.w.mandate.s.approval); expect(b.w.econ.budget.balance).toBe(a.w.econ.budget.balance);
    expect([...b.w.graph.busLane]).toEqual([...a.w.graph.busLane]); expect(b.w.transit.lines[3].headwayPeak).toBe(9); expect(b.w.transit.lines[5].active).toBe(false); expect(b.w.city.facilities.x.length).toBe(a.w.city.facilities.x.length); expect(b.w.mandate.s.works.length).toBe(a.w.mandate.s.works.length);
  });
});
