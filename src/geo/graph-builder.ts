/**
 * Normalização OSM → grafo viário (links entre interseções). Função pura, usada pelo pipeline (e testável).
 * Entrada: ways do Overpass (`out geom tags`). Saída: RoadsData + estatísticas de qualidade.
 */
import { ROAD_CLASSES, type RoadsData } from './types.ts';
import type { Projection } from './projection.ts';
import { simplifyLine } from './geom.ts';

export interface OsmWay { id: number; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }

const CLS_OF: Record<string, number> = {
  motorway: 0, motorway_link: 0, trunk: 1, trunk_link: 1, primary: 2, primary_link: 2, secondary: 3, secondary_link: 3,
  tertiary: 4, tertiary_link: 4, unclassified: 5, residential: 6, living_street: 7,
};
const DEFAULT_SPEED = [80, 70, 60, 50, 40, 30, 30, 20];
const DEFAULT_LANES = [2, 2, 2, 1, 1, 1, 1, 1]; // por sentido

export interface RoadQuality {
  ways: number; links: number; lengthKm: number;
  byClass: Record<string, { ways: number; km: number }>;
  withLanesTag: number; withMaxspeed: number; withOnewayTag: number; onewayImplied: number; withName: number; withSurface: number;
  lanesDefault: number; speedDefault: number;
  nodes: number; sccKeptFraction: number; droppedLinks: number;
}

export function parseSpeed(v: string | undefined): number | null {
  if (!v) return null;
  const m = /^(\d+(?:\.\d+)?)\s*(mph)?$/.exec(v.trim());
  if (!m) return null;
  const s = parseFloat(m[1]) * (m[2] ? 1.609 : 1);
  return s >= 5 && s <= 130 ? s : null;
}

/** `layer` do OSM; sem a etiqueta, ponte = 1 e túnel = -1 */
export function layerOf(t: Record<string, string>): number {
  const v = parseInt(t.layer ?? ''); if (v) return Math.max(-3, Math.min(3, v));
  return t.bridge && t.bridge !== 'no' ? 1 : t.tunnel && t.tunnel !== 'no' ? -1 : 0;
}

export function buildRoadGraph(ways: OsmWay[], proj: Projection, signalsLonLat: [number, number][] = []): { roads: RoadsData; quality: RoadQuality } {
  const q: RoadQuality = {
    ways: 0, links: 0, lengthKm: 0, byClass: {}, withLanesTag: 0, withMaxspeed: 0, withOnewayTag: 0, onewayImplied: 0, withName: 0, withSurface: 0,
    lanesDefault: 0, speedDefault: 0, nodes: 0, sccKeptFraction: 0, droppedLinks: 0,
  };
  const key = (p: { lat: number; lon: number }) => p.lat.toFixed(7) + ',' + p.lon.toFixed(7);
  const usage = new Map<string, number>();
  const usable = ways.filter((w) => w.geometry && w.geometry.length >= 2 && w.tags?.highway && CLS_OF[w.tags.highway] !== undefined);
  const isGrade = (w: OsmWay) => (w.tags!.bridge && w.tags!.bridge !== 'no') || (w.tags!.tunnel && w.tags!.tunnel !== 'no');
  for (const w of usable) {
    const g = w.geometry!;
    const skipInterior = isGrade(w);
    for (let i = 0; i < g.length; i++) {
      const k = key(g[i]);
      const end = i === 0 || i === g.length - 1;
      usage.set(k, (usage.get(k) ?? 0) + (end ? 2 : skipInterior ? 0 : 1));
    }
  }

  const nodeId = new Map<string, number>();
  const nodeX: number[] = [], nodeY: number[] = [];
  const getNode = (p: { lat: number; lon: number }) => {
    const k = key(p);
    let id = nodeId.get(k);
    if (id === undefined) { id = nodeX.length; nodeId.set(k, id); const [x, y] = proj.toXY(p.lon, p.lat); nodeX.push(x); nodeY.push(y); }
    return id;
  };

  interface Link { a: number; b: number; pts: number[]; len: number; lanes: number; speed: number; cls: number; oneway: number; round: number; layer: number; name: string }
  const links: Link[] = [];
  for (const w of usable) {
    const t = w.tags!;
    const cls = CLS_OF[t.highway];
    q.ways++;
    const cn = ROAD_CLASSES[cls];
    (q.byClass[cn] ??= { ways: 0, km: 0 }).ways++;
    if (t.lanes) q.withLanesTag++;
    const ms = parseSpeed(t.maxspeed);
    if (ms) q.withMaxspeed++; else q.speedDefault++;
    if (t.name) q.withName++;
    if (t.surface) q.withSurface++;
    let oneway = 0;
    let rev = false;
    if (t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true') { oneway = 1; q.withOnewayTag++; }
    else if (t.oneway === '-1') { oneway = 1; rev = true; q.withOnewayTag++; }
    else if (t.oneway === 'no') q.withOnewayTag++;
    else if (t.junction === 'roundabout' || t.highway === 'motorway') { oneway = 1; q.onewayImplied++; }
    let lanes = DEFAULT_LANES[cls];
    const lt = parseInt(t.lanes ?? '');
    if (oneway) { if (lt > 0) lanes = Math.min(lt, 6); else q.lanesDefault++; }
    else {
      const lf = parseInt(t['lanes:forward'] ?? ''), lb = parseInt(t['lanes:backward'] ?? '');
      if (lf > 0 && lb > 0) lanes = Math.min(Math.max(lf, lb), 5);
      else if (lt > 0) lanes = Math.min(Math.max(1, Math.ceil(lt / 2)), 5);
      else q.lanesDefault++;
    }
    const speed = ms ?? DEFAULT_SPEED[cls];

    const g = w.geometry!;
    const gp = rev ? g.slice().reverse() : g;
    let segStart = 0;
    for (let i = 1; i < gp.length; i++) {
      const last = i === gp.length - 1;
      if (!last && (usage.get(key(gp[i])) ?? 0) < 2) continue;
      const seg = gp.slice(segStart, i + 1);
      segStart = i;
      const pts: number[] = [];
      for (const p of seg) { const [x, y] = proj.toXY(p.lon, p.lat); pts.push(x, y); }
      let len = 0;
      for (let k = 2; k < pts.length; k += 2) len += Math.hypot(pts[k] - pts[k - 2], pts[k + 1] - pts[k - 1]);
      const a = getNode(seg[0]), b = getNode(seg[seg.length - 1]);
      if (len < 1 || (a === b && len < 40)) continue;
      links.push({ a, b, pts: simplifyLine(pts, 1.5), len, lanes, speed, cls, oneway, round: t.junction === 'roundabout' || t.junction === 'circular' ? 1 : 0, layer: layerOf(t), name: t.name ?? t.ref ?? '' });
      q.byClass[cn].km += len / 1000;
    }
  }

  // --- maior componente fortemente conexa (Tarjan iterativo) ---
  const N = nodeX.length;
  const adjHead = new Int32Array(N + 1);
  const arcs: number[] = []; // pares (from,to)
  for (const l of links) { arcs.push(l.a, l.b); if (!l.oneway) arcs.push(l.b, l.a); }
  const M = arcs.length / 2;
  for (let i = 0; i < M; i++) adjHead[arcs[i * 2] + 1]++;
  for (let i = 0; i < N; i++) adjHead[i + 1] += adjHead[i];
  const adj = new Int32Array(M), fill = adjHead.slice(0, N);
  for (let i = 0; i < M; i++) adj[fill[arcs[i * 2]]++] = arcs[i * 2 + 1];
  const idx = new Int32Array(N).fill(-1), low = new Int32Array(N), onStack = new Uint8Array(N), comp = new Int32Array(N).fill(-1);
  const stack: number[] = [], call: [number, number][] = [];
  let counter = 0, ncomp = 0;
  const compSize: number[] = [];
  for (let s = 0; s < N; s++) {
    if (idx[s] !== -1) continue;
    call.push([s, adjHead[s]]);
    idx[s] = low[s] = counter++; stack.push(s); onStack[s] = 1;
    while (call.length) {
      const top = call[call.length - 1];
      const v = top[0];
      if (top[1] < adjHead[v + 1]) {
        const w = adj[top[1]++];
        if (idx[w] === -1) { idx[w] = low[w] = counter++; stack.push(w); onStack[w] = 1; call.push([w, adjHead[w]]); }
        else if (onStack[w]) low[v] = Math.min(low[v], idx[w]);
      } else {
        if (low[v] === idx[v]) {
          let size = 0, w: number;
          do { w = stack.pop()!; onStack[w] = 0; comp[w] = ncomp; size++; } while (w !== v);
          compSize.push(size); ncomp++;
        }
        call.pop();
        if (call.length) { const p = call[call.length - 1][0]; low[p] = Math.min(low[p], low[v]); }
      }
    }
  }
  let big = 0;
  for (let c = 1; c < ncomp; c++) if (compSize[c] > compSize[big]) big = c;
  const kept = links.filter((l) => comp[l.a] === big && comp[l.b] === big);
  q.droppedLinks = links.length - kept.length;
  q.sccKeptFraction = kept.length / Math.max(1, links.length);

  // --- compacta nós ---
  const remap = new Int32Array(N).fill(-1);
  const R: RoadsData = { nodeX: [], nodeY: [], nodeSignal: [], a: [], b: [], len: [], lanes: [], speed: [], cls: [], oneway: [], round: [], layer: [], nameIdx: [], names: [], geomOff: [0], geom: [] };
  const nameMap = new Map<string, number>();
  const r1 = (v: number) => Math.round(v * 10) / 10;
  for (const l of kept) {
    for (const n of [l.a, l.b]) if (remap[n] < 0) { remap[n] = R.nodeX.length; R.nodeX.push(r1(nodeX[n])); R.nodeY.push(r1(nodeY[n])); R.nodeSignal.push(0); }
    R.a.push(remap[l.a]); R.b.push(remap[l.b]); R.len.push(r1(l.len)); R.lanes.push(l.lanes); R.speed.push(Math.round(l.speed)); R.cls.push(l.cls); R.oneway.push(l.oneway); R.round!.push(l.round); R.layer!.push(l.layer);
    let ni = -1;
    if (l.name) { ni = nameMap.get(l.name) ?? -1; if (ni < 0) { ni = R.names.length; R.names.push(l.name); nameMap.set(l.name, ni); } }
    R.nameIdx.push(ni);
    for (const v of l.pts) R.geom.push(r1(v));
    R.geomOff.push(R.geom.length / 2);
    q.lengthKm += l.len / 1000;
  }
  q.links = kept.length; q.nodes = R.nodeX.length;
  // --- semáforos: nó OSM mais próximo (<= 20 m) ---
  const sig = signalsLonLat.map(([lo, la]) => proj.toXY(lo, la));
  const cell = 50, grid = new Map<string, number[]>();
  R.nodeX.forEach((x, i) => { const k = Math.floor(x / cell) + ',' + Math.floor(R.nodeY[i] / cell); (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); });
  for (const [sx, sy] of sig) {
    let best = -1, bd = 400;
    for (let ix = -1; ix <= 1; ix++) for (let iy = -1; iy <= 1; iy++) {
      for (const i of grid.get(Math.floor(sx / cell) + ix + ',' + (Math.floor(sy / cell) + iy)) ?? []) {
        const d = (R.nodeX[i] - sx) ** 2 + (R.nodeY[i] - sy) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best >= 0) R.nodeSignal[best] = 1;
  }
  return { roads: R, quality: q };
}
