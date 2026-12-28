import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { BuildingStore } from '../src/predios/store.ts';
import { loadCity } from '../src/geo/loader.ts';
export const loadCityFs = (dir = 'public/data') => loadCity(async (n) => JSON.parse(readFileSync(`${dir}/${n}.json`, 'utf-8')));
/** prédios ou lotes assados, lidos do disco */
export const storeFs = (dir: string) => new BuildingStore(async () => JSON.parse(readFileSync(dir + 'index.json', 'utf8')), async (k) => { if (!existsSync(`${dir}${k}.bin`)) throw new Error(k); const u = gunzipSync(readFileSync(`${dir}${k}.bin`)); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; });
