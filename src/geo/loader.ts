import type { BakedCity } from './types.ts';

const FILES = ['meta', 'roads', 'sectors', 'lots', 'footprints', 'landuse', 'facilities', 'bus'] as const;

/** Carrega os JSON assados. `base` = URL (browser) ou diretório (node). */
export async function loadCity(read: (name: string) => Promise<unknown>): Promise<BakedCity> {
  const parts = await Promise.all(FILES.map((f) => read(f)));
  const o: any = {};
  FILES.forEach((f, i) => (o[f] = parts[i]));
  return o as BakedCity;
}

export const fetchReader = (base = './data/') => async (name: string) => (await fetch(`${base}${name}.json`)).json();
