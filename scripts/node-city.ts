import { readFileSync } from 'node:fs';
import { loadCity } from '../src/geo/loader.ts';
export const loadCityFs = (dir = 'public/data') => loadCity(async (n) => JSON.parse(readFileSync(`${dir}/${n}.json`, 'utf-8')));
