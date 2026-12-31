// Manhã típica (6h às 10h, de 15 em 15 min) em cada cruzamento que pode virar chamado: é o que o replay mostra antes da primeira manhã gravada.
// Gera src/mandato/manha.json (a cidade toda às 7h30, para a lição das cores: lentidão e movimento por aresta, 1 byte cada, em base64) e
// src/mandato/pico.json (cruzamento → e: arestas, q: carros por hora, w: espera em s). Uso: npx tsx scripts/medir-picos.ts
import { writeFileSync } from 'node:fs';
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { LESSONS } from '../src/mandato/scenarios.ts';
import BASE from '../src/mandato/base.json';

const { engine, world: w } = createSimulation(await loadCityFs(), { scale: 6, seed: 42, scenario: 'mandato' }), N = w.traffic.nodes, g = w.graph, out: Record<string, { e: number[]; q: number[][]; w: number[][] }> = {}, T0 = 6 * 60, T1 = 10 * 60, snaps: { q: Float32Array; w: Float32Array }[] = [];
engine.bus.on('minute', ({ minuteOfDay: m }) => { if (m >= T0 && m <= T1 && m % 15 === 0) snaps.push({ q: w.traffic.inflow.slice(), w: w.traffic.wait.slice() }); });
let city: { jam: Uint8Array; flow: Uint8Array } | null = null;
engine.bus.on('minute', ({ minuteOfDay: m }) => { if (m === 450) city = { jam: Uint8Array.from(w.traffic.congestion, (v) => Math.round(Math.max(0, Math.min(1, v)) * 63) * 4), flow: Uint8Array.from(w.traffic.inflow, (v) => Math.min(255, Math.round(v / 20))) }; });
while (engine.clock.day === 0 && engine.clock.hour < 10.02) engine.step(10);
for (const n of new Set([...(BASE as any).pool.map((p: any) => p.node as number), ...Object.values(LESSONS).flatMap((l) => l.node ?? [])])) {
  const ns = N.nodesAt(n), E = [...new Set(ns.flatMap((m) => g.linksAt(m).flatMap((l) => [g.linkFwd[l], g.linkBwd[l]]).filter((e) => e >= 0 && g.eTo[e] === m)))];
  out[n] = { e: E, q: E.map((e) => snaps.map((s) => Math.round(s.q[e]))), w: E.map((e) => snaps.map((s) => Math.round(s.w[e]))) };
}
const b64 = (a: Uint8Array) => Buffer.from(a).toString('base64'); writeFileSync('src/mandato/manha.json', JSON.stringify({ t: 27000, jam: b64(city!.jam), flow: b64(city!.flow) }));
writeFileSync('src/mandato/pico.json', JSON.stringify({ t0: T0 * 60, nodes: out })); console.log(Object.keys(out).length, 'cruzamentos', snaps.length, 'retratos', JSON.stringify(out).length, 'bytes');
