// Benchmark headless: monta a cidade e simula N horas medindo custo por subsistema.
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';

const hours = parseFloat(process.argv[2] ?? '4');
const scale = parseInt(process.argv[3] ?? '10');
let t0 = performance.now();
const city = await loadCityFs();
console.log(`dados: ${(performance.now() - t0).toFixed(0)} ms`);
t0 = performance.now();
const { engine, world } = createSimulation(city, { scale });
console.log(`criação: ${(performance.now() - t0).toFixed(0)} ms | agentes ${world.agents.n} (pop ${world.agents.population}) | arestas ${world.graph.nE} | linhas ${world.transit.lines.length}`);
const L = world.pop.places;
let jobs = 0, res = 0; for (let i = 0; i < L.n; i++) { jobs += L.jobs[i]; res += L.residents[i]; }
console.log(`lugares ${L.n}, residentes ${res}, vagas ${Math.round(jobs)}`);
engine.setSpeed(60);
const steps = Math.round((hours * 3600) / 10);
t0 = performance.now();
let lastLog = 0;
for (let i = 0; i < steps; i++) {
  engine.step(10);
  const h = engine.clock.hour;
  if (Math.floor(h * 2) !== lastLog) {
    lastLog = Math.floor(h * 2);
    const m = world.metrics.snapshot();
    console.log(`${engine.clock.format()} | carros ${world.traffic.carsMoving} | viagens ${m.tripsToday} | tempo médio carro ${m.avgCarMin.toFixed(1)} min | índice cong. ${m.delayIndex.toFixed(3)} | ônibus ${m.busesRunning} esperando ${m.waitingBus}`);
  }
}
const dt = performance.now() - t0;
console.log(`\n${hours} h simuladas em ${(dt / 1000).toFixed(1)} s (${((hours * 3600) / (dt / 1000)).toFixed(0)}x tempo real)`);
console.log('perfil por subsistema (ms):', Object.fromEntries(Object.entries(engine.profile).map(([k, v]) => [k, Math.round(v)])));
console.log('router nodes expanded last:', world.traffic.router.nodesExpanded);
const s = world.agents.stats;
console.log('viagens', s.tripsStarted, 'concl.', s.tripsDone, 'carro', s.doneCar, 'ônibus', s.doneBus, 'a pé', s.doneWalk, 'presos', s.stranded);
console.log('top congestionadas:', world.metrics.topCongested(6));
