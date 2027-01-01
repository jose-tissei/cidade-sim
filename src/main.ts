import { loadCity, fetchReader } from './geo/loader.ts';
import { createSimulation, type Simulation } from './sim/create.ts';
import { fetchBuildings } from './predios/store.ts';
import { UI } from './render/ui.ts';
import { serialize, restore, baselineOf, type SaveFile } from './persistencia/save.ts';

const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);
const scale = parseInt(params.get('scale') ?? '6');
/** hora em que o jogador assume: a cidade já está acordando para o pico */
const OPEN_H = 6.75;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function boot() {
  const say = (t: string, p: number) => { $('loading').style.display = ''; $('loadmsg').textContent = t; ($('loadbar').firstElementChild as HTMLElement).style.width = `${Math.round(p * 100)}%`; };
  say('Baixando ruas, censo e linhas de ônibus…', 0.1);
  const city = await loadCity(fetchReader('./data/'));
  say('Levando os moradores para casa…', 0.45); await pause(40);
  let sim = createSimulation(city, { scale, scenario: params.get('cenario') ?? 'mandato' }), baseline = baselineOf(sim);
  const store = fetchBuildings(), lots = fetchBuildings('./data/lotes/');
  const ui = new UI($('gl') as HTMLCanvasElement, $('nomes') as HTMLCanvasElement, store, lots);
  const expose = () => { (window as any).__sim = sim; (window as any).__ui = ui; };
  ui.init(); ui.bind(sim); expose();
  lots.init().catch((e) => console.warn('lotes indisponíveis', e));
  say('Desenhando as ruas…', 0.75); await pause(40);
  const noMap = (t: string) => { $('loading').style.display = ''; $('loadmsg').innerHTML = `${t} <button class="bt" onclick="location.reload()">Tentar de novo</button>`; };
  if (!(await ui.open3d())) return noMap('Este navegador não conseguiu abrir o mapa 3D. Atualize o navegador ou ative a aceleração gráfica.');
  $('gl').addEventListener('webglcontextlost', (e) => { e.preventDefault(); ui.setSpeed(0); ui.onSave(); noMap('A placa de vídeo interrompeu o mapa. O jogo foi salvo num arquivo: use "Carregar jogo salvo" para continuar.'); });

  /** simula a madrugada aos poucos, sem travar a página; false = a partida foi trocada no meio */
  let job = 0, waiting = false, awake: Promise<boolean>;
  const wake = async () => {
    const me = ++job, c = sim.engine.clock, S = sim, h0 = c.hour;
    while (c.day === 0 && c.hour < OPEN_H) {
      const t = performance.now(); while (performance.now() - t < 30 && c.hour < OPEN_H) S.engine.step(10);
      if (waiting) say('A cidade está acordando…', 0.6 + (0.4 * (c.hour - h0)) / (OPEN_H - h0));
      await pause(0); if (me !== job) return false;
    }
    return true;
  };
  const swap = (s: Simulation) => { job++; sim = s; baseline = baselineOf(sim); ui.bind(sim); expose(); ui.setSpeed(0); };
  let fresh = true;
  ui.onStart = async (id) => {
    waiting = true; say('A cidade está acordando…', 0.6); await pause(40);
    if (!fresh || sim.world.config.scenario !== id) { swap(createSimulation(city, { scale, scenario: id })); awake = wake(); }
    fresh = false; const ok = await awake; waiting = false; if (!ok) return; $('loading').style.display = 'none'; ui.begin();
  };
  ui.onSave = () => {
    const json = JSON.stringify(serialize(sim, baseline, baseline.facilities, baseline.lines));
    try { localStorage.setItem('cidade-sim:save', json); } catch { /* quota */ }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' })); a.download = `cidade-sim-dia${sim.engine.clock.day + 1}.json`; a.click();
  };
  ui.onLoad = async (file) => {
    try {
      const save = JSON.parse(await file.text()) as SaveFile; if (save.version !== 1 || !save.agents) throw new Error('formato');
      say('Abrindo o jogo salvo…', 0.7); await pause(40);
      const s = createSimulation(city, { ...save.config, scenario: save.config.scenario ?? 'livre' }); const base = baselineOf(s); restore(s, save); swap(s); baseline = base; fresh = false; ui.hideStart();
    } catch (e) { console.error(e); alert('Não foi possível abrir este arquivo. Ele não parece ser um jogo salvo do Cidade-Sim.'); }
    $('loading').style.display = 'none';
  };

  $('loading').style.display = 'none'; awake = wake();
  if (params.has('cenario')) void ui.onStart(sim.world.config.scenario!); else ui.showStart();

  let last = performance.now();
  const loop = (now: number) => {
    const dt = (now - last) / 1000; last = now;
    if (ui.until) sim.engine.burn(90, ui.until); else sim.engine.advance(dt, 10);
    ui.frame();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
boot().catch((e) => { $('loadmsg').textContent = 'Erro: ' + e.message; console.error(e); });
