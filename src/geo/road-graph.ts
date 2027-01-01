import type { RoadsData } from './types.ts';
import { PointGrid } from './geom.ts';

/** Grafo viário direcionado (SoA) com CSR de saída. Cada link vira 1 (mão única) ou 2 arestas direcionadas. */
export class RoadGraph {
  readonly nN: number; readonly nE: number; readonly nL: number;
  readonly nodeX: Float32Array; readonly nodeY: Float32Array; readonly nodeSignal: Uint8Array;
  readonly eFrom: Int32Array; readonly eTo: Int32Array; readonly eLen: Float32Array;
  readonly eLanes: Uint8Array; readonly eCls: Uint8Array; readonly eLink: Int32Array; readonly eRev: Uint8Array; readonly eRound: Uint8Array;
  /** velocidade livre (m/s) — mutável (intervenção) */
  readonly eVf: Float32Array;
  /** 1 = via fechada pelo jogador */
  readonly closed: Uint8Array;
  /** 1 = a faixa da direita é só de ônibus */
  readonly busLane: Uint8Array;
  /** muda quando faixas de ônibus são pintadas ou apagadas (o desenho se refaz) */
  busLaneVersion = 0;
  /** muda quando alguma via ganha ou perde faixa */
  lanesVersion = 0;
  readonly outStart: Int32Array; readonly outEdges: Int32Array;
  /** links → arestas (fwd, bwd/-1) */
  readonly linkFwd: Int32Array; readonly linkBwd: Int32Array;
  readonly baseVf: Float32Array; readonly baseLanes: Uint8Array;
  readonly maxVf: number;
  private nodeGrid: PointGrid;
  /** comprimento da polilinha de cada link (geometria simplificada) */
  readonly linkPlen: Float32Array;

  constructor(readonly data: RoadsData) {
    const nN = (this.nN = data.nodeX.length), nL = (this.nL = data.a.length);
    this.nodeX = Float32Array.from(data.nodeX); this.nodeY = Float32Array.from(data.nodeY); this.nodeSignal = Uint8Array.from(data.nodeSignal);
    let nE = 0;
    for (let i = 0; i < nL; i++) nE += data.oneway[i] ? 1 : 2;
    this.nE = nE;
    this.eFrom = new Int32Array(nE); this.eTo = new Int32Array(nE); this.eLen = new Float32Array(nE);
    this.eLanes = new Uint8Array(nE); this.eCls = new Uint8Array(nE); this.eLink = new Int32Array(nE); this.eRev = new Uint8Array(nE); this.eRound = new Uint8Array(nE);
    this.eVf = new Float32Array(nE); this.closed = new Uint8Array(nE); this.busLane = new Uint8Array(nE);
    this.linkFwd = new Int32Array(nL).fill(-1); this.linkBwd = new Int32Array(nL).fill(-1);
    let e = 0, mx = 0;
    for (let i = 0; i < nL; i++) {
      const vf = (data.speed[i] / 3.6) * 0.85; // velocidade média livre ≈ 85% da sinalizada
      mx = Math.max(mx, vf);
      this.linkFwd[i] = e;
      this.eFrom[e] = data.a[i]; this.eTo[e] = data.b[i]; this.eLen[e] = data.len[i]; this.eLanes[e] = data.lanes[i]; this.eCls[e] = data.cls[i]; this.eLink[e] = i; this.eVf[e] = vf; e++;
      if (!data.oneway[i]) {
        this.linkBwd[i] = e;
        this.eFrom[e] = data.b[i]; this.eTo[e] = data.a[i]; this.eLen[e] = data.len[i]; this.eLanes[e] = data.lanes[i]; this.eCls[e] = data.cls[i]; this.eLink[e] = i; this.eRev[e] = 1; this.eVf[e] = vf; e++;
      }
    }
    if (data.round) for (let k = 0; k < nE; k++) this.eRound[k] = data.round[this.eLink[k]];
    this.maxVf = mx;
    this.baseVf = this.eVf.slice(); this.baseLanes = this.eLanes.slice();
    this.outStart = new Int32Array(nN + 1);
    for (let k = 0; k < nE; k++) this.outStart[this.eFrom[k] + 1]++;
    for (let i = 0; i < nN; i++) this.outStart[i + 1] += this.outStart[i];
    this.outEdges = new Int32Array(nE);
    const fill = this.outStart.slice(0, nN);
    for (let k = 0; k < nE; k++) this.outEdges[fill[this.eFrom[k]]++] = k;
    this.nodeGrid = new PointGrid(this.nodeX, this.nodeY, 150);
    this.linkPlen = new Float32Array(nL);
    const g = data.geom;
    for (let l = 0; l < nL; l++) { let p = 0; for (let i = data.geomOff[l] + 1; i < data.geomOff[l + 1]; i++) p += Math.hypot(g[i * 2] - g[(i - 1) * 2], g[i * 2 + 1] - g[(i - 1) * 2 + 1]); this.linkPlen[l] = p; }
  }

  private nodeLinks: number[][] | null = null;
  /** trechos ligados ao nó, nos dois sentidos */
  linksAt(n: number): number[] {
    if (!this.nodeLinks) { this.nodeLinks = Array.from({ length: this.nN }, () => []); for (let l = 0; l < this.nL; l++) { this.nodeLinks[this.data.a[l]].push(l); if (this.data.b[l] !== this.data.a[l]) this.nodeLinks[this.data.b[l]].push(l); } }
    return this.nodeLinks[n];
  }
  /** interseção (3 ou mais trechos, ou com semáforo) mais próxima, ou -1 */
  nearestJunction(x: number, y: number, maxDist: number): number {
    let best = -1, bd = Infinity;
    for (const n of this.nodesWithin(x, y, maxDist)) { const d = Math.hypot(this.nodeX[n] - x, this.nodeY[n] - y); if (d < bd && (this.nodeSignal[n] || this.linksAt(n).length > 2)) { bd = d; best = n; } }
    return best;
  }

  nearestNode(x: number, y: number, maxDist = 1e9): number { return this.nodeGrid.nearest(x, y, maxDist); }
  nodesWithin(x: number, y: number, r: number): number[] { return this.nodeGrid.within(x, y, r); }

  name(link: number): string { const i = this.data.nameIdx[link]; return i >= 0 ? this.data.names[i] : '(sem nome)'; }

  /** posição (x,y) a `dist` metros do início da aresta direcionada e; escreve em out. */
  pointAt(e: number, dist: number, out: [number, number]): void {
    const l = this.eLink[e], g = this.data.geom, s = this.data.geomOff[l], t = this.data.geomOff[l + 1];
    const n = t - s;
    const total = this.eLen[e];
    let d = Math.max(0, Math.min(dist, total));
    if (this.eRev[e]) d = total - d;
    let target = (d / total) * this.linkPlen[l];
    for (let i = 1; i < n; i++) {
      const x0 = g[(s + i - 1) * 2], y0 = g[(s + i - 1) * 2 + 1], x1 = g[(s + i) * 2], y1 = g[(s + i) * 2 + 1];
      const sl = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0));
      if (target <= sl || i === n - 1) { const f = sl ? Math.min(1, target / sl) : 0; out[0] = x0 + (x1 - x0) * f; out[1] = y0 + (y1 - y0) * f; return; }
      target -= sl;
    }
  }

  /** aresta mais próxima de (x,y) dentro de maxDist, testando polilinhas dos links (busca linear em grade de nós). */
  nearestLink(x: number, y: number, maxDist: number, /** só entre estes trechos */ among?: Iterable<number>): number {
    let best = -1, bd = maxDist * maxDist;
    const cand = new Set<number>(among);
    if (!among) for (const n of this.nodeGrid.within(x, y, maxDist + 400)) {
      for (let k = this.outStart[n]; k < this.outStart[n + 1]; k++) cand.add(this.eLink[this.outEdges[k]]);
      // arestas que chegam ao nó também (mão única inversa) são cobertas via links vizinhos
    }
    const g = this.data.geom;
    for (const l of cand) {
      const s = this.data.geomOff[l], t = this.data.geomOff[l + 1];
      for (let i = s + 1; i < t; i++) {
        const ax = g[(i - 1) * 2], ay = g[(i - 1) * 2 + 1], bx = g[i * 2], by = g[i * 2 + 1];
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
        let u = L2 ? ((x - ax) * dx + (y - ay) * dy) / L2 : 0; u = Math.max(0, Math.min(1, u));
        const ex = ax + u * dx - x, ey = ay + u * dy - y, d = ex * ex + ey * ey;
        if (d < bd) { bd = d; best = l; }
      }
    }
    return best;
  }

  /** faixas abertas aos carros */
  carLanes(e: number) { return this.busLane[e] ? Math.max(1, this.eLanes[e] - 1) : this.eLanes[e]; }

  /** muda a cada via fechada ou aberta */
  closedVersion = 0;
  setLinkClosed(link: number, closed: boolean) {
    this.closedVersion++;
    for (const e of [this.linkFwd[link], this.linkBwd[link]]) if (e >= 0) this.closed[e] = closed ? 1 : 0;
  }
  /** muda a cada via que troca de velocidade */
  speedVersion = 0;
  setLinkSpeedKmh(link: number, kmh: number) {
    this.speedVersion++;
    for (const e of [this.linkFwd[link], this.linkBwd[link]]) if (e >= 0) this.eVf[e] = (kmh / 3.6) * 0.85;
  }
  setLinkLanes(link: number, lanes: number) {
    this.lanesVersion++;
    for (const e of [this.linkFwd[link], this.linkBwd[link]]) if (e >= 0) this.eLanes[e] = lanes;
  }
}
