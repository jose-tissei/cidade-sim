// Gera src/trafego/ajuste.json: a correção de cada cruzamento, a partir dos casos de coletar-previsao.ts. Antes, confere cada semente com uma correção aprendida só nas outras.
// Uso: npx tsx scripts/ajustar-previsao.ts <arquivo de casos>...
import { readFileSync, writeFileSync } from 'node:fs';
import { traits } from '../src/trafego/previsao.ts';

interface Row { seed: number; n: number; lanes: number; dg: number; w0: number; real: number; p: { q: number[][]; w: number[]; f: number[] }; f: number[]; L0: number[]; L1: number[]; ph: number[] }
type V3 = [number, number, number]; const FORCE = 1.5, WORSE = 0.6;
const rows = process.argv.slice(2).flatMap((f) => readFileSync(f, 'utf8').split(/\n/).filter(Boolean).map((l) => JSON.parse(l) as Row)).filter((r) => r.w0 > 1).map((r) => {
  const Q = r.p.q.map((x) => x.reduce((a, b) => a + b, 0)), now = r.p.w.map((w, k) => (r.f[k] < r.p.f[k] ? w * (r.f[k] / Math.max(0.1, r.p.f[k])) : w + (r.f[k] - r.p.f[k]) * WORSE)), pred = now.reduce((a, x, k) => a + x * Q[k], 0) / r.p.w.reduce((a, x, k) => a + x * Q[k], 0);
  return { ...r, x: traits(r.p.f, r.f, r.p.q, r.ph, r.L0, r.L1), err: Math.log(Math.max(0.1, r.real) / r.w0 / pred) };
});
/** mínimos quadrados com freio (ridge): cruzamento com poucos casos fica perto de zero */
function solve(L: typeof rows): V3 {
  const A = [0, 1, 2].map((i) => [0, 1, 2, 3].map((j) => (j === 3 ? L.reduce((a, r) => a + r.x[i] * Math.max(-1, Math.min(1, r.err)), 0) : L.reduce((a, r) => a + r.x[i] * r.x[j], 0) + (i === j ? FORCE : 0))));
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) if (k !== i) { const m = A[k][i] / A[i][i]; for (let j = i; j < 4; j++) A[k][j] -= m * A[i][j]; } return A.map((r, i) => r[3] / r[i]) as V3;
}
const nodes = [...new Set(rows.map((r) => r.n))], seeds = [...new Set(rows.map((r) => r.seed))], fix = (c: V3, x: V3) => Math.max(-0.7, Math.min(0.7, c[0] * x[0] + c[1] * x[1] + c[2] * x[2]));
const show = (t: string, E: number[]) => { const s = E.map(Math.exp).sort((a, b) => a - b), q = (p: number) => s[Math.floor(p * (s.length - 1))].toFixed(2); console.log(t.padEnd(44), E.length, 'casos; real ÷ previsto, 10% / mediana / 90%:', q(0.1), q(0.5), q(0.9)); };
const cv = seeds.flatMap((s) => nodes.flatMap((n) => { const T = rows.filter((r) => r.n === n && r.seed !== s); if (T.length < 3) return []; const c = solve(T); return rows.filter((r) => r.n === n && r.seed === s).map((r) => ({ r, e: r.err - fix(c, r.x) })); }));
const big = (r: Row) => Math.abs(r.dg) >= 20 || (r.dg !== 0 && r.lanes > 0);
show('sem correção', cv.map((x) => x.r.err)); show('com correção, em semente fora do ajuste', cv.map((x) => x.e)); show('  só mudanças grandes, sem correção', cv.filter((x) => big(x.r)).map((x) => x.r.err)); show('  só mudanças grandes, com correção', cv.filter((x) => big(x.r)).map((x) => x.e));
const out: Record<string, V3> = {}; for (const n of nodes) { const T = rows.filter((r) => r.n === n); if (T.length >= 5) out[n] = solve(T).map((v) => +v.toFixed(3)) as V3; }
writeFileSync('src/trafego/ajuste.json', JSON.stringify(out) + '\n'); console.log(Object.keys(out).length, 'cruzamentos gravados');
