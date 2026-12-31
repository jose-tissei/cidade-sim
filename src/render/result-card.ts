import type { Simulation } from '../sim/create.ts';
import { FISCAL } from '../economia/params.ts';
import { busRows } from './call-text.ts';
import { money, num, pct } from './ui-kit.ts';

/** desenha e baixa o cartão "a Maringá do início × a sua" (PNG 1080×1350) */
export function resultCard(sim: Simulation) {
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d')!, m = sim.world.mandate, s = m.s, V = sim.world.services.cityCoverage;
  const T = (size: number, txt: string, x: number, y: number, col: string, al: CanvasTextAlign = 'left', title = false) => { c.font = title ? `italic 900 ${size}px Anybody, sans-serif` : `600 ${size}px Atkinson, sans-serif`; c.fillStyle = col; c.textAlign = al; c.fillText(txt, x, y); };
  const poly = (col: string, p: number[]) => { c.fillStyle = col; c.beginPath(); for (let i = 0; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.fill(); };
  poly('#1d0a30', [0, 0, W, 0, W, H, 0, H]); c.save(); c.beginPath(); c.moveTo(0, 0); c.lineTo(W, 0); c.lineTo(W, 430); c.lineTo(0, 560); c.clip(); poly('#57178a', [0, 0, W, 0, W, H, 0, H]);
  c.globalAlpha = 0.09; for (let i = 0; i < 40; i++) { const a = i * 0.157, b = a + 0.035, r = 2200; poly('#fff', [930, -160, 930 + r * Math.cos(a), -160 + r * Math.sin(a), 930 + r * Math.cos(b), -160 + r * Math.sin(b)]); } c.restore();
  T(118, 'Minha', 70, 170, '#fff', 'left', true); T(150, 'Maringá', 70, 305, '#ffc72c', 'left', true);
  const day = `dia ${sim.engine.clock.day + 1}`;
  T(34, m.rules.days ? `${m.rules.name}: ${s.outcome === 'destaque' || s.outcome === 'reeleito' ? 'mandato renovado' : s.outcome ? 'mandato encerrado' : day}` : `Partida livre, ${day}`, 74, 380, '#fff');
  if (m.rules.days) { T(200, `${num(s.approval)}%`, 70, 740, '#ffc72c', 'left', true); T(34, 'de aprovação', 74, 795, '#dcc6f0'); }
  const rows: [string, string, string][] = [['Carro no pico', num(s.peak0, 1) + ' min', s.lastPeak ? num(s.lastPeak, 1) + ' min' : '–'], ...busRows(sim.world).map(([a, b, c]): [string, string, string] => [a.replace('Viagens de ônibus na cidade', 'Viagens de ônibus').replace(' por dia', ''), b, c]), ['Escola a pé', pct(s.cov0[0]), pct(V[0])], ['Saúde a pé', pct(s.cov0[1]), pct(V[1])], ['Segurança a pé', pct(s.cov0[2]), pct(V[2])], ['Caixa', money(m.rules.balance ?? FISCAL.startBalance), money(sim.world.econ.budget.balance)]];
  T(28, 'no início', 760, 862, '#dcc6f0', 'right'); T(28, 'agora', 1010, 862, '#dcc6f0', 'right');
  rows.forEach((r, i) => { const y = 918 + i * 58; c.fillStyle = '#3a2350'; c.fillRect(70, y + 17, 940, 2); T(33, r[0], 70, y, '#fff'); T(33, r[1], 760, y, '#dcc6f0', 'right'); T(33, r[2], 1010, y, '#ffc72c', 'right'); });
  T(23, 'Cidade-Sim. Trânsito e resultados 100% simulados. © OpenStreetMap contributors, IBGE', 70, 1310, '#dcc6f0');
  const a = document.createElement('a'); a.download = 'minha-maringa.png'; a.href = cv.toDataURL('image/png'); a.click();
}
