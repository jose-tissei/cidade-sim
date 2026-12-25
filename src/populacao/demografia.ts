import type { Rng } from '../geo/geom.ts';

/**
 * Perfil demográfico PREMISSA (a malha de setores básica do IBGE não traz idade): fatias etárias aproximadas
 * do Censo 2022 para cidades médias do PR. Para refinar, juntar "Agregados_por_setores_demografia" (por setor).
 */
export type Role = 'infant' | 'kinder' | 'student' | 'college' | 'worker' | 'retired' | 'other';
export const ROLE = { infant: 0, kinder: 1, student: 2, college: 3, worker: 4, retired: 5, other: 6 } as const;

interface Cut { p: number; outcomes: [Role, number][] }
const PROFILE: Cut[] = [
  { p: 0.045, outcomes: [['infant', 1]] },                                              // 0–3
  { p: 0.030, outcomes: [['kinder', 0.7], ['infant', 0.3]] },                           // 4–5
  { p: 0.125, outcomes: [['student', 0.97], ['other', 0.03]] },                         // 6–14
  { p: 0.045, outcomes: [['student', 0.9], ['worker', 0.05], ['other', 0.05]] },        // 15–17
  { p: 0.105, outcomes: [['college', 0.25], ['worker', 0.55], ['other', 0.2]] },        // 18–24
  { p: 0.470, outcomes: [['worker', 0.73], ['other', 0.27]] },                          // 25–59
  { p: 0.180, outcomes: [['retired', 0.88], ['worker', 0.12]] },                        // 60+
];

export function sampleRole(rng: Rng): number {
  let u = rng.next();
  for (const c of PROFILE) {
    if (u < c.p) {
      let v = rng.next();
      for (const [r, q] of c.outcomes) { if (v < q) return ROLE[r]; v -= q; }
      return ROLE[c.outcomes[0][0]];
    }
    u -= c.p;
  }
  return ROLE.other;
}

/** fração esperada de trabalhadores (para dimensionar vagas) */
export const EXPECTED_WORKER_SHARE = 0.045 * 0.05 + 0.105 * 0.55 + 0.47 * 0.73 + 0.18 * 0.12;
