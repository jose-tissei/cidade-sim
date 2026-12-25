import type { Rng } from '../geo/geom.ts';
import type { Mode } from '../core/events.ts';

export interface ModeInputs {
  distM: number;
  hasCar: boolean;
  /** minutos estimados pelo ônibus (acesso+espera+viagem+egresso) ou null se indisponível */
  busMinutes: number | null;
  /** velocidade média estimada do carro em m/s (inclui congestionamento corrente da cidade) */
  carSpeed: number;
  /** distância máxima aceitável a pé (m) */
  maxWalkM: number;
}

export const WALK_SPEED = 1.3;
const THETA = 5; // temperatura do logit (min)

/** utilidades em "minutos equivalentes" — menor é melhor */
export function modeCosts(i: ModeInputs): Partial<Record<Mode, number>> {
  const out: Partial<Record<Mode, number>> = {};
  const walkMin = (i.distM * 1.25) / WALK_SPEED / 60;
  if (i.distM <= i.maxWalkM) out.walk = walkMin + Math.max(0, walkMin - 10) * 1.5 + 1;
  if (i.hasCar && i.distM > 250) out.car = (i.distM * 1.3) / i.carSpeed / 60 + 4; // estacionar + caminhar
  if (i.busMinutes !== null && i.distM > 600) out.bus = i.busMinutes + 6; // desconforto/incerteza
  return out;
}

export function chooseMode(i: ModeInputs, rng: Rng): Mode {
  const c = modeCosts(i);
  const modes = Object.keys(c) as Mode[];
  if (!modes.length) return i.distM > 1500 ? 'car' : 'walk'; // sem opção viável: carona/app (veículo)
  let sum = 0;
  const w = modes.map((m) => { const x = Math.exp(-c[m]! / THETA); sum += x; return x; });
  let u = rng.next() * sum;
  for (let k = 0; k < modes.length; k++) { if (u < w[k]) return modes[k]; u -= w[k]; }
  return modes[modes.length - 1];
}
