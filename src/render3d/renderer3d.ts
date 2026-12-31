import * as THREE from 'three';
import type { World } from '../sim/world.ts';
import { COVER_M } from '../servicos/services-system.ts';
import { coverColor, junctionCircle, ramp, SIDE_COLOR, type RenderState } from '../render/state.ts';
import { Viewport } from '../render/viewport.ts';
import { buildingAt, roofs, type BuildingCell, type BuildingStore } from '../predios/store.ts';
import { JAM_M, VK } from '../trafego/traffic-system.ts';
import { HEAT_M, type JunctionPreview } from '../trafego/previa.ts';
import type { Flow } from '../mandato/traffic-log.ts';
import { buildCellGeometry, buildingMaterial, cathedral, type ColorMode } from './buildings-mesh.ts';
import { CarPath, type CarPose } from './car-path.ts';
import { flatMat, LANE, linkWidth, polysGeometry } from './ground.ts';
import { FarRoads } from './far-roads.ts';
import { ZoneMap } from './zones.ts';
import { JAM, ROADS_K, RoadMesh } from './roads-mesh.ts';
import { busFar, busGeometry, personBody, personFar, personShirt, shelter, SHIRT, totemGeometry, totemMaterial, WALL_PAINT } from './street-models.ts';
import { ARM_Y, boxes, HEAD_H, lensShift, merge, signalHead, signalHeadFar, signalLens, signalLensFar, signalPole, signalPost, UNITS, unitGlass, unitModel, workModel } from './models.ts';
import { findSite, inSite, inTheWay, SiteSearch, type Site } from './sites.ts';

const RAD = Math.PI / 180, FOV = 38;
const MOBILE = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const LANDMARK = /Catedral Metropolitana Bas[ií]lica/i;
const hash = (a: number) => { let h = Math.imul(a + 11, 2654435761); h ^= h >>> 15; h = Math.imul(h, 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

interface LotObj { group: THREE.Group; used: number }
/** lite: volume simples, montado primeiro; full: com paredes, janelas e telhados, só quando a célula está perto */
interface CellObj { lite: THREE.Mesh; full: THREE.Mesh | null; fullUsed: number; trees: THREE.InstancedMesh | null; planted: boolean; extra: THREE.Object3D[]; used: number }
/** pixels por metro a partir dos quais a célula mostra o modelo completo (e abaixo dos quais volta ao simples) */
const FULL_ON = 0.62, FULL_OFF = 0.52;

/** O mapa (WebGL): Viewport (cx, cy, k = px/m no centro) + inclinação e rotação. De longe, a câmera sobe sozinha até quase a vista de cima. */
export class Renderer3D {
  pitch = 58; bearing = 0;
  colorMode: ColorMode = 'realista';
  private gl: THREE.WebGLRenderer; private scene = new THREE.Scene(); private cam = new THREE.PerspectiveCamera(FOV, 1, 1, 1e5);
  private sun = new THREE.DirectionalLight('#fff', 2.6); private hemi = new THREE.HemisphereLight('#cfe3ff', '#8c8266', 1.6);
  private uni = { uNight: { value: 0 }, uLit: { value: 0.3 }, uClean: { value: 0 } };
  private bmat = buildingMaterial(this.uni); private cells = new Map<string, CellObj>(); private frameNo = 0;
  private roads!: RoadMesh; private far!: FarRoads; private farMinor!: FarRoads; private path!: CarPath; private roadsT = 0; private linksOf = new Map<string, number[]>(); private parks = new Map<string, number[]>();
  private cars: THREE.InstancedMesh; private buses: THREE.InstancedMesh; private people: THREE.InstancedMesh; private pins: THREE.InstancedMesh; private pinPos: number[] = [];
  private treeGeo = treeGeometry(MOBILE ? 0 : 1); private treeMid = treeGeometry(0); private treeFar = treeFarGeometry();
  private near3d = { bus: busGeometry(), person: personShirt(), car: carGeometry(), head: signalHead(), lens: signalLens() }; private far3d = { bus: busFar(), person: personFar(), car: boxes([[4.3, 1.25, 1.8, 0, 0.7, 0, '#ffffff']]), head: signalHeadFar(), lens: signalLensFar() }; private treeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  private overlay = new THREE.Group(); private overlayKey = ''; private hover = new THREE.Group(); private hoverKey = ''; private ghost: THREE.Group | null = null; private sectors: THREE.Mesh | null = null; private sectorsKey = '';
  private lotObjs = new Map<string, LotObj>(); private lotFill = flatMat({ color: '#9a9672' }); private lotLine = new THREE.LineBasicMaterial({ color: '#6f6955', transparent: true, opacity: 0.75, depthWrite: false });
  private shadowKey = ''; private world!: World; private ray = new THREE.Raycaster(); private poles: { e: number; x: number; y: number; z: number; dx: number; dy: number; wide: boolean }[] = [];
  /** semáforo: braço de 4 m, braço de 6 m, coluna simples (longe), grupo focal e foco aceso */
  private post4: THREE.InstancedMesh; private post6: THREE.InstancedMesh; private pole: THREE.InstancedMesh; private heads: THREE.InstancedMesh; private lights: THREE.InstancedMesh;
  /** unidades do jogador (`u` + índice) e obras em andamento (`w` + número) */
  private units = new Map<string, { site: Site; model: THREE.Group; at?: (p: number) => void }>();
  /** de perto: corpo das pessoas (dois tipos × dois passos), pontos de ônibus e placas das unidades que já existem */
  private bodies: THREE.InstancedMesh[]; private shelters!: THREE.InstancedMesh; private totems: THREE.InstancedMesh[] = []; private totemMat = [0, 1, 2, 3].map(totemMaterial); private facOf = new Map<string, number[]>();
  private zones: ZoneMap | null = null; private statics: THREE.Object3D[] = []; private selected: { cell: BuildingCell; b: number } | null = null;

  constructor(readonly canvas: HTMLCanvasElement, private vp: Viewport, private store: BuildingStore, private lots: BuildingStore) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.localClippingEnabled = true; this.gl.shadowMap.enabled = !MOBILE; this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.shadowMap.autoUpdate = false;
    this.sun.castShadow = !MOBILE; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.6;
    this.scene.fog = new THREE.Fog('#a9c8e6', 1000, 5000); this.scene.background = new THREE.Color('#a9c8e6');
    const inst = (g: THREE.BufferGeometry, n: number, night = '#000') => { const m = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: night }), n); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.setColorAt(0, new THREE.Color()); m.instanceColor!.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.count = 0; return m; };
    this.cars = inst(this.near3d.car, 16000); this.buses = inst(this.far3d.bus, 1500);
    this.people = inst(this.far3d.person, 16000); this.bodies = [['#c99a78', '#3a2a20', '#33415c'], ['#8a5a3c', '#17130f', '#6b6257']].flatMap(([a, b, c]) => [inst(personBody(1, a, b, c), 3000), inst(personBody(-1, a, b, c), 3000)]);
    this.pins = inst(pinGeometry(), 2000);
    this.post4 = inst(signalPost(4), 1500); this.post6 = inst(signalPost(6), 1500); this.pole = inst(signalPole(), 1500); this.heads = inst(this.near3d.head, 4500); this.lights = inst(this.near3d.lens, 4500); (this.lights.material as THREE.Material).dispose(); this.lights.material = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.scene.add(this.sun, this.sun.target, this.hemi, this.cars, this.buses, this.people, ...this.bodies, this.pins, this.post4, this.post6, this.pole, this.heads, this.lights, this.overlay, this.hover);
  }

  bind(w: World) {
    this.world = w; this.mv.key = ''; this.lanes = new Uint8Array(0);
    for (const o of this.statics) { this.scene.remove(o); (o as THREE.Mesh).geometry?.dispose(); }
    this.zones?.dispose(); this.zones = null; this.statics = []; this.overlayKey = this.sectorsKey = this.hoverKey = ''; this.linksOf.clear(); this.parks.clear(); this.selected = null;
    for (const u of this.units.values()) this.scene.remove(u.model); this.units.clear();
    for (const k of [...this.cells.keys()]) this.drop(k);
    const flat = (g: THREE.BufferGeometry, order: number) => { const m = new THREE.Mesh(g, flatMat({ vertexColors: true })); m.renderOrder = order; m.receiveShadow = true; m.frustumCulled = false; this.scene.add(m); this.statics.push(m); return m; };
    const base = new THREE.PlaneGeometry(9e4, 9e4).rotateX(-Math.PI / 2), pl = new THREE.Mesh(base, flatMat({ color: '#8c9668' })); pl.renderOrder = -100; pl.receiveShadow = true; this.scene.add(pl); this.statics.push(pl);
    const S = w.city.sectors, urb = S.id.map((_, i) => i).filter((i) => S.urban[i] && S.areaKm2[i] < 3), soil = new THREE.Color('#a89f8a');
    flat(polysGeometry(S.ring, S.ringOff, urb, () => soil), -90);
    const L = w.city.landuse, cols: [RegExp, string][] = [[/water|reservoir/, '#4d7f9e'], [/forest|wood|nature_reserve/, '#4d6b38'], [/park|garden|recreation|cemetery|grass|meadow|village_green/, '#7c9a55'], [/pitch/, '#6c9a55'], [/farmland|orchard/, '#9aa062'], [/industrial/, '#9d9890'], [/commercial|retail/, '#a89e90']];
    const pick = (k: string) => cols.findIndex(([r]) => r.test(k)), ids = L.kind.map((_, i) => i).filter((i) => pick(L.kind[i]) >= 0).sort((a, b) => pick(L.kind[b]) - pick(L.kind[a]));
    // ordem: zonas amplas embaixo, mata e água por cima
    flat(polysGeometry(L.ring, L.off, ids, (i) => new THREE.Color(cols[pick(L.kind[i])][1])), -80);
    if (w.city.zones) { this.zones = new ZoneMap(w.city.zones, L); this.scene.add(this.zones.group); this.statics.push(this.zones.group); }
    this.buildRoads();
    const cs = this.store.index?.cell ?? 1000, g = w.graph; this.placeStreet(cs);
    for (let l = 0; l < g.nL; l++) {
      if (g.data.cls[l] < 1) continue;
      const m = (g.data.geomOff[l] + g.data.geomOff[l + 1]) >> 1, k = `${Math.floor(g.data.geom[m * 2] / cs)}_${Math.floor(g.data.geom[m * 2 + 1] / cs)}`;
      const a = this.linksOf.get(k); if (a) a.push(l); else this.linksOf.set(k, [l]);
    }
    for (let i = 0; i < L.kind.length; i++) { // árvores de mata/parque, sorteadas dentro do polígono
      const wood = /forest|wood|nature/.test(L.kind[i]); if (!wood && !/leisure_park|leisure_garden|nature_reserve/.test(L.kind[i])) continue;
      const a = L.off[i], b = L.off[i + 1]; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let v = a; v < b; v++) { x0 = Math.min(x0, L.ring[v * 2]); x1 = Math.max(x1, L.ring[v * 2]); y0 = Math.min(y0, L.ring[v * 2 + 1]); y1 = Math.max(y1, L.ring[v * 2 + 1]); }
      const big = (x1 - x0) * (y1 - y0) > 60000, st = wood || big ? 11 : 24; // parques grandes de Maringá são mata fechada
      if ((x1 - x0) * (y1 - y0) > 9e6) continue;
      for (let gx = x0; gx < x1; gx += st) for (let gy = y0; gy < y1; gy += st) {
        const s = Math.round(gx * 31 + gy * 57 + i), x = gx + hash(s) * st, y = gy + hash(s + 9999) * st;
        let ins = false; for (let p = a, q = b - 1; p < b; q = p++) { const yi = L.ring[p * 2 + 1], yj = L.ring[q * 2 + 1]; if ((yi > y) !== (yj > y) && x < ((L.ring[q * 2] - L.ring[p * 2]) * (y - yi)) / (yj - yi) + L.ring[p * 2]) ins = !ins; }
        if (!ins) continue;
        const k = `${Math.floor(x / cs)}_${Math.floor(y / cs)}`, arr = this.parks.get(k); if (arr) arr.push(x, y); else this.parks.set(k, [x, y]);
      }
    }
  }

  private lanesV = 0; private lanesSeen = 0; private lanesT = 0; private lanes = new Uint8Array(0);
  /** malha viária na largura das faixas de agora; refeita quando o jogador abre ou fecha faixa */
  private buildRoads() {
    const w = this.world, g = w.graph, old = this.lanes; for (const o of [this.roads?.group, this.far?.mesh, this.farMinor?.mesh]) if (o) { this.scene.remove(o); this.statics = this.statics.filter((s) => s !== o); }
    this.roads?.dispose(); this.far?.dispose(); this.farMinor?.dispose();
    this.roads = new RoadMesh(w); this.path = new CarPath(w, this.roads); this.far = new FarRoads(w, this.roads, JAM); this.farMinor = new FarRoads(w, this.roads, JAM, true);
    for (const o of [this.roads.group, this.far.mesh, this.farMinor.mesh]) { this.scene.add(o); this.statics.push(o); }
    this.roadsT = 0; this.overlayKey = this.hoverKey = this.drawn = ''; this.lanesV = g.lanesVersion; this.lanes = g.eLanes.slice(); this.placeSignals();
    // árvores e calçada do trecho alargado
    if (old.length === g.nE) for (let l = 0; l < g.nL; l++) if (old[g.linkFwd[l]] !== g.eLanes[g.linkFwd[l]]) this.rebuildAround({ x: (g.nodeX[g.data.a[l]] + g.nodeX[g.data.b[l]]) / 2, y: (g.nodeY[g.data.a[l]] + g.nodeY[g.data.b[l]]) / 2 });
  }

  /** ponto da calçada mais perto de (x, y) e a direção para `put`, com a rua à esquerda */
  private sidewalk(x: number, y: number, reach: number): [number, number, number, number] | null {
    const w = this.world, d = w.graph.data, l = w.graph.nearestLink(x, y, reach); if (l < 0) return null; let bd = Infinity, px = 0, py = 0, ux = 1, uy = 0;
    for (let i = d.geomOff[l] + 1; i < d.geomOff[l + 1]; i++) {
      const ax = d.geom[i * 2 - 2], ay = d.geom[i * 2 - 1], ex = d.geom[i * 2] - ax, ey = d.geom[i * 2 + 1] - ay, L = Math.hypot(ex, ey); if (L < 0.1) continue;
      const end = Math.min(0.5, 9 / L), t = Math.max(end, Math.min(1 - end, ((x - ax) * ex + (y - ay) * ey) / (L * L))), qx = ax + ex * t, qy = ay + ey * t, D = Math.hypot(qx - x, qy - y); if (D < bd) { bd = D; px = qx; py = qy; ux = ex / L; uy = ey / L; }
    }
    if ((x - px) * uy - (y - py) * ux < 0) { ux = -ux; uy = -uy; } // o lado pedido fica à direita
    const off = linkWidth(w, l) / 2 + 1.7; return [px + uy * off, py - ux * off, ux, uy];
  }
  /** pontos de ônibus e placas das unidades que já existem: fixos, montados uma vez */
  private placeStreet(cs: number) {
    type P = [number, number, number, number]; const w = this.world, F = w.city.facilities, S = new Map<string, P>(), T: P[][] = [[], [], [], []]; this.facOf.clear();
    for (const l of w.transit.lines) l.stopX.forEach((x, i) => { const k = `${Math.round(x / 25)},${Math.round(l.stopY[i] / 25)}`; if (S.has(k)) return; const p = this.sidewalk(x, l.stopY[i], 40); if (p) S.set(k, p); });
    F.x.forEach((x, i) => { if (F.source[i] === 'player' || F.type[i] > 3) return; const k = `${Math.floor(x / cs)}_${Math.floor(F.y[i] / cs)}`, a = this.facOf.get(k); if (a) a.push(i); else this.facOf.set(k, [i]); const p = this.sidewalk(x, F.y[i], 160); if (p) T[F.type[i]].push(p); });
    const make = (g: THREE.BufferGeometry, m: THREE.Material, L: P[]) => { const o = new THREE.InstancedMesh(g, m, Math.max(1, L.length)), M = new THREE.Matrix4(); L.forEach(([x, y, dx, dy], i) => o.setMatrixAt(i, M.makeRotationY(Math.atan2(dy, dx)).setPosition(x, 0, -y))); o.count = L.length; o.userData.at = L; o.frustumCulled = false; o.visible = false; this.scene.add(o); this.statics.push(o); return o; };
    this.shelters = make(shelter(), new THREE.MeshLambertMaterial({ vertexColors: true }), [...S.values()]); this.totems = T.map((L, t) => make(totemGeometry(), this.totemMat[t], L)); this.totemSize = 0;
  }

  /** vistas de mais longe, as placas crescem para continuar legíveis */
  private totemSize = 0;
  private sizeTotems() { const z = Math.round(Math.max(1, Math.min(2.6, 6 / this.vp.k)) * 5) / 5; if (z === this.totemSize) return; this.totemSize = z; const M = new THREE.Matrix4(), S = new THREE.Vector3(z, z, z); for (const o of this.totems) { (o.userData.at as number[][]).forEach(([x, y, dx, dy], i) => o.setMatrixAt(i, M.makeRotationY(Math.atan2(dy, dx)).scale(S).setPosition(x, 0, -y))); o.instanceMatrix.needsUpdate = true; } }

  private signalsV = 0;
  private placeSignals() {
    this.signalsV = this.world.traffic.nodes.version;
    // semáforo na faixa de retenção, à direita de quem chega
    const w = this.world, p: [number, number] = [0, 0], q: [number, number] = [0, 0]; this.poles = [];
    for (const A of w.traffic.nodes.approaches) for (const e of A) {
      const G = w.graph, L = G.eLen[e], at = Math.max(L * 0.4, L - this.roads.stopDist(e)); G.pointAt(e, at, p); G.pointAt(e, Math.max(0, at - 4), q);
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1, dx = (p[0] - q[0]) / d, dy = (p[1] - q[1]) / d, off = linkWidth(w, G.eLink[e]) / 2 + 0.7;
      this.poles.push({ e, x: p[0] + dy * off, y: p[1] - dx * off, z: this.path.z(e, at), dx, dy, wide: G.carLanes(e) >= 3 });
    }
  }

  /** resolução adaptável: se o aparelho não acompanha, desenha menos pixels; quando sobra folga, volta */
  private ratio = 1; private sharp = 1; private ema = 16; private slow = 0; private calmF = 0; private ups = 0; private lastF = 0;
  private adapt(now: number) {
    const dt = now - this.lastF; this.lastF = now; if (dt > 90 || dt < 1) return; // pausa ou travada isolada não conta
    this.ema += (dt - this.ema) * 0.08; this.slow = this.ema > 25 ? this.slow + 1 : 0; this.calmF = this.ema < 18.5 ? this.calmF + 1 : 0;
    const to = this.slow > 25 && this.sharp > 0.6 ? this.sharp - 0.2 : this.calmF > 400 && this.sharp < 1 && this.ups < 2 ? this.sharp + 0.2 : 0; if (!to) return;
    if (to > this.sharp) this.ups++; this.sharp = Math.min(1, to); this.slow = this.calmF = 0; this.ema = 20; this.gl.setPixelRatio(Math.max(MOBILE ? 0.9 : 0.75, this.ratio * this.sharp));
  }
  resize(w: number, h: number, dpr: number) { this.drawn = ''; this.ratio = Math.min(dpr, MOBILE ? 1.5 : 2); this.gl.setPixelRatio(this.ratio * this.sharp); this.gl.setSize(w, h, false); this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px'; }

  // ---------------- câmera e gestos ----------------
  private get dist() { return this.vp.h / 2 / Math.tan((FOV * RAD) / 2) / this.vp.k; }
  /** 0 = cidade toda, 1 = perto */
  private get near() { return smooth(0.06, 0.3, this.vp.k); }
  /** inclinação de fato: limitada quando a cidade toda está à vista */
  get tilt() { return Math.min(this.pitch, 10 + 55 * this.near); }
  updateCamera() {
    const { vp, cam } = this, D = this.dist, p = this.tilt * RAD, b = this.bearing * RAD, fx = Math.sin(b), fy = Math.cos(b);
    cam.aspect = vp.w / vp.h; cam.near = Math.max(0.5, D * 0.04); cam.far = D * 8 + 4000;
    cam.position.set(vp.cx - fx * D * Math.sin(p), D * Math.cos(p), -(vp.cy - fy * D * Math.sin(p)));
    cam.up.set(0, 1, 0); cam.lookAt(vp.cx, 0, -vp.cy); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  }
  private setRay(sx: number, sy: number) { this.updateCamera(); this.ray.setFromCamera(new THREE.Vector2((sx / this.vp.w) * 2 - 1, 1 - (sy / this.vp.h) * 2), this.cam); return this.ray.ray; }
  /** ponto do chão sob o pixel (mundo), limitado para não disparar perto do horizonte */
  ground(sx: number, sy: number): [number, number] {
    const r = this.setRay(sx, sy), t = r.direction.y < -1e-3 ? Math.min(-r.origin.y / r.direction.y, this.dist * 5) : this.dist * 5;
    return [r.origin.x + r.direction.x * t, -(r.origin.z + r.direction.z * t)];
  }
  /** pixel de um ponto do chão, ou null se está atrás da câmera */
  screen(x: number, y: number): [number, number] | null { this.updateCamera(); const v = new THREE.Vector3(x, 0, -y).project(this.cam); return v.z > 1 ? null : [((v.x + 1) / 2) * this.vp.w, ((1 - v.y) / 2) * this.vp.h]; }
  /** projeção rápida, com a câmera do último quadro: out = [x, y, escala relativa ao centro] */
  project = (x: number, y: number, z: number, out: Float64Array): boolean => {
    const v = this.cam.matrixWorldInverse.elements, p = this.cam.projectionMatrix.elements, Z = -y, ex = v[0] * x + v[4] * z + v[8] * Z + v[12], ey = v[1] * x + v[5] * z + v[9] * Z + v[13], ez = v[2] * x + v[6] * z + v[10] * Z + v[14]; if (ez > -1) return false;
    out[0] = ((p[0] * ex) / -ez + 1) * 0.5 * this.vp.w; out[1] = (1 - (p[5] * ey) / -ez) * 0.5 * this.vp.h; out[2] = this.dist / -ez; return true;
  };
  pan(x0: number, y0: number, x1: number, y1: number) { const a = this.ground(x0, y0), b = this.ground(x1, y1), m = (this.vp.h * 0.5) / this.vp.k, c = (v: number) => Math.max(-m, Math.min(m, v)); this.vp.cx += c(a[0] - b[0]); this.vp.cy += c(a[1] - b[1]); this.vp.version++; }
  zoomAt(sx: number, sy: number, f: number) { const a = this.ground(sx, sy); this.vp.k = Math.max(0.03, Math.min(14, this.vp.k * f)); const b = this.ground(sx, sy); this.vp.cx += a[0] - b[0]; this.vp.cy += a[1] - b[1]; this.vp.version++; }
  rotate(db: number, dp: number) { this.bearing = (this.bearing + db + 360) % 360; this.pitch = Math.max(4, Math.min(65, this.tilt + dp)); this.vp.version++; }
  pickBuilding(sx: number, sy: number) { if (this.uni.uClean.value > 0.5) return null; /* de longe as casas somem: o toque é da rua */ const r = this.setRay(sx, sy); const h = this.store.pickRay(r.origin.x, -r.origin.z, r.origin.y, r.direction.x, -r.direction.z, r.direction.y); return h && this.cleared(h.cell).has(h.b) ? null : h; }
  select(s: { cell: BuildingCell; b: number } | null) { this.selected = s; this.overlayKey = this.drawn = ''; this.roadsT = 0; }
  /** refaz as marcações já no próximo quadro */
  refresh() { this.overlayKey = this.drawn = ''; this.roadsT = 0; }
  setColorMode(m: ColorMode) { this.colorMode = m; for (const k of [...this.cells.keys()]) this.drop(k); }

  // ---------------- vista de longe ----------------
  /** o mapa limpo está à vista */
  get clean() { return this.uni.uClean.value > 0.5; }
  private cleaning(s: RenderState) {
    const c = this.zones && s.showZones && !this.plain && this.colorMode === 'realista' ? 1 - smooth(0.26, 0.34, this.vp.k) : 0; this.uni.uClean.value = c;
    this.zones?.show(s.layer === 'trafego' ? c : 0, this.uni.uNight.value, this.vp.k); this.far.tint(c, this.uni.uNight.value); this.farMinor.tint(c, this.uni.uNight.value);
  }

  // ---------------- quadro ----------------
  /** visita a uma obra: sem cores de camada nem marcações por cima */
  plain = false;
  /** de onde olhar uma unidade (`u3`) ou obra (`w1`); null enquanto ela não está no mapa */
  unitSpot(id: string, k: number) { for (const [key, u] of this.units) if (key.startsWith(id + '|')) return this.siteSpot(u.site, k); return null; }
  /** terrenos à venda em volta de um ponto */
  search(type: number, x: number, y: number, r: number, zone?: { x: number; y: number; r: number }) { const lv = this.roads.levels; return new SiteSearch(this.world, type, x, y, r, this.store, this.lots, [...this.units.values()].map((u) => u.site), (l) => lv.raised(l), zone); }
  siteSpot(s: Site, k: number) { return { x: s.x - s.nx * 11, y: s.y - s.ny * 11, k: k * Math.min(1, 32 / s.w), pitch: 56, bearing: (Math.atan2(-s.nx, -s.ny) / RAD + 24 + 360) % 360 }; }
  /** de onde olhar o semáforo de um cruzamento: como quem chega de carro, de preferência pela via mais larga */
  signalSpot(nodes: number[], k: number) {
    const g = this.world.graph; if (this.signalsV !== this.world.traffic.nodes.version) return null; const P = this.poles.filter((p) => nodes.includes(g.eTo[p.e])); if (!P.length) return null;
    this.rebuildAround(P[0]); // tira as árvores da frente do semáforo novo
    // vista livre: nem viaduto nem prédio entre a câmera e o semáforo
    const d = g.data, up: number[] = [], lv = this.roads.levels, X = P[0].x, Y = P[0].y, pitch = 63, slope = 1 / Math.tan(pitch * RAD);
    for (let l = 0; l < g.nL; l++) if (lv.raised(l)) for (let q = 0; q <= g.linkPlen[l]; q += 5) { const h = lv.at(l, q); if (h < 1.5) continue; const e = g.linkFwd[l], p: [number, number] = [0, 0]; g.pointAt(e, (q / g.linkPlen[l]) * g.eLen[e], p); if (Math.hypot(p[0] - X, p[1] - Y) < 160) up.push(p[0], p[1], h, linkWidth(this.world, l) / 2 + 1.5); }
    const cells = this.store.keysNear(X, Y, 120).map((c) => this.store.cells.get(c)).filter((c) => !!c), blocked = (l: (typeof P)[number], b: number) => {
      let n = 0; for (let t = 3; t < 60; t += 3) { const x = l.x - Math.sin(b * RAD) * t, y = l.y - Math.cos(b * RAD) * t, z = l.z + 1.5 + t * slope; for (let i = 0; i < up.length; i += 4) if (up[i + 2] - l.z > 1 && up[i + 2] + 1 > z && Math.hypot(up[i] - x, up[i + 1] - y) < up[i + 3]) { n++; break; } if (cells.some((c) => buildingAt(c, x, y, z) >= 0)) n++; } return n; };
    let best = { l: P[0], b: 0 }, bs = Infinity;
    for (const l of P) for (const o of [10, -14, 32, -34]) { const b = Math.atan2(l.dx, l.dy) / RAD + o, c = blocked(l, b) * 10 + (l.wide ? 0 : 3) + Math.abs(o) / 12; if (c < bs) { bs = c; best = { l, b }; } }
    const { l, b } = best; return { x: l.x + l.dx * 5 - l.dy * 2.5, y: l.y + l.dy * 5 + l.dx * 2.5, k, pitch, bearing: (b + 360) % 360 };
  }
  private drawn = ''; private drawnAt = 0; private kLast = 0; private zoomT = 0;
  frame(s: RenderState, lead: number) {
    // nada mudou desde o último quadro (jogo pausado, câmera parada): a tela já está certa. Por segurança, redesenha 3 vezes por segundo.
    const T0 = performance.now(), v = this.vp, key = `${v.cx},${v.cy},${v.k},${this.pitch},${this.bearing},${this.world.clock.t},${lead},${this.store.version},${this.lots.version},${this.world.traffic.nodes.version},${this.world.graph.lanesVersion},${this.world.city.facilities.x.length},${this.world.services.projects.map((p) => p.id).join()},${this.plain},${this.colorMode},${this.preview ? this.preview.t + this.preview.lead : ''},${this.replay?.t ?? ''},${JSON.stringify(s)}`;
    if (v.k !== this.kLast) { this.kLast = v.k; this.zoomT = T0; }
    if (key === this.drawn && !this.busy && T0 - this.drawnAt < 330) { this.lastF = T0; return; }
    this.drawn = key; this.drawnAt = T0; this.adapt(T0);
    if (this.plain) s = { ...s, layer: 'trafego', zone: null, sides: null, selectedNodes: [], line: -1, ghost: null, plots: [], hoverLink: -1, hoverNodes: [] };
    const now = performance.now(), { vp, world: w } = this; this.frameNo++;
    this.updateCamera(); this.light(this.replay ? this.replay.t / 3600 : w.clock.hour + lead / 3600, !!s.zone); this.cleaning(s);
    // refazer as ruas trava a tela por um instante: primeiro o painel responde, e toques seguidos viram uma obra só
    if (this.lanesV !== w.graph.lanesVersion) { if (this.lanesSeen !== w.graph.lanesVersion) { this.lanesSeen = w.graph.lanesVersion; this.lanesT = T0; } else if (T0 - this.lanesT > 250) this.buildRoads(); }
    if (this.signalsV !== w.traffic.nodes.version) { this.roads.refreshPaint(); this.placeSignals(); }
    if (now - this.roadsT > 350 || (vp.k >= ROADS_K) !== this.roads.group.visible) { this.roadsT = now; const on = s.layer === 'trafego', C = this.replay?.wide ? this.replay.flow.jam : w.traffic.congestion; this.roads.detail(vp.k); if (vp.k >= ROADS_K) this.roads.update(on, C); this.far.update(vp.k, on, C); this.farMinor.update(vp.k, on, C); this.sectorLayer(s); this.drawOverlay(s); }
    this.stream(s); this.streamLots(s.showLots);
    this.placeUnits(s); this.moving(s, lead); this.drawHeat(now); this.drawHover(s);
    this.gl.render(this.scene, this.cam);
    void vp;
  }

  /** replay: hora mostrada (s do dia) e movimento gravado. `wide` = a gravação cobre a cidade toda, e nenhum carro de agora aparece */
  replay: { t: number; flow: Flow; wide: boolean } | null = null;
  /** replay do cruzamento aberto: carros, sinais e calor vêm dele */
  preview: JunctionPreview | null = null;
  private heat: { of: JunctionPreview; shape: string; mesh: THREE.Mesh; at: number } | null = null;
  /** mapa de calor sobre as faixas de quem chega: verde anda, vermelho-escuro passa quase o tempo todo parado */
  private drawHeat(now: number) {
    const p = this.preview, h = this.heat; if (h && (h.of !== p || h.shape !== p.shape)) { this.scene.remove(h.mesh); h.mesh.geometry.dispose(); (h.mesh.material as THREE.Material).dispose(); this.heat = null; } if (!p) return;
    if (!this.heat) {
      const g = this.world.graph, pos: number[] = [], a: [number, number] = [0, 0], b: [number, number] = [0, 0];
      for (const { e, chain, heat } of p.heat) {
        const row = (i: number) => { // corte da pista a i×8 m da retenção
          let d = this.roads.stopDist(e) + i * HEAT_M, c = chain.length - 1; while (c > 0 && d > g.eLen[chain[c]]) d -= g.eLen[chain[c--]];
          const x = chain[c], L = g.eLen[x], at = Math.max(1, Math.min(L - 1, L - d)); g.pointAt(x, Math.max(0, at - 1), a); g.pointAt(x, at + 1, b); const D = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / D, dy = (b[1] - a[1]) / D, W = g.eLanes[x] * LANE, l0 = g.linkBwd[g.eLink[x]] >= 0 ? 0.15 : -W / 2, l1 = l0 + W - 0.15, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, z = this.path.z(x, at) + 0.12;
          return [mx + dy * l0, z, -(my - dx * l0), mx + dy * l1, z, -(my - dx * l1)];
        };
        for (let i = 0, A = row(0); i < heat.length; i++) { const B = row(i + 1); pos.push(...A, ...B); A = B; }
      }
      const n = pos.length / 12, idx: number[] = []; for (let i = 0; i < n; i++) { const o = i * 4; idx.push(o, o + 1, o + 3, o, o + 3, o + 2); }
      const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); G.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 16), 4)); G.setIndex(idx);
      const mesh = new THREE.Mesh(G, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide })); mesh.renderOrder = -39; mesh.frustumCulled = false; this.scene.add(mesh); this.heat = { of: p, shape: p.shape, mesh, at: 0 };
    }
    const H = this.heat; if (now - H.at < 120) return; H.at = now; const col = H.mesh.geometry.getAttribute('color') as THREE.BufferAttribute, C = col.array as Float32Array; let o = 0;
    const put = (v: number, end: number) => { const x = Math.max(0, Math.min(3.999, v * 6)), i = Math.floor(x), f = x - i, A = JAM[i + 1], B = JAM[i + 2 > 5 ? 5 : i + 2]; for (let k = 0; k < 2; k++) { C[o++] = A.r + (B.r - A.r) * f; C[o++] = A.g + (B.g - A.g) * f; C[o++] = A.b + (B.b - A.b) * f; C[o++] = 0.72 * end; } };
    for (const { heat: h } of p.heat) { const at = (i: number) => (h[Math.max(0, i - 1)] + h[Math.min(h.length - 1, i)]) / 2, fade = (i: number) => Math.min(1, (h.length - i) / 5); for (let i = 0; i < h.length; i++) { put(at(i), fade(i)); put(at(i + 1), fade(i + 1)); } }
    col.needsUpdate = true;
  }

  /** lit: área de um pedido em destaque; o chão fica claro o bastante para ler as cores, mesmo à noite */
  private light(hour: number, lit = false) {
    const day = (hour - 5.8) / 12.8, el = Math.sin(day * Math.PI) * 68, night = 1 - smooth(-7, 9, day < -0.15 || day > 1.15 ? -30 : el), dusk = smooth(-6, 4, el) * (1 - smooth(8, 26, el));
    this.uni.uNight.value = night; this.uni.uLit.value = hour >= 23 || hour < 5 ? 0.1 : hour < 6.8 ? 0.3 : 0.5;
    const sky = new THREE.Color('#9fc3e6').lerp(new THREE.Color('#e9b383'), dusk * 0.75).lerp(new THREE.Color('#0e1626'), night);
    (this.scene.background as THREE.Color).copy(sky); const fog = this.scene.fog as THREE.Fog; fog.color.copy(sky);
    const R = this.radius; const open = (1 - this.near) * 1e5; fog.near = this.dist * 0.6 + R * 0.7 + open; fog.far = this.dist + R * 1.6 + open * 2;
    // hemisfério sul: o sol passa pelo norte
    const a = Math.max(0.03, Math.min(0.97, day)) * Math.PI, e = Math.max(night > 0.6 ? 50 : 7, el) * RAD, dir = new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e), -Math.sin(a) * Math.cos(e) * 0.8).normalize();
    this.sun.color.set('#fff3df').lerp(new THREE.Color('#ff9a55'), dusk * 0.8).lerp(new THREE.Color('#7f9ad6'), night); this.sun.intensity = 2.7 - 2.35 * night; this.hemi.intensity = 1.75 - (lit ? 0.35 : 1.3) * night;
    const half = Math.max(140, Math.min(1100, (this.vp.h / this.vp.k) * 0.9)), q = half * 0.25, tx = Math.round(this.vp.cx / q) * q, ty = Math.round(this.vp.cy / q) * q;
    const key = `${tx}|${ty}|${half.toFixed(0)}|${Math.round(hour * 4)}|${this.cells.size}|${[...this.cells.keys()].join()}`;
    // enquanto as células chegam, refaz as sombras no máximo 4 vezes por segundo
    if (key !== this.shadowKey && (!this.busy || performance.now() - this.shadowAt > 250)) {
      this.shadowKey = key; this.shadowAt = performance.now(); this.sun.target.position.set(tx, 0, -ty); this.sun.position.set(tx, 0, -ty).addScaledVector(dir, 2500); const c = this.sun.shadow.camera; c.left = c.bottom = -half; c.right = c.top = half; c.near = 100; c.far = 5000; c.updateProjectionMatrix();
      this.sun.target.updateMatrixWorld(); this.gl.shadowMap.needsUpdate = true;
    }
  }

  private shadowAt = 0;

  /** raio (m) em que prédios são carregados ao redor do centro */
  private get radius() { return Math.max(700, Math.min(MOBILE ? 1500 : 3000, (Math.hypot(this.vp.w, this.vp.h) / this.vp.k) * 0.9)); }

  private stream(s: RenderState) {
    const { vp } = this, on = s.showLots && vp.k > 0.09;
    const keys = on ? this.store.keysNear(vp.cx, vp.cy, this.radius) : [];
    // uma tarefa pesada por quadro. Primeiro o volume simples de tudo; paredes, telhados e árvores só com o zoom parado.
    let jobs = 1; const trees = vp.k > (this.zones && s.showZones ? 0.3 : 0.22), calm = performance.now() - this.zoomT > 160; this.busy = false;
    for (const c of this.store.request(keys)) {
      let o = this.cells.get(c.key); if (!o) { if (jobs-- <= 0) { this.busy = true; continue; } o = this.build(c); }
      o.used = this.frameNo; for (const e of o.extra) e.visible = true;
      const q = this.sharpness(c), want = q > (o.full?.visible ? FULL_OFF : FULL_ON);
      if (want && !o.full) { if (calm && jobs-- > 0) this.detail(c, o); else this.busy = true; }
      const full = want && !!o.full; if (o.full) { o.full.visible = full; if (full) o.fullUsed = this.frameNo; } o.lite.visible = !full;
      if (trees && !o.planted) { if (calm && jobs-- > 0) { o.trees = this.plant(c); o.planted = true; } else this.busy = true; }
      if (o.trees) { // longe: copa simples e só parte das árvores (a ordem delas é sorteada)
        o.trees.visible = trees; o.trees.geometry = q > 9 ? this.treeGeo : q > 2 ? this.treeMid : this.treeFar; o.trees.castShadow = q > 0.7; o.trees.count = Math.ceil((o.trees.userData.n as number) * Math.max(0.4, Math.min(1, q / 0.8)));
      }
    }
    for (const [k, o] of this.cells) {
      if (o.used !== this.frameNo) { o.lite.visible = false; if (o.full) o.full.visible = false; if (o.trees) o.trees.visible = false; for (const e of o.extra) e.visible = false; if (this.frameNo - o.used > 900) { this.drop(k); continue; } }
      if (o.full && this.frameNo - o.fullUsed > 900) { this.scene.remove(o.full); o.full.geometry.dispose(); o.full = null; }
    }
  }
  /** há célula esperando para ser montada */
  private busy = false;
  /** pixels por metro no ponto da célula mais próximo da câmera */
  private sharpness(c: BuildingCell) {
    const h = (this.store.index?.cell ?? 1000) / 2, p = this.cam.position, dx = Math.max(0, Math.abs(p.x - c.cx) - h), dy = Math.max(0, Math.abs(-p.z - c.cy) - h);
    return this.vp.h / 2 / Math.tan((FOV * RAD) / 2) / Math.hypot(dx, dy, p.y);
  }
  get loading() { return this.store.loading + this.lots.loading; }

  /** lotes da prefeitura: piso do lote (o que sobra até a via é calçada) e divisas; só de perto */
  private streamLots(show: boolean) {
    const { vp } = this, on = show && vp.k > 0.55; let built = 0;
    this.lotLine.color.set('#6f6955').multiplyScalar(1 - 0.8 * this.uni.uNight.value);
    for (const c of this.lots.request(on ? this.lots.keysNear(vp.cx, vp.cy, Math.min(1500, this.radius)) : [])) {
      let o = this.lotObjs.get(c.key);
      if (!o) { if (built++ > 0) continue; o = { group: this.buildLots(c), used: 0 }; this.lotObjs.set(c.key, o); }
      o.used = this.frameNo; o.group.visible = true;
    }
    for (const [k, o] of this.lotObjs) if (o.used !== this.frameNo) {
      o.group.visible = false;
      if (this.frameNo - o.used > 900) { this.scene.remove(o.group); for (const m of o.group.children) (m as THREE.Mesh).geometry.dispose(); this.lotObjs.delete(k); }
    }
  }
  private buildLots(c: BuildingCell): THREE.Group {
    const G = new THREE.Group(), white = new THREE.Color('#fff'), seg: number[] = [], R = c.ring;
    const fill = new THREE.Mesh(polysGeometry(R, c.off, Array.from({ length: c.n }, (_, i) => i), () => white), this.lotFill); fill.renderOrder = -85; fill.receiveShadow = true;
    for (let b = 0; b < c.n; b++) for (let i = c.off[b], j = c.off[b + 1] - 1; i < c.off[b + 1]; j = i++) seg.push(R[j * 2], 0, -R[j * 2 + 1], R[i * 2], 0, -R[i * 2 + 1]);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(seg), 3));
    const line = new THREE.LineSegments(lg, this.lotLine); line.renderOrder = -70;
    G.add(fill, line); G.position.set(c.cx, 0, -c.cy); this.scene.add(G); return G;
  }

  /** prédios que saíram para dar lugar a uma unidade construída */
  private cleared(c: BuildingCell) { const out = new Set<number>(); for (const u of this.units.values()) for (const b of inTheWay(u.site, c)) out.add(b); return out; }
  /** refaz as células em volta de um terreno que mudou, sem piscar */
  private rebuildAround(s: { x: number; y: number }) {
    for (const k of this.store.keysNear(s.x, s.y, 120)) { const o = this.cells.get(k), c = this.store.cells.get(k); if (!o || !c) continue; const full = !!o.full, trees = o.planted; this.drop(k); const n = this.build(c); n.used = this.frameNo; if (full) this.detail(c, n); if (trees) { n.trees = this.plant(c); n.planted = true; } }
    this.shadowKey = '';
  }
  /** unidades do jogador e obras em andamento, cada uma no terreno comprado; de longe, quem marca o lugar é o pino */
  private placeUnits(s: RenderState) {
    const w = this.world, F = w.city.facilities, want = new Map<string, { type: number; x: number; y: number; site?: Site; done?: number }>(), was = new Set<string>(), now = new Map<string, Site>(), id = (p: Site) => `${p.x},${p.y}`; unitGlass.emissiveIntensity = this.uni.uNight.value * 0.8;
    for (let i = F.x.length - 1; i >= 0 && F.source[i] === 'player'; i--) if (UNITS[F.type[i]]) want.set(`u${i}|${F.type[i]}|${F.x[i]}|${F.y[i]}`, { type: F.type[i], x: F.x[i], y: F.y[i], site: w.services.sites.get(i) });
    for (const p of w.services.projects) if (UNITS[p.type]) want.set(`w${p.id}|${p.x}|${p.y}`, { type: p.type, x: p.x, y: p.y, site: p.site, done: s.rush >= 0 ? s.rush : (w.clock.t - p.start) / (p.ready - p.start) });
    for (const [k, u] of this.units) if (!want.has(k)) { this.scene.remove(u.model); this.units.delete(k); was.add(id(u.site)); now.set(id(u.site), u.site); }
    for (const [k, o] of want) {
      const U = UNITS[o.type]; let u = this.units.get(k);
      if (!u) {
        let site = o.site;
        if (!site) { // jogo salvo antigo, ou construção sem terreno escolhido
          const keys = this.store.keysNear(o.x, o.y, 130), cells = this.store.request(keys), lv = this.roads.levels; if (cells.length < keys.length && this.store.loading) continue; // espera os prédios em volta
          site = findSite(w, cells, (c, b) => !!this.store.name(c, b), o.x, o.y, U.w, U.d, [...this.units.values()].map((q) => q.site), (l) => lv.raised(l));
        }
        const W: { model: THREE.Group; at?: (p: number) => void } = o.done === undefined ? { model: unitModel(o.type) } : workModel(o.type); W.model.position.set(site.x, 0, -site.y); W.model.rotation.y = Math.atan2(site.nx, -site.ny); this.scene.add(W.model);
        u = { site, ...W }; this.units.set(k, u); if (was.has(id(site))) now.delete(id(site)); /* a obra virou unidade: o terreno é o mesmo */ else now.set(id(site), site);
      }
      u.at?.(o.done!); u.model.visible = this.vp.k > 0.35 && (s.layer !== 'cobertura' || o.type === s.coverageType);
    }
    for (const p of now.values()) this.rebuildAround(p);
  }

  private build(c: BuildingCell): CellObj {
    const skip = this.cleared(c), extra: THREE.Object3D[] = [];
    if (this.colorMode === 'realista') for (const [b, nm] of Object.entries(this.store.index!.names[c.key] ?? {})) if (LANDMARK.test(nm)) {
      const i = +b; skip.add(i); const g = cathedral(); g.position.set(c.cx + (c.box[i * 4] + c.box[i * 4 + 2]) / 2, 0, -(c.cy + (c.box[i * 4 + 1] + c.box[i * 4 + 3]) / 2)); extra.push(g); this.scene.add(g);
    }
    const o: CellObj = { lite: this.volume(c, skip, true), full: null, fullUsed: 0, trees: null, planted: false, extra, used: this.frameNo };
    this.skips.set(c.key, skip); this.cells.set(c.key, o); return o;
  }
  /** o prédio real de cada escola, posto ou delegacia ganha cor própria */
  private paintOf(c: BuildingCell) { const F = this.world.city.facilities, m = new Map<number, number[]>(); for (const i of this.facOf.get(c.key) ?? []) { const b = buildingAt(c, F.x[i], F.y[i]); if (b >= 0) m.set(b, WALL_PAINT[F.type[i]]); } return m; }
  private skips = new Map<string, Set<number>>();
  private volume(c: BuildingCell, skip: Set<number>, lite: boolean) {
    const m = new THREE.Mesh(buildCellGeometry(c, this.colorMode, skip, lite, this.paintOf(c)), this.bmat); m.position.set(c.cx, 0, -c.cy); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; m.updateMatrix(); this.scene.add(m); return m;
  }
  private detail(c: BuildingCell, o: CellObj) { o.full = this.volume(c, this.skips.get(c.key)!, false); o.fullUsed = this.frameNo; this.shadowKey = ''; }
  private drop(k: string) { const o = this.cells.get(k); if (!o) return; this.scene.remove(o.lite, ...o.extra); o.lite.geometry.dispose(); if (o.full) { this.scene.remove(o.full); o.full.geometry.dispose(); } if (o.trees) { this.scene.remove(o.trees); o.trees.dispose(); } this.cells.delete(k); }

  /** Arborização ILUSTRATIVA: posição sorteada na calçada; densidade ≈ inventário municipal (~1 árvore/35 m por lado). */
  private plant(c: BuildingCell): THREE.InstancedMesh | null {
    const g = this.world.graph, d = g.data, P: number[] = [], lv = this.roads.levels;
    for (const l of this.linksOf.get(c.key) ?? []) {
      const under = lv.crossings.filter((x) => x.low === l);
      const off = linkWidth(this.world, l) / 2 + 1.7; let s = 0, next = Math.max(9, this.roads.trim[l * 2] + 3); const end = g.linkPlen[l] - Math.max(8, this.roads.trim[l * 2 + 1] + 3);
      for (let i = d.geomOff[l] + 1; i < d.geomOff[l + 1]; i++) {
        const x0 = d.geom[i * 2 - 2], y0 = d.geom[i * 2 - 1], dx = d.geom[i * 2] - x0, dy = d.geom[i * 2 + 1] - y0, L = Math.hypot(dx, dy); if (L < 0.1) continue;
        while (next < s + L && next < end) {
          if (lv.at(l, next) < 0.5 && !under.some((x) => Math.abs(x.sl - next) < 16)) for (const side of [-1, 1]) { const h = hash(l * 977 + Math.round(next) * 13 + side); if (h > 0.42) continue; const t = (next - s) / L, x = x0 + dx * t - (dy / L) * off * side, y = y0 + dy * t + (dx / L) * off * side; if (buildingAt(c, x, y) < 0) P.push(x, y); }
          next += 14;
        }
        s += L;
      }
    }
    const pk = this.parks.get(c.key); if (pk) { const roof = roofs(c), max = MOBILE ? 1200 : 5000, st = Math.max(1, Math.ceil(pk.length / 2 / max)); for (let i = 0; i < pk.length / 2; i += st) if (!roof(pk[i * 2], pk[i * 2 + 1])) P.push(pk[i * 2], pk[i * 2 + 1]); }
    for (const u of this.units.values()) for (let i = P.length - 2; i >= 0; i -= 2) if (inSite(u.site, P[i], P[i + 1], 6)) P.splice(i, 2);
    const own = [...this.totems, this.shelters].flatMap((o) => (o.userData.at as number[][]).filter((p) => Math.abs(p[0] - c.cx) < 620 && Math.abs(p[1] - c.cy) < 620)); // nem placa, nem ponto de ônibus
    if (own.length) for (let i = P.length - 2; i >= 0; i -= 2) if (own.some((p) => Math.abs(p[0] - P[i]) < 8 && Math.abs(p[1] - P[i + 1]) < 8)) P.splice(i, 2);
    const sig = this.poles.filter((p) => Math.abs(p.x - c.cx) < 620 && Math.abs(p.y - c.cy) < 620); // árvore não tapa semáforo
    if (sig.length) for (let i = P.length - 2; i >= 0; i -= 2) if (sig.some((p) => { const ex = P[i] - p.x, ey = P[i + 1] - p.y, f = -(ex * p.dx + ey * p.dy); return f > -7 && f < 20 && Math.abs(ex * p.dy - ey * p.dx) < 9; })) P.splice(i, 2);
    const n = P.length / 2; if (!n) return null;
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(hash(i * 7 + 3) * (i + 1)), x = P[i * 2], y = P[i * 2 + 1]; P[i * 2] = P[j * 2]; P[i * 2 + 1] = P[j * 2 + 1]; P[j * 2] = x; P[j * 2 + 1] = y; } // sorteia a ordem: de longe desenha só o começo
    const m = new THREE.InstancedMesh(this.treeGeo, this.treeMat, n), M = new THREE.Matrix4(), col = new THREE.Color();
    for (let i = 0; i < n; i++) { const h = hash(i * 3 + (P[i * 2] | 0)), s = 0.75 + h * 0.7; M.makeRotationY(h * 6.28).scale(new THREE.Vector3(s, s * (0.85 + hash(i) * 0.4), s)).setPosition(P[i * 2], 0, -P[i * 2 + 1]); m.setMatrixAt(i, M); m.setColorAt(i, col.setHSL(0.25 + hash(i + 5) * 0.06, 0.32, 0.72 + h * 0.2)); }
    m.userData.n = n; m.castShadow = true; m.computeBoundingSphere(); this.scene.add(m); return m;
  }

  private put(m: THREE.InstancedMesh, x: number, y: number, dx: number, dy: number, s: number, r: number, g: number, b: number, z = 0, slope = 0) {
    const i = m.count; if (i >= m.instanceMatrix.count) return; m.count++;
    const A = m.instanceMatrix.array as Float32Array, o = i * 16, C = m.instanceColor!.array as Float32Array;
    A[o] = dx * s; A[o + 1] = slope * s; A[o + 2] = -dy * s; A[o + 3] = 0; A[o + 4] = -dx * slope * s; A[o + 5] = s; A[o + 6] = dy * slope * s; A[o + 7] = 0; A[o + 8] = dy * s; A[o + 9] = 0; A[o + 10] = dx * s; A[o + 11] = 0; A[o + 12] = x; A[o + 13] = z; A[o + 14] = -y; A[o + 15] = 1;
    C[i * 3] = r; C[i * 3 + 1] = g; C[i * 3 + 2] = b;
  }

  /** o que os objetos móveis mostravam no último cálculo */
  private mv = { key: '', x: 0, y: 0, k: 1, b: 0, t: 0, at: 0 };
  /** Vale recalcular os objetos móveis? Longe, um carro anda poucos pixels por quadro: bastam 30 (ou 20) cálculos por segundo. Se só a câmera anda, o que está na placa de vídeo continua certo. */
  private stale(s: RenderState, lead: number) {
    const { vp, world: w, mv } = this, k = vp.k, t = this.replay ? this.replay.t : w.clock.t + lead, now = performance.now();
    const key = `${[0.1, 0.12, 0.35, 0.9, 1, 1.3, 4, 6].filter((x) => k > x).length}|${s.showAgents}|${s.layer}|${s.coverageType}|${s.selectedNodes.join()}|${this.signalsV}|${w.city.facilities.x.length}|${w.services.projects.length}|${this.plain}|${this.uni.uNight.value.toFixed(2)}|${w.clock.paused}|${this.preview ? this.preview.t + this.preview.lead : ''}|${this.replay?.wide}|${this.clean}`;
    const turned = k > 0.35 && Math.abs(this.bearing - mv.b) > 1.5, moved = Math.hypot(vp.cx - mv.x, vp.cy - mv.y) > (k < 1 ? 200 : 60);
    if (key === mv.key && !turned && !moved && Math.abs(k / mv.k - 1) < 0.04 && (t === mv.t || now - mv.at < (k < 0.2 ? 48 : k < 1 ? 31 : 0))) return false;
    this.mv = { key, x: vp.cx, y: vp.cy, k, b: this.bearing, t, at: now }; return true;
  }
  private moving(s: RenderState, lead: number) {
    if (!this.stale(s, lead)) return;
    const { world: w, vp } = this, T = w.traffic, g = w.graph, R = this.radius * 1.4 + 400;
    // de perto, só o que está na tela (com folga, porque a câmera anda antes do próximo cálculo)
    let X0 = -1e9, X1 = 1e9, Y0 = -1e9, Y1 = 1e9;
    if (vp.k >= 1) { const C = [[0, 0], [vp.w, 0], [0, vp.h], [vp.w, vp.h]].map(([a, b]) => this.ground(a, b)), xs = C.map((c) => c[0]), ys = C.map((c) => c[1]); X0 = Math.min(...xs) - 90; X1 = Math.max(...xs) + 90; Y0 = Math.min(...ys) - 90; Y1 = Math.max(...ys) + 90; }
    const off = (x: number, y: number, m = 0) => x < X0 - m || x > X1 + m || y < Y0 - m || y > Y1 + m || (x - vp.cx) ** 2 + (y - vp.cy) ** 2 > (R + m) ** 2;
    const near = vp.k > 4, step = w.clock.paused ? 0 : Math.floor(performance.now() / 260) % 2; for (const m of this.bodies) m.count = 0;
    this.cars.count = this.buses.count = this.people.count = this.pins.count = this.lights.count = this.heads.count = this.post4.count = this.post6.count = this.pole.count = 0;
    const G3 = vp.k < 1.3 ? this.far3d : this.near3d, S3 = vp.k < 6 ? this.far3d : this.near3d; this.cars.geometry = G3.car; this.buses.geometry = G3.bus; this.people.geometry = near ? this.near3d.person : this.far3d.person; this.heads.geometry = S3.head; this.lights.geometry = S3.lens;
    // tamanho mínimo em pixels: longe, os veículos crescem para continuar visíveis
    const px = (m: number, min: number) => Math.max(1, Math.min(14, min / (m * vp.k)));
    const night = this.uni.uNight.value; (this.cars.material as THREE.MeshLambertMaterial).emissive.setRGB(0.5 * night + 0.12, 0.42 * night + 0.09, 0.25 * night); (this.buses.material as THREE.MeshLambertMaterial).emissive.setRGB(0.4 * night, 0.1 * night, 0.3 * night); (this.people.material as THREE.MeshLambertMaterial).emissive.setRGB(0.1 * night, 0.3 * night, 0.35 * night);
    const pre = this.preview;
    if (s.showAgents) {
      const sc = px(4.4, 9), hot = Math.min(1, (sc - 1) / 2.5), mix = (v: number, t: number) => v + (t - v) * hot, sb = px(11.5, 14), sp = px(1.7, 5), o: CarPose = { x: 0, y: 0, z: 0, dx: 0, dy: 0, slope: 0 }, at = { i: 0, d: 0 }, SIG = [[1, 0.06, 0.04], [1, 0.72, 0], [0.05, 0.95, 0.3]];
      if (vp.k > 0.35) { // de perto, coluna com braço sobre a via; de longe, o grupo focal cresce, fica na coluna e se vira para a câmera
        const far = vp.k < 6, h0 = px(HEAD_H, far ? 17 : 12), h1 = far ? px(HEAD_H, 28) : h0, bx = Math.sin(this.bearing * RAD), by = Math.cos(this.bearing * RAD);
        for (const l of this.poles) {
          if (off(l.x, l.y)) continue; const hs = s.selectedNodes.includes(g.eTo[l.e]) ? h1 : h0, st = T.nodes.light(l.e, pre && s.selectedNodes.includes(g.eTo[l.e]) ? pre.t + pre.lead : this.replay?.wide ? this.replay.t : T.shownTime(w.clock.t, lead)), c = SIG[st];
          const head = (inward: number, y: number, dx: number, dy: number) => { const x = l.x - l.dy * inward - l.dx * 0.18, yy = l.y + l.dx * inward - l.dy * 0.18, z = l.z + y; this.put(this.heads, x, yy, dx, dy, hs, 1, 1, 1, z); this.put(this.lights, x, yy, dx, dy, far ? hs * 1.35 : hs, c[0], c[1], c[2], z + lensShift(st) * hs); };
          if (vp.k < 1.3) { this.put(this.lights, l.x, l.y, bx, by, hs * 2.6, c[0], c[1], c[2], l.z + hs * 1.6); continue; } // bem de longe só importa a cor
          if (far) { this.put(this.pole, l.x, l.y, l.dx, l.dy, hs * 0.8, 1, 1, 1, l.z); head(0, hs * (2.4 + HEAD_H / 2), bx, by); continue; }
          this.put(l.wide ? this.post6 : this.post4, l.x, l.y, l.dx, l.dy, 1, 1, 1, 1, l.z); const top = ARM_Y + ((hs - 1) * HEAD_H) / 2;
          head(l.wide ? 5.6 : 3.7, top, l.dx, l.dy); if (l.wide) head(5.6 - 1.1 * hs, top, l.dx, l.dy); head(0, 2.4 + (HEAD_H * hs) / 2, l.dx, l.dy);
        }
      }
      const wide = this.replay?.wide; if (wide) this.recorded(off, sc, mix);
      for (const list of wide ? [] : [T.active, T.leaving]) for (const id of list) {
        const bus = T.vKind[id] === VK.BUS, P = T.vPath[id]!; if (pre?.edges.has(T.edgeOf(id))) continue; // nestas ruas, os carros são os da prévia
        // cada agente vale vários carros (escala / ocupação): desenha o pelotão inteiro, que na fila ocupa o espaço que o modelo reservou
        const n = bus ? 1 : Math.max(1, Math.round(T.vW[id] / sc)), gap = 13 + hash(id) * 6, g0 = (T.vWasQ[id] ? JAM_M : gap) * sc, g1 = (T.vInQ[id] ? JAM_M : gap) * sc, l0 = g.carLanes(T.edgeBefore(id)), l1 = g.carLanes(T.edgeOf(id));
        for (let j = 0; j < n; j++) {
          if (!T.locate(id, lead, at, Math.floor(j / l0) * g0, Math.floor(j / l1) * g1)) continue;
          const nd = g.eTo[P[at.i]]; if (off(g.nodeX[nd], g.nodeY[nd], g.eLen[P[at.i]])) break;
          this.path.pose(P, at.i, at.d, id + j, bus, bus ? 2 * T.bay(id, lead) : 0, o);
          if (bus) { const c = vp.k < 1.3 ? [0.9, 0.12, 0.45] : [1, 1, 1]; this.put(this.buses, o.x, o.y, o.dx, o.dy, sb, c[0], c[1], c[2], o.z, o.slope); break; }
          // de longe todos puxam para amarelo vivo, para o fluxo saltar aos olhos; de perto, cores de carro
          const hj = hash(id * 7 + j), v = hj < 0.4 ? 0.85 : hj < 0.6 ? 0.4 : hj < 0.78 ? 0.06 : -1, c = v >= 0 ? [v, v, v] : hj < 0.9 ? [0.55, 0.03, 0.03] : [0.05, 0.16, 0.45];
          this.put(this.cars, o.x, o.y, o.dx, o.dy, sc, mix(c[0], 1), mix(c[1], 0.78), mix(c[2], 0.04), o.z, o.slope);
        }
      }
      pre?.forEach((P, i, d, c) => {
        this.path.pose(P, i, d, c.lane, false, 0, o); const h = hash(c.id * 7), v = h < 0.4 ? 0.85 : h < 0.6 ? 0.4 : h < 0.78 ? 0.06 : -1, q = v >= 0 ? [v, v, v] : h < 0.9 ? [0.55, 0.03, 0.03] : [0.05, 0.16, 0.45];
        this.put(this.cars, o.x, o.y, o.dx, o.dy, Math.min(1.55, sc), q[0], q[1], q[2], o.z, o.slope);
      });
      if (vp.k > 0.12 && !wide) w.agents.forEachMoving((x, y, mode, a, dx, dy) => {
        if (off(x, y)) return;
        if (near) { // roupa sorteada, corpo virado para onde a pessoa anda
          if (mode === 3) { x += hash(a) * 4 - 2; y += hash(a + 77) * 4 - 2; const h = hash(a + 5) * 6.28; dx = Math.cos(h); dy = Math.sin(h); }
          const L = Math.hypot(dx, dy), u = L ? dx / L : 1, v = L ? dy / L : 0, c = SHIRT[(hash(a + 31) * SHIRT.length) | 0], z = 0.92 + hash(a + 3) * 0.16;
          this.put(this.people, x, y, u, v, z, c[0], c[1], c[2]); this.put(this.bodies[(hash(a + 9) < 0.5 ? 0 : 2) + (mode === 3 ? a & 1 : (step + a) & 1)], x, y, u, v, z, 1, 1, 1); return;
        }
        if (mode === 3) this.put(this.people, x + hash(a) * 4 - 2, y + hash(a + 77) * 4 - 2, 1, 0, sp, 0.95, 0.35, 0.8); else this.put(this.people, x, y, 1, 0, sp, 0.1, 0.65, 0.85);
      }, lead, false);
    }
    const F = w.city.facilities, sf = Math.max(1, Math.min(8, 1.1 / vp.k)), PC = [[0.07, 0.36, 1], [1, 0.1, 0.15], [0.2, 0.65, 0.2], [1, 0.6, 0.1]];
    const tot = vp.k >= 1.3; this.shelters.visible = tot; if (tot) this.sizeTotems(); // de perto, placa na calçada no lugar do pino
    this.totems.forEach((m, t) => { m.visible = tot && !this.plain && (s.layer !== 'cobertura' || t === s.coverageType); this.totemMat[t].color.setScalar(1 - 0.35 * night); });
    if (vp.k > 0.1 && vp.k < 0.9) for (const p of w.services.projects) this.put(this.pins, p.x, p.y, 1, 0, sf, 0.95, 0.95, 0.95);
    if (vp.k > 0.1) for (let i = 0; i < F.x.length; i++) { if ((this.clean && (s.layer === 'trafego' || s.layer === 'bairros') && F.source[i] !== 'player') || off(F.x[i], F.y[i]) || (F.source[i] === 'player' && UNITS[F.type[i]] ? vp.k >= 0.9 : tot) || (s.layer === 'cobertura' && F.type[i] !== s.coverageType)) continue; const c = PC[F.type[i]]; this.put(this.pins, F.x[i], F.y[i], 1, 0, sf, c[0], c[1], c[2]); }
    for (const m of [this.cars, this.buses, this.people, ...this.bodies, this.pins, this.post4, this.post6, this.pole, this.heads, this.lights]) { m.visible = m.count > 0; if (!m.count) continue; for (const [a, k] of [[m.instanceMatrix, 16], [m.instanceColor!, 3]] as [THREE.InstancedBufferAttribute, number][]) { a.clearUpdateRanges(); a.addUpdateRange(0, m.count * k); a.needsUpdate = true; } }
  }

  /** carros do replay fora do cruzamento aberto: a gravação só tem quantidade e velocidade por rua, então eles andam espaçados por igual */
  private phase = new Float32Array(0); private phaseT = 0;
  private recorded(off: (x: number, y: number, m?: number) => boolean, sc: number, mix: (v: number, t: number) => number) {
    const g = this.world.graph, { flow: { inflow: Q, jam: J }, t } = this.replay!, o: CarPose = { x: 0, y: 0, z: 0, dx: 0, dy: 0, slope: 0 }, dt = Math.max(0, Math.min(600, t - this.phaseT)); this.phaseT = t;
    if (this.phase.length !== g.nE) this.phase = Float32Array.from({ length: g.nE }, (_, e) => hash(e));
    for (let e = 0; e < g.nE; e++) {
      if (Q[e] < 12) continue; const v = Math.max(1, g.eVf[e] * (1 - J[e])), n = g.carLanes(e), S = Math.max((JAM_M * sc) / n, (v * 3600 * sc) / Q[e]), L = g.eLen[e]; this.phase[e] = (this.phase[e] + (v * dt) / S) % 1;
      const nd = g.eTo[e]; if (g.closed[e] || off(g.nodeX[nd], g.nodeY[nd], L) || this.preview?.edges.has(e)) continue;
      for (let i = 0, d = this.phase[e] * S; d < L; i++, d += S) {
        const h = hash(e * 7 + i), w = h < 0.4 ? 0.85 : h < 0.6 ? 0.4 : h < 0.78 ? 0.06 : -1, c = w >= 0 ? [w, w, w] : h < 0.9 ? [0.55, 0.03, 0.03] : [0.05, 0.16, 0.45];
        this.path.pose([e], 0, d, e + i, false, 0, o); this.put(this.cars, o.x, o.y, o.dx, o.dy, sc, mix(c[0], 1), mix(c[1], 0.78), mix(c[2], 0.04), o.z, o.slope);
      }
    }
  }

  /** coropleto por setor nas camadas não-tráfego */
  private sectorLayer(s: RenderState) {
    const w = this.world, S = w.city.sectors, key = s.layer === 'trafego' || s.layer === 'bairros' ? '' : `${s.layer}|${s.coverageType}|${w.services.version}|${Math.floor(w.clock.day / 5)}`;
    if (key === this.sectorsKey) return; this.sectorsKey = key;
    if (this.sectors) { this.scene.remove(this.sectors); this.sectors.geometry.dispose(); this.sectors = null; }
    if (!key) return;
    const v = (i: number) => (s.layer === 'populacao' ? Math.log10(1 + S.pop[i] / Math.max(0.0005, S.areaKm2[i] * 100)) / 2.6 : s.layer === 'cobertura' ? 1 - w.services.sectorCoverage[s.coverageType][i] : 1 - w.econ.attractiveness[i]);
    const m = new THREE.Mesh(polysGeometry(S.ring, S.ringOff, S.id.map((_, i) => i).filter((i) => S.urban[i]), (i) => new THREE.Color(s.layer === 'cobertura' ? coverColor(1 - v(i)) : ramp(v(i)))), flatMat({ vertexColors: true, transparent: true, opacity: 0.8 }));
    m.renderOrder = -70; m.material.transparent = false; m.receiveShadow = true; m.frustumCulled = false; this.sectors = m; this.scene.add(m);
  }

  /** seleção, linhas criadas pelo jogador, rascunho e fantasma */
  private drawOverlay(s: RenderState) {
    const w = this.world, g = w.graph, custom = w.transit.lines.filter((l) => l.custom), z = Math.max(1, 0.5 / this.vp.k);
    if (this.preview) s = { ...s, sides: null, selectedNodes: [] }; // quem mostra o cruzamento são os carros e o calor
    const key = [s.sides?.map((a) => a.join()).join('/'), s.zone ? `${s.zone.x},${s.zone.y},${s.zone.r}` : '', s.line, s.selectedNodes.join(), s.selectedLink, custom.length, g.busLaneVersion, JSON.stringify(s.draftStops), z.toFixed(1), this.selected ? this.selected.cell.key + this.selected.b : ''].join('|');
    if (key === this.overlayKey) return; this.overlayKey = key;
    this.empty(this.overlay);
    const strip = (ls: number[], c: string, k: number, order: number) => this.strip(this.overlay, ls, c, k, order);
    // vias A e B: borda colorida por baixo do asfalto, para a cor do trânsito continuar à vista
    s.sides?.forEach((ls, i) => { const edge = Math.max(1.8, 4 / this.vp.k); for (const [c, add, o] of [['#1d0a30', edge * 1.35, -61.5], [SIDE_COLOR[i], edge, -61]] as [string, number, number][]) { const pos: number[] = []; for (const l of ls) this.roads.ribbon(l, linkWidth(w, l) + 2 * add, pos); this.flat(pos, c, o); } });
    if (s.zone) { // fora da área pedida, o chão escurece
      const { x, y, r } = s.zone, at = (m: THREE.Mesh, o: number, h: number) => { m.position.set(x, h, -y); m.renderOrder = o; this.overlay.add(m); };
      at(new THREE.Mesh(new THREE.RingGeometry(r, 3e4, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#1d0a30', transparent: true, opacity: 0.5, depthWrite: false, fog: false })), 5, 0.3);
      at(new THREE.Mesh(new THREE.RingGeometry(r - 2 * z, r + 3 * z, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffc72c', transparent: true, depthTest: false, fog: false })), 6, 0.4);
    }
    // linha do chamado: largura mínima em pixels, para aparecer inteira vista de longe
    if (s.line >= 0) for (const [c, px, o] of [['#1d0a30', 9, -40.5], ['#ff4fd8', 5, -40]] as [string, number, number][]) { const pos: number[] = []; for (const l of new Set(w.transit.lines[s.line].edges.map((e) => g.eLink[e]))) this.roads.ribbon(l, Math.max(linkWidth(w, l) * 0.45, px / this.vp.k), pos); this.flat(pos, c, o); }
    for (const l of custom) strip([...new Set(l.edges.map((e) => g.eLink[e]))], '#ff4fd8', 0.3, -40);
    const BL: number[] = []; for (let l = 0; l < g.nL; l++) if (g.busLane[g.linkFwd[l]]) BL.push(l); if (BL.length) strip(BL, '#ff4fd8', 0.12, -41);
    if (s.selectedLink >= 0) strip(s.stretch.includes(s.selectedLink) ? s.stretch : [s.selectedLink], '#b45cff', 0.5, -38);
    this.ring(this.overlay, s.selectedNodes, '#ffc72c');
    const mark = (x: number, y: number, r: number, h: number) => this.mark(this.overlay, x, y, '#ff4fd8', r, h);
    for (const l of custom) l.stopX.forEach((x, i) => mark(x, l.stopY[i], 3 * z, 6 * z));
    for (const [x, y] of s.draftStops) mark(x, y, 5 * z, 12 * z);
    if (this.selected) { const { cell: c, b } = this.selected, pos: number[] = []; for (let i = c.off[b]; i < c.off[b + 1]; i++) { const j = i + 1 === c.off[b + 1] ? c.off[b] : i + 1, p = (k: number, h: number) => pos.push(c.cx + c.ring[k * 2], h, -(c.cy + c.ring[k * 2 + 1])), h = c.height[b] + 0.4; p(i, h); p(j, h); p(i, 0.2); p(j, 0.2); p(i, 0.2); p(i, h); }
      const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); const m = new THREE.LineSegments(ge, new THREE.LineBasicMaterial({ color: '#ffc72c', depthTest: false })); m.renderOrder = 50; this.overlay.add(m); }
  }
  /** largura mínima das marcações, para continuarem visíveis de longe */
  private get fat() { return Math.max(1, 0.5 / this.vp.k); }
  private empty(G: THREE.Group) { for (const o of [...G.children]) { G.remove(o); if (o instanceof THREE.Group) this.empty(o); else { (o as THREE.Mesh).geometry.dispose(); ((o as THREE.Mesh).material as THREE.Material).dispose(); } } }
  private strip(G: THREE.Group, ls: number[], c: string, k: number, order: number) { const pos: number[] = []; for (const l of ls) this.roads.ribbon(l, linkWidth(this.world, l) * k * Math.min(2.5, this.fat), pos); this.flat(pos, c, order, G); }
  private ring(G: THREE.Group, ns: number[], c: string) { if (!ns.length) return; const j = junctionCircle(this.world.graph, ns), m = new THREE.Mesh(new THREE.RingGeometry(j.r, j.r + 1.6 * this.fat, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: 0.9, fog: false })); m.position.set(j.x, Math.max(...ns.map((n) => this.roads.levels.nodeH[n])) + 0.3, -j.y); m.renderOrder = 40; G.add(m); }
  private mark(G: THREE.Group, x: number, y: number, c: string, r: number, h: number) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.4, h, 14), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.75 })); m.position.set(x, h / 2, -y); G.add(m); }
  /** o que segue o cursor, a cada quadro: só se remonta quando muda de alvo; quando só anda, só se desloca */
  private drawHover(s: RenderState) {
    const z = this.fat, G = this.hover, key = `${s.hoverNodes.join()}|${s.hoverLink}|${z.toFixed(1)}|${s.ghost?.type ?? ''}|${s.plots.map((p) => `${p.site.x},${p.site.y},${p.on}`).join(';')}`;
    if (key !== this.hoverKey) {
      this.hoverKey = key; this.empty(G); this.ghost = null; if (s.hoverLink >= 0) this.strip(G, [s.hoverLink], '#ffffff', 0.35, -39); this.ring(G, s.hoverNodes, '#ffffff');
      for (const p of s.plots) this.plot(G, p.site, p.on);
      if (s.ghost) { // alcance a pé aproximado: a rua é ~25% mais longa que a linha reta
        const g = (this.ghost = new THREE.Group()), r = COVER_M[s.ghost.type] / 1.25, m = new THREE.Mesh(new THREE.RingGeometry(r, r + 3 * z, 80).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, depthTest: false, fog: false })); m.position.y = 0.4; m.renderOrder = 41; g.add(m);
        if (!s.plots.length) this.mark(g, 0, 0, ['#4da3ff', '#ff5d6c', '#7dd87d', '#ffd166'][s.ghost.type], 8 * z, 16 * z); G.add(g);
      }
    }
    if (s.ghost) this.ghost?.position.set(s.ghost.x, 0, -s.ghost.y);
  }
  /** terreno à venda: chão marcado e moldura, por cima das casas que saem */
  private plot(G: THREE.Group, s: Site, on: boolean) {
    const at = (l: number, f: number) => [s.x - s.ny * l - s.nx * f, 0.5, -(s.y + s.nx * l - s.ny * f)], box = (m: number) => { const h = s.w / 2 + m; return [at(-h, -m), at(h, -m), at(h, s.d + m), at(-h, s.d + m)]; }, e = Math.max(0.8, 3 / this.vp.k);
    const add = (pos: number[], c: string, a: number, order: number) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: a, depthTest: false, fog: false, side: THREE.DoubleSide })); m.renderOrder = order; G.add(m); };
    const frame = (o: number[][], i: number[][]) => [0, 1, 2, 3].flatMap((k) => { const j = (k + 1) % 4; return [...o[k], ...o[j], ...i[j], ...o[k], ...i[j], ...i[k]]; }), b = box(0);
    add([...b[0], ...b[1], ...b[2], ...b[0], ...b[2], ...b[3]], '#ffc72c', on ? 0.7 : 0.4, 44); add(frame(box(e), b), on ? '#ffffff' : '#ffc72c', 0.95, 45); add(frame(box(e * 1.8), box(e)), '#1d0a30', 0.8, 46);
  }
  private flat(pos: number[], c: string, order: number, G = this.overlay) { if (!pos.length) return; const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); const m = new THREE.Mesh(ge, new THREE.MeshBasicMaterial({ color: c, depthWrite: false, fog: false })); m.renderOrder = order; G.add(m); }
  get info() { return { cells: this.cells.size, tris: this.gl.info.render.triangles, calls: this.gl.info.render.calls, cars: this.cars.count, people: this.people.count }; }
}

const carGeometry = () => boxes([[4.3, 0.75, 1.8, 0, 0.62, 0, '#ffffff'], [2.3, 0.6, 1.6, -0.2, 1.28, 0, '#3a4550'], [2.0, 0.06, 1.5, -0.2, 1.61, 0, '#ffffff']]);
/** árvore vista de longe: só a copa, 8 faces */
const treeFarGeometry = () => merge([[new THREE.OctahedronGeometry(3.3, 0).scale(1, 0.8, 1).translate(0.2, 4.6, 0.1), '#648a45']]);
const pinGeometry = () => merge([[new THREE.CylinderGeometry(0.35, 0.35, 14, 6).translate(0, 7, 0), '#dddddd'], [new THREE.SphereGeometry(2.4, 12, 8).translate(0, 15.5, 0), '#ffffff']]);
const treeGeometry = (d: number) => merge([[new THREE.CylinderGeometry(0.18, 0.28, 3, 5).translate(0, 1.5, 0), '#6a5540'], [new THREE.IcosahedronGeometry(2.7, d).scale(1, 0.8, 1).translate(0, 4.7, 0), '#5f8442'], [new THREE.IcosahedronGeometry(1.8, d).translate(1.1, 5.9, 0.5), '#6d934c']]);
