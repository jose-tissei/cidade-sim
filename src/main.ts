import { loadCity, fetchReader } from './geo/loader.ts';
import { createSimulation, type Simulation } from './sim/create.ts';
import { fetchBuildings } from './predios/store.ts';
import { UI } from './render/ui.ts';
import { serialize, restore, baselineOf, type SaveFile } from './persistencia/save.ts';

const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);
const scale = parseInt(params.get('scale') ?? '6');

async function boot() {
  const msg = $('loadmsg');
  msg.textContent = 'Baixando dados assados (OSM + IBGE)…';
  const city = await loadCity(fetchReader('./data/'));
  msg.textContent = 'Construindo cidade (grafo, população, linhas de ônibus)…';
  await new Promise((r) => setTimeout(r, 30));
  let sim = createSimulation(city, { scale });
  let baseline = baselineOf(sim);
  const store = fetchBuildings(), lots = fetchBuildings('./data/lotes/');
  const ui = new UI($('base') as HTMLCanvasElement, $('dyn') as HTMLCanvasElement, $('gl') as HTMLCanvasElement, store, lots);
  ui.init(); ui.bind(sim);
  store.init().catch((e) => console.warn('prédios indisponíveis', e));
  lots.init().catch((e) => console.warn('lotes indisponíveis', e));
  ui.setSpeed(0);
  $('loading').style.display = 'none';
  if (params.has('3d')) ui.set3d(true);

  ui.onSave = () => {
    const save = serialize(sim, baseline, baseline.facilities, baseline.lines);
    const json = JSON.stringify(save);
    try { localStorage.setItem('cidade-sim:save', json); } catch { /* quota */ }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' })); a.download = `cidade-sim-dia${sim.engine.clock.day + 1}.json`; a.click();
  };
  ui.onLoad = async (file) => {
    const save = JSON.parse(await file.text()) as SaveFile;
    const fresh: Simulation = createSimulation(city, save.config);
    baseline = baselineOf(fresh);
    restore(fresh, save);
    sim = fresh; (window as any).__sim = sim;
    ui.bind(sim); ui.setSpeed(0);
  };
  (window as any).__sim = sim; (window as any).__ui = ui;

  let last = performance.now();
  const loop = (now: number) => {
    const dt = (now - last) / 1000; last = now;
    sim.engine.advance(dt, 10);
    ui.frame();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
boot().catch((e) => { $('loadmsg').textContent = 'Erro: ' + e.message; console.error(e); });
