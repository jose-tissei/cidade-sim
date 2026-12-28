import * as THREE from 'three';

/** Modelos próprios: semáforo e as unidades que o jogador constrói. Medidas em metros; y para cima. */
type Box = [number, number, number, number, number, number, string];
type Part = [THREE.BufferGeometry, string];
export function merge(parts: Part[]): THREE.BufferGeometry {
  const P: number[] = [], N: number[] = [], C: number[] = [];
  for (const [g0, hex] of parts) { const g = g0.index ? g0.toNonIndexed() : g0, c = new THREE.Color(hex), p = g.getAttribute('position'), n = g.getAttribute('normal'); for (let i = 0; i < p.count; i++) { P.push(p.getX(i), p.getY(i), p.getZ(i)); N.push(n.getX(i), n.getY(i), n.getZ(i)); C.push(c.r, c.g, c.b); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); return g;
}
const boxParts = (b: Box[]): Part[] => b.map(([l, h, w, x, y, z, c]) => [new THREE.BoxGeometry(l, h, w).translate(x, y, z), c]);
export const boxes = (b: Box[]) => merge(boxParts(b));

// ---------------- semáforo ----------------
// Eixos: x = sentido de quem chega, −z = para dentro da via. Medidas do Manual de Sinalização Urbana da CET-SP, vol. 6 (figs. 3.5 e 3.15, tab. 3.4).
/** altura da coluna, alcance do braço e altura do eixo do braço */
export const ARM_Y = 5.9; const COLUMN = 4.2;
/** distância entre focos e meia altura do grupo focal */
const PITCH = 0.36; export const HEAD_H = 1.35;
export function signalPost(reach: number): THREE.BufferGeometry {
  const steel = '#9aa0a3', curve = new THREE.CubicBezierCurve3(new THREE.Vector3(0, COLUMN, 0), new THREE.Vector3(0, ARM_Y - 0.5, -0.35), new THREE.Vector3(0, ARM_Y, -reach * 0.35), new THREE.Vector3(0, ARM_Y, -reach * 0.62));
  return merge([
    [new THREE.CylinderGeometry(0.3, 0.34, 0.16, 8).translate(0, 0.08, 0), '#8b8a85'], [new THREE.CylinderGeometry(0.09, 0.12, COLUMN, 8).translate(0, COLUMN / 2, 0), steel],
    [new THREE.TubeGeometry(curve, 10, 0.075, 6), steel], [new THREE.CylinderGeometry(0.06, 0.075, reach * 0.42, 6).rotateX(Math.PI / 2).translate(0, ARM_Y, -reach * 0.82), steel],
    [new THREE.BoxGeometry(0.26, 0.5, 0.34).translate(0.2, 1.5, 0), '#6d7376'],
  ]);
}
/** coluna simples, para o semáforo visto de longe */
export const signalPole = () => merge([[new THREE.CylinderGeometry(0.1, 0.13, 3, 6).translate(0, 1.5, 0), '#8f9598']]);
/** grupo focal com anteparo; centro na origem, virado para −x */
export function signalHead(): THREE.BufferGeometry {
  const p: Part[] = boxParts([[0.03, HEAD_H, 0.74, 0.03, 0, 0, '#f4f4f0'], [0.05, HEAD_H - 0.09, 0.65, 0.02, 0, 0, '#141518'], [0.06, 0.2, 0.65, 0.017, 0, 0, '#f4f4f0'], [0.24, 1.12, 0.38, 0, 0, 0, '#1d1f22']]);
  ['#4a0d0b', '#4a3606', '#07371a'].forEach((c, i) => {
    const y = PITCH * (1 - i);
    p.push([new THREE.CircleGeometry(0.15, 14).rotateY(-Math.PI / 2).translate(-0.125, y, 0), c]);
    const v = new THREE.CylinderGeometry(0.175, 0.175, 0.26, 12, 1, true, Math.PI * 0.75, Math.PI * 1.5); // cobre-foco, aberto embaixo
    v.rotateZ(Math.PI / 2).translate(-0.25, y, 0); const inner = v.clone(), ix = inner.index!; for (let k = 0; k < ix.count; k += 3) { const a = ix.getX(k); ix.setX(k, ix.getX(k + 1)); ix.setX(k + 1, a); }
    p.push([v, '#1d1f22'], [inner, '#0c0d0e']);
  });
  return merge(p);
}
/** o mesmo grupo focal, para ver de longe */
export const signalHeadFar = () => boxes([[0.03, HEAD_H, 0.74, 0.03, 0, 0, '#f4f4f0'], [0.12, HEAD_H - 0.09, 0.65, -0.02, 0, 0, '#141518']]);
export const signalLensFar = () => merge([[new THREE.CircleGeometry(0.19, 10).rotateY(-Math.PI / 2).translate(-0.12, 0, 0), '#ffffff']]);
/** foco aceso, na posição do meio; o renderizador sobe (vermelho) ou desce (verde) */
export const signalLens = () => merge([[new THREE.SphereGeometry(0.165, 12, 8).scale(0.45, 1, 1).translate(-0.15, 0, 0), '#ffffff']]);
export const lensShift = (state: number) => PITCH * (1 - state);

// ---------------- unidades construídas ----------------
// Eixos: x = ao longo da rua, +z = para a rua, origem no meio da frente do lote; o lote vai para −z.
export interface Unit { w: number; d: number; geometry(): THREE.BufferGeometry; glass: Box[]; signs: [text: string, color: string, x: number, y: number, z: number, h: number, /** virada para +x */ side?: boolean][] }
const tree = (x: number, z: number, s = 1): Part[] => [[new THREE.CylinderGeometry(0.14, 0.2, 2.4 * s, 5).translate(x, 1.2 * s, z), '#6a5540'], [new THREE.IcosahedronGeometry(1.7 * s, 1).scale(1, 0.85, 1).translate(x, 3.3 * s, z), '#5f8442']];
const van = (x: number, z: number, stripe: string): Box[] => [[2, 1.5, 4.9, x, 1.25, z, '#f2f2ee'], [2.04, 0.24, 4.6, x, 1.05, z, stripe], [1.8, 0.5, 0.1, x, 1.6, z + 2.46, '#26303a'], [2.04, 0.45, 1, x, 1.6, z + 1.5, '#26303a'], [2.02, 0.5, 0.8, x, 0.4, z + 1.5, '#17181a'], [2.02, 0.5, 0.8, x, 0.4, z - 1.5, '#17181a'], [1.1, 0.16, 0.3, x, 2.08, z + 1.2, stripe]];
const flag = (x: number, z: number): Part[] => [[new THREE.CylinderGeometry(0.05, 0.06, 7, 5).translate(x, 3.5, z), '#d8d8d4'], [new THREE.BoxGeometry(1.5, 1, 0.04).translate(x + 0.78, 6.3, z), '#1f8a4c'], [new THREE.CylinderGeometry(0.36, 0.36, 0.06, 4).rotateX(Math.PI / 2).scale(1.5, 1, 1).translate(x + 0.78, 6.3, z), '#ffd23c']];
/** moldura do teto (platibanda) com laje recuada */
const parapet = (x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, c: string, roof: string): Box[] => { const w = x1 - x0, d = z1 - z0, h = y1 - y0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, y = (y0 + y1) / 2; return [[w, h, 0.4, cx, y, z1 - 0.2, c], [w, h, 0.4, cx, y, z0 + 0.2, c], [0.4, h, d - 0.8, x0 + 0.2, y, cz, c], [0.4, h, d - 0.8, x1 - 0.2, y, cz, c], [w - 0.8, h * 0.45, d - 0.8, cx, y0 + h * 0.225, cz, roof]]; };
/** painel de cobogó: fundo escuro e grade clara; ao longo de x, ou de z quando `side` */
const cobogo = (a: number, b: number, at: number, h: number, side = false): Box[] => {
  const o: Box[] = [], add = (l: number, hh: number, t: number, m: number, y: number, c: string) => o.push(side ? [t, hh, l, at, y, m, c] : [l, hh, t, m, y, at, c]), m = (a + b) / 2, L = b - a, n = Math.round(L / 0.6), r = Math.round(h / 0.6);
  add(L, h, 0.12, m, h / 2 + 0.15, '#0f4650'); for (let i = 0; i <= n; i++) add(0.13, h, 0.34, a + (L * i) / n, h / 2 + 0.15, '#2a94a0'); for (let i = 0; i <= r; i++) add(L, 0.13, 0.34, m, 0.15 + (h * i) / r, '#2a94a0'); return o;
};
const lot = (w: number, d: number, c = '#c3c0b6'): Box[] => [[w, 0.14, d, 0, 0.07, -d / 2, c]];
const lawn = (x0: number, x1: number, z0: number, z1: number): Box => [x1 - x0, 0.2, z1 - z0, (x0 + x1) / 2, 0.1, (z0 + z1) / 2, '#6f9a4a'];
const mullions = (x0: number, x1: number, z: number, y0: number, y1: number, step: number): Box[] => { const o: Box[] = [[x1 - x0, 0.1, 0.12, (x0 + x1) / 2, y1, z, '#f7f7f3'], [x1 - x0, 0.1, 0.12, (x0 + x1) / 2, (y0 + y1) / 2 + 0.5, z, '#f7f7f3']]; for (let x = x0; x <= x1 + 0.01; x += step) o.push([0.1, y1 - y0, 0.12, x, (y0 + y1) / 2, z, '#f7f7f3']); return o; };

/** Unidade Básica de Saúde: moldura cinza, cobogó e letreiro como no projeto de referência do Ministério da Saúde (Novo PAC). */
const UBS: Unit = {
  w: 32, d: 27,
  geometry: () => {
    const b: Box[] = [...lot(32, 27), lawn(-15.8, 15.8, -26.8, -25), lawn(13.6, 15.8, -25, -1), lawn(4.5, 13.2, -4.6, -1),
      [9, 0.17, 10, -11, 0.085, -5.2, '#55575a'], // vagas
      ...[-15.3, -12.6, -9.9, -7.2].map((x): Box => [0.12, 0.19, 4.8, x, 0.095, -5.5, '#f4f4f0']), [2.2, 0.185, 4.6, -8.55, 0.095, -5.5, '#2f6fd0'],
      [0.4, 0.19, 8.5, 0, 0.095, -4.3, '#e0b23a'], // piso tátil
      [24, 3.6, 14.5, 0, 1.9, -16.75, '#efede6'], [24.1, 0.5, 14.6, 0, 0.35, -16.75, '#8d8f90'],
      ...parapet(-13, 13, -24.6, -6.6, 3.55, 5.1, '#85888b', '#cfcdc6'),
      [0.5, 3.6, 3.2, -12.75, 1.85, -8.2, '#85888b'], [0.5, 3.6, 3.2, 12.75, 1.85, -8.2, '#85888b'],
      ...cobogo(3.4, 12.4, -7, 3.3), ...cobogo(-23.5, -11.5, 12.4, 3.1, true), ...cobogo(-23.5, -11.5, -12.4, 3.1, true),
      ...mullions(-4.6, 2.6, -9.4, 0.15, 3.3, 1.2), ...mullions(-11, -6.6, -9.4, 1.2, 3, 1.1),
      [2.2, 6.6, 2.2, 8.6, 3.3, -22.6, '#dcdad3'], [2.5, 0.25, 2.5, 8.6, 6.7, -22.6, '#85888b'], // caixa d'água
      [1.7, 4.6, 0.4, 14.2, 2.3, -1.3, '#1f7f8c'], [1.74, 0.35, 0.44, 14.2, 4.5, -1.3, '#f4f4f0'], // totem
      ...van(-13.95, -5.6, '#d5262b')];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) b.push([2.3, 0.08, 1.5, -9.4 + i * 2.5, 4.55, -11.5 - j * 1.9, '#1f4f9c'], [2.34, 0.05, 0.06, -9.4 + i * 2.5, 4.6, -11.5 - j * 1.9, '#9db8df']);
    for (const x of [-9, -5.5, 1]) b.push([1.1, 0.8, 0.9, x, 4.7, -20.5, '#e9e9e5']);
    const p = boxParts(b); for (let i = 0; i < 6; i++) p.push([new THREE.IcosahedronGeometry(0.62, 0).translate(5.4 + i * 1.4, 0.6, -5.6), '#4f7d3a']);
    return merge([...p, ...tree(14.7, -8), ...tree(14.7, -17, 1.15), ...tree(6, -2.6, 0.9), ...tree(11, -2.6)]);
  },
  glass: [[7.2, 3.1, 0.06, -1, 1.7, -9.44, ''], [4.4, 1.8, 0.06, -8.8, 2.1, -9.44, '']],
  signs: [['UBS', '#ffffff', 5.9, 2.2, -6.75, 1.7], ['✚ UNIDADE BÁSICA DE SAÚDE', '#ffffff', 0, 4.34, -6.55, 1.05], ['✚', '#ffffff', 14.2, 3.2, -1.06, 1.5], ['✚ SAÚDE', '#ffffff', 13.05, 4.34, -15.5, 1.05, true]],
};
/** Escola municipal: dois pavimentos com faixa colorida, telha de barro e quadra coberta. */
const SCHOOL: Unit = {
  w: 40, d: 32,
  geometry: () => {
    const wall = '#f3e9cf', blue = '#2b62b5', b: Box[] = [...lot(40, 32), lawn(-19.8, -1, -4.6, -1), lawn(-19.8, 19.8, -31.8, -30.2),
      [23, 6.6, 8.5, -7.5, 3.45, -10.5, wall], [23.1, 0.9, 8.6, -7.5, 0.6, -10.5, blue], [23.1, 0.35, 8.6, -7.5, 3.65, -10.5, blue], [3.4, 7.8, 9, 5.2, 4, -10.4, blue], [5, 0.25, 3.4, 5.2, 3.2, -4.6, '#f7f7f3'], [0.2, 3.1, 0.2, 3, 1.6, -3.2, '#f7f7f3'], [0.2, 3.1, 0.2, 7.4, 1.6, -3.2, '#f7f7f3'],
      [8.5, 3.6, 13, -14.7, 1.95, -22, wall], [8.6, 0.9, 13.1, -14.7, 0.6, -22, blue],
      [21, 0.18, 14.5, 4.5, 0.1, -22.4, '#2f8a63'], [19, 0.2, 0.12, 4.5, 0.105, -16.3, '#fff'], [19, 0.2, 0.12, 4.5, 0.105, -28.5, '#fff'], [0.12, 0.2, 12.2, 4.5, 0.105, -22.4, '#fff'], [0.12, 0.2, 12.2, -5, 0.105, -22.4, '#fff'], [0.12, 0.2, 12.2, 14, 0.105, -22.4, '#fff'],
      [9.5, 0.17, 12, 14.8, 0.085, -7, '#55575a'], ...van(16.5, -7, '#f0b41e')];
    for (const x of [-5.4, -0.4, 4.5, 9.4, 14.4]) for (const z of [-15.6, -29.2]) b.push([0.3, 5, 0.3, x, 2.5, z, '#d9d9d5']);
    const roof = (x: number, z: number, l: number, w: number, y: number, h: number): Part => [new THREE.CylinderGeometry(0, Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).scale(l, h, w).translate(x, y + h / 2, z), '#a9573a'];
    const arch = new THREE.CylinderGeometry(9, 9, 21, 14, 1, true, Math.PI / 2 - 0.86, 1.72).rotateZ(Math.PI / 2), under = arch.clone(), ix = under.index!; for (let k = 0; k < ix.count; k += 3) { const a = ix.getX(k); ix.setX(k, ix.getX(k + 1)); ix.setX(k + 1, a); }
    arch.computeBoundingBox(); const bb = arch.boundingBox!, my = 5 - bb.min.y, mz = -22.4 - (bb.min.z + bb.max.z) / 2, mx = 4.5 - (bb.min.x + bb.max.x) / 2;
    return merge([...boxParts(b), roof(-7.5, -10.5, 24.4, 9.9, 6.75, 2.2), roof(-14.7, -22, 9.8, 14.3, 3.75, 1.7), [arch.translate(mx, my, mz), '#d4dade'], [under.translate(mx, my, mz), '#8f979c'], ...flag(9.6, -2), ...tree(-18.2, -2.8, 0.9), ...tree(-1.9, -2.8, 0.8), ...tree(18, -30, 1.1)]);
  },
  glass: [...[0, 1].flatMap((f) => [-17, -13, -9, -5, -1].map((x): Box => [2.9, 1.4, 0.06, x + 0.4, 2 + f * 3.1, -6.22, ''])), [3.2, 2.7, 0.06, 5.2, 1.5, -5.88, '']],
  signs: [['ESCOLA', '#ffffff', 5.2, 6.4, -5.86, 0.95], ['ESCOLA MUNICIPAL', '#2b62b5', -11, 3.02, -6.14, 0.7]],
};
/** Base de segurança: bloco baixo azul e branco, viaturas e antena. */
const SAFETY: Unit = {
  w: 26, d: 21,
  geometry: () => {
    const navy = '#1d3566', b: Box[] = [...lot(26, 21), lawn(-12.8, 12.8, -20.8, -19.4), lawn(8, 12.8, -5, -1), [12, 0.17, 7, -6.6, 0.085, -4, '#55575a'], ...[-12.4, -9.5, -6.6, -3.7, -0.8].map((x): Box => [0.12, 0.19, 5, x, 0.095, -4, '#f4f4f0']),
      [20, 3.7, 10, 0, 1.95, -13.6, '#eceef0'], [20.1, 0.8, 10.1, 0, 1.0, -13.6, navy], ...parapet(-10.5, 10.5, -19.1, -8, 3.6, 4.8, navy, '#c9c9c4'), [0.4, 3.5, 0.4, 10, 1.85, -8.3, '#eceef0'], [0.4, 3.5, 0.4, -10, 1.85, -8.3, '#eceef0'],
      [6, 3, 6, 6, 6, -15.5, '#eceef0'], [6.4, 0.4, 6.4, 6, 7.6, -15.5, navy], ...mullions(1, 5.8, -8.55, 0.15, 3.1, 1.2), ...van(-10.95, -4.2, '#1d3566'), ...van(-5.15, -4.2, '#1d3566'), [0.5, 0.2, 0.3, -11.3, 2.2, -3, '#e02020'], [0.5, 0.2, 0.3, -5.5, 2.2, -3, '#e02020']];
    return merge([...boxParts(b), [new THREE.CylinderGeometry(0.06, 0.16, 9, 5).translate(-7.5, 8.5, -16.5), '#b9bcbe'], ...flag(6.8, -2.6), ...tree(11.4, -3), ...tree(11.6, -17)]);
  },
  glass: [[4.8, 2.9, 0.06, 3.4, 1.6, -8.58, ''], ...[-8, -5, -2].map((x): Box => [2, 1.2, 0.06, x, 2.4, -8.57, '']), [5, 1.3, 0.06, 6, 6.3, -12.47, '']],
  signs: [['SEGURANÇA', '#ffffff', 0, 4.2, -7.95, 0.95]],
};
/** por tipo de serviço: escola, saúde, segurança */
export const UNITS: Unit[] = [SCHOOL, UBS, SAFETY];

const unitMat = new THREE.MeshLambertMaterial({ vertexColors: true });
/** vidro das unidades: acende à noite */
export const unitGlass = new THREE.MeshLambertMaterial({ color: '#33505f', emissive: '#ffc678', emissiveIntensity: 0 });
const geos: (THREE.BufferGeometry[] | undefined)[] = [], signMats = new Map<string, [THREE.MeshBasicMaterial, number]>();
function signMat(text: string, color: string): [THREE.MeshBasicMaterial, number] {
  const k = text + color, old = signMats.get(k); if (old) return old;
  const c = document.createElement('canvas'), x = c.getContext('2d')!, font = '800 96px "Atkinson Hyperlegible Next", Arial, sans-serif', cross = text.startsWith('✚'), t = text.replace(/^✚ ?/, ''); x.font = font;
  const tw = t ? x.measureText(t).width : 0, cw = cross ? 92 : 0, gap = cross && t ? 30 : 0; c.width = Math.ceil(tw + cw + gap + 16); c.height = 112; x.font = font; x.fillStyle = color; x.textBaseline = 'middle';
  if (cross) { x.fillRect(8 + 30, 10, 32, 92); x.fillRect(8, 40, 92, 32); } x.fillText(t, 8 + cw + gap, 60);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const r: [THREE.MeshBasicMaterial, number] = [new THREE.MeshBasicMaterial({ map: tex, transparent: true, polygonOffset: true, polygonOffsetFactor: -2 }), c.width / c.height]; signMats.set(k, r); return r;
}
/** canteiro de obras: terra, tapume, grua e o prédio subindo; `at(p)` mostra o avanço (0 a 1) */
export function workModel(type: number): { model: THREE.Group; at: (p: number) => void } {
  const U = UNITS[type], G = new THREE.Group(), g = geoOf(type), { w, d } = U, zinc = '#dfe3e6', band = '#f0a01e', y = '#f2b21b', cx = -w / 2 + 3.5, cz = -d + 4;
  const wall = (l: number, x: number, z: number, side = false): Box[] => [[side ? 0.12 : l, 2, side ? l : 0.12, x, 1, z, zinc], [side ? 0.16 : l, 0.3, side ? l : 0.16, x, 1.75, z, band]];
  const site = new THREE.Mesh(boxes([[w, 0.12, d, 0, 0.06, -d / 2, '#93492d'], ...wall(w, 0, -d + 0.1), ...wall(d, -w / 2 + 0.1, -d / 2, true), ...wall(d, w / 2 - 0.1, -d / 2, true), ...wall(w * 0.62, -w * 0.19, -0.1), ...wall(w * 0.12, w * 0.44, -0.1),
    [0.9, 17, 0.9, cx, 8.5, cz, y], [2, 0.5, 2, cx, 0.3, cz, '#8b8a85'], [19, 0.7, 0.7, cx + 6.5, 16.6, cz, y], [1.6, 1.3, 1.2, cx - 2.6, 16.2, cz, '#6d7376'], [1.1, 1.3, 1.1, cx + 0.9, 15.4, cz, '#3a4954'], [0.08, 7, 0.08, cx + 12, 12.8, cz, '#26303a'], [1.6, 0.5, 1.6, cx + 12, 9.3, cz, '#b9b4a8'],
    [2.3, 1.5, 4.2, w * 0.27, 1.5, -5, '#c4622d'], [2.2, 1.7, 1.7, w * 0.27, 1.3, -1.9, '#e9e9e5'], [2.4, 0.7, 5.6, w * 0.27, 0.45, -4, '#17181a'], [3, 1, 2.4, -w * 0.3, 0.6, -3, '#c9b48a'], [2.6, 0.8, 1.4, -w * 0.08, 0.5, -2.6, '#a9573a']]), unitMat); site.castShadow = site.receiveShadow = true;
  // na fase de concreto, sem jardim nem carros: só o que está recuado das bordas do lote
  const yard = [new THREE.Plane(new THREE.Vector3(0, 0, -1), -5.4), new THREE.Plane(new THREE.Vector3(1, 0, 0), w / 2 - 2.9), new THREE.Plane(new THREE.Vector3(-1, 0, 0), w / 2 - 2.9)]; let set = false;
  const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0), raw = new THREE.MeshLambertMaterial({ color: '#b5aea2', clippingPlanes: [cut, ...yard], side: THREE.DoubleSide }), done = new THREE.MeshLambertMaterial({ vertexColors: true, clippingPlanes: [cut] }), a = new THREE.Mesh(g[0], raw), b = new THREE.Mesh(g[0], done); g[0].computeBoundingBox(); const top = g[0].boundingBox!.max.y;
  const [m, ratio] = signMat('OBRA DA PREFEITURA', '#1d0a30'), s = new THREE.Mesh(new THREE.PlaneGeometry(1.05 * ratio, 1.05), m); s.position.set(-w * 0.19, 0.9, 0.02); G.add(site, a, b, s);
  return { model: G, at: (p) => { if (!set) { set = true; G.updateMatrixWorld(); for (const k of yard) k.applyMatrix4(G.matrixWorld); } cut.constant = 0.25 + Math.min(1, p * 1.25) * top; a.visible = p < 0.8; b.visible = !a.visible; } };
}
const geoOf = (type: number) => (geos[type] ??= [UNITS[type].geometry(), boxes(UNITS[type].glass.map((b) => [...b.slice(0, 6), '#ffffff'] as Box))]);
/** monta uma unidade; geometrias e materiais são compartilhados entre as cópias */
export function unitModel(type: number): THREE.Group {
  const U = UNITS[type], G = new THREE.Group(), g = geoOf(type);
  const body = new THREE.Mesh(g[0], unitMat); body.castShadow = body.receiveShadow = true; G.add(body, new THREE.Mesh(g[1], unitGlass));
  for (const [t, c, x, y, z, h, side] of U.signs) { const [m, ratio] = signMat(t, c), s = new THREE.Mesh(new THREE.PlaneGeometry(h * ratio, h), m); s.position.set(x, y, z); if (side) s.rotation.y = Math.PI / 2; G.add(s); }
  return G;
}
