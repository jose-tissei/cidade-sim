import * as THREE from 'three';
import { boxes, merge } from './models.ts';

/** O que dá vida à rua, visto de perto: ônibus, pessoas, pontos de ônibus e placas das unidades que já existem. Medidas em metros. */
type Box = Parameters<typeof boxes>[0][number];
type Part = Parameters<typeof merge>[0][number];

/** ônibus urbano, frente em +x; de longe basta uma caixa rosa, a cor dos ônibus na legenda */
export const busGeometry = () => {
  const b: Box[] = [[11.5, 1.05, 2.5, 0, 0.98, 0, '#f3f3f0'], [11.5, 0.5, 2.52, 0, 0.75, 0, '#e0248a'], [11.4, 1.05, 2.42, 0, 2.02, 0, '#1d262e'], [11.5, 0.5, 2.5, 0, 2.78, 0, '#f3f3f0'], [11.2, 0.1, 2.2, 0, 3.07, 0, '#dcdcd8'],
    [2.6, 0.26, 1.7, -2.2, 3.2, 0, '#c9ccce'], [0.06, 1.5, 2.2, 5.75, 1.95, 0, '#26343f'], [0.08, 0.34, 1.9, 5.77, 2.78, 0, '#ffb41f'], [0.08, 0.2, 0.4, 5.77, 0.85, 0.9, '#fff6d8'], [0.08, 0.2, 0.4, 5.77, 0.85, -0.9, '#fff6d8'], [0.08, 0.24, 0.3, -5.77, 1.1, 1, '#c41e1e'], [0.08, 0.24, 0.3, -5.77, 1.1, -1, '#c41e1e']];
  for (const x of [-4.4, -2.9, -1.4, 0.1, 1.6, 3.1, 4.6]) b.push([0.12, 1.05, 2.46, x, 2.02, 0, '#f3f3f0']);
  for (const x of [4.35, -0.6]) b.push([1.1, 2.1, 0.05, x, 1.6, 1.25, '#3a4954'], [0.06, 2.1, 0.07, x, 1.6, 1.26, '#f3f3f0']); // portas, do lado da calçada
  const wheels = [3.3, -3.1].flatMap((x) => [1.12, -1.12].map((z): Part => [new THREE.CylinderGeometry(0.48, 0.48, 0.32, 10).rotateX(Math.PI / 2).translate(x, 0.48, z), '#141517']));
  return merge([...b.map(([l, h, w, x, y, z, c]): Part => [new THREE.BoxGeometry(l, h, w).translate(x, y, z), c]), ...wheels]);
};
export const busFar = () => boxes([[11.5, 2.9, 2.5, 0, 1.75, 0, '#ffffff'], [11.55, 0.95, 2.55, 0, 2.1, 0, '#26303a']]);

export const personFar = () => boxes([[0.4, 1.15, 0.5, 0, 0.75, 0, '#ffffff'], [0.32, 0.34, 0.32, 0, 1.55, 0, '#b98a68']]);
/** camiseta e mangas: recebem a cor de cada pessoa */
export const personShirt = () => merge([[new THREE.CylinderGeometry(0.19, 0.16, 0.62, 7).scale(0.75, 1, 1.15).translate(0, 1.13, 0), '#ffffff'], [new THREE.BoxGeometry(0.13, 0.34, 0.12).rotateZ(0.25).translate(0.04, 1.24, 0.26), '#f2f2f2'], [new THREE.BoxGeometry(0.13, 0.34, 0.12).rotateZ(-0.25).translate(-0.04, 1.24, -0.26), '#f2f2f2']]);
/** pernas, braços e cabeça; `s` = qual perna vai à frente */
export const personBody = (s: 1 | -1, skin: string, hair: string, pants: string) => {
  const leg = (z: number, a: number): Part[] => [[new THREE.BoxGeometry(0.16, 0.8, 0.15).translate(0, -0.4, 0).rotateZ(a).translate(0, 0.86, z), pants], [new THREE.BoxGeometry(0.26, 0.09, 0.14).translate(0.05, -0.82, 0).rotateZ(a).translate(0, 0.86, z), '#2a2a2c']];
  return merge([...leg(0.1, 0.38 * s), ...leg(-0.1, -0.38 * s), [new THREE.BoxGeometry(0.1, 0.34, 0.09).rotateZ(-0.5 * s).translate(-0.12 * s, 0.96, 0.27), skin], [new THREE.BoxGeometry(0.1, 0.34, 0.09).rotateZ(0.5 * s).translate(0.12 * s, 0.96, -0.27), skin],
    [new THREE.SphereGeometry(0.14, 9, 7).translate(0.01, 1.62, 0), skin], [new THREE.SphereGeometry(0.155, 9, 5, 0, Math.PI * 2, 0, Math.PI * 0.55).translate(-0.02, 1.64, 0), hair]]);
};
/** ponto de ônibus com abrigo; a rua fica em −z */
export const shelter = () => boxes([[3.6, 0.12, 1.6, 0, 2.5, 0.1, '#e0248a'], [3.4, 1.9, 0.06, 0, 1.3, 0.75, '#9fc4cf'], [0.1, 2.5, 0.1, -1.6, 1.25, 0.75, '#5b6166'], [0.1, 2.5, 0.1, 1.6, 1.25, 0.75, '#5b6166'], [2.4, 0.1, 0.42, 0, 0.5, 0.45, '#7a5a3c'], [0.1, 0.5, 0.36, -1, 0.25, 0.45, '#5b6166'], [0.1, 0.5, 0.36, 1, 0.25, 0.45, '#5b6166'],
  [0.09, 3, 0.09, 2.5, 1.5, -0.4, '#5b6166'], [0.06, 0.7, 0.7, 2.5, 2.75, -0.4, '#e0248a'], [0.08, 0.3, 0.44, 2.5, 2.78, -0.4, '#ffffff']]);

/** placa em cubo, legível de qualquer lado: escola, saúde, segurança, terminal */
const TOTEM: [string, string][] = [['ESCOLA', '#1f57c4'], ['SAÚDE', '#c9242c'], ['SEGURANÇA', '#1d7a3a'], ['TERMINAL', '#c9700f']];
export const totemGeometry = () => {
  const pole = new THREE.BoxGeometry(0.3, 4.6, 0.3).translate(0, 2.3, 0), head = new THREE.BoxGeometry(4.2, 1.35, 4.2).translate(0, 5.2, 0), uv = pole.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.004, 0.01);
  const a = pole.toNonIndexed(), b = head.toNonIndexed(), g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) { const x = a.getAttribute(k), y = b.getAttribute(k), o = new Float32Array(x.array.length + y.array.length); o.set(x.array as Float32Array); o.set(y.array as Float32Array, x.array.length); g.setAttribute(k, new THREE.BufferAttribute(o, x.itemSize)); }
  return g;
};
export function totemMaterial(type: number) {
  const [t, c] = TOTEM[type], v = document.createElement('canvas'), x = v.getContext('2d')!; v.width = 512; v.height = 164; x.fillStyle = c; x.fillRect(0, 0, 512, 164); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
  let s = 116; do { s -= 4; x.font = `800 ${s}px Atkinson, Arial, sans-serif`; } while (x.measureText(t).width > 470 && s > 40); x.fillText(t, 256, 88);
  const m = new THREE.CanvasTexture(v); m.colorSpace = THREE.SRGBColorSpace; m.anisotropy = 8; return new THREE.MeshBasicMaterial({ map: m });
}
const rgb = (h: string): [number, number, number] => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
/** parede do prédio real de cada tipo de unidade */
export const WALL_PAINT = ['#f0cb5c', '#8fd2d8', '#8ea8dc', '#f0a860'].map(rgb);
export const SHIRT = ['#c8372d', '#2f6fd0', '#f0f0ec', '#26272b', '#e8b51e', '#2f8a57', '#d96aa0', '#7a4fb5', '#e07a2c', '#8fb7d9'].map(rgb);
