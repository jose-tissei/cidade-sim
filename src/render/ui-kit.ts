/** Peças da interface: ícones, formatação, gráficos e atualização do DOM sem recriar o que não mudou. */
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** nomes vêm do OSM: sempre escapar antes de montar HTML */
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const num = (n: number, d = 0) => (+n.toFixed(d) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace('-', '−');
export const pct = (v: number, d = 0) => num(v * 100, d) + '%';
export const money = (v: number) => (v < 0 ? '−' : '') + 'R$ ' + (Math.abs(v) >= 1e6 ? num(Math.abs(v) / 1e6, 1) + ' mi' : num(Math.abs(v) / 1e3, Math.abs(v) < 1e4 ? 1 : 0) + ' mil');
export const sec = (v: number) => (Number.isFinite(v) ? num(v) + ' s' : 'sem dado');

const PATH = {
  inspect: '<circle cx="10" cy="10" r="7"/><path d="m15 15 7 7"/>', close: '<circle cx="12" cy="12" r="9.5"/><path d="M6 12h12" stroke-width="4"/>', signal: '<path d="M7 2h10v20H7z"/><path d="M12 5v3M12 10.500v3M12 16v3" stroke-width="4"/>',
  bus: '<path d="M3 4h18v14H3zM3 12h18M7 18v4M17 18v4"/>', service0: '<path d="M2 9 12 3l10 6-10 6zM6 12v7h12v-7"/>', service1: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>', service2: '<path d="M12 2 3 6v6c0 5 4 8 9 10 5-2 9-5 9-10V6z"/>',
  x: '<path d="m5 5 14 14M19 5 5 19" stroke-width="3"/>', layers: '<path d="m12 3 10 5-10 5L2 8zM2 13l10 5 10-5"/>', city: '<path d="M2 22h20M4 22V11h5v11M11 22l4-20 5 20"/>', flag: '<path d="M5 22V3h14l-4 5 4 5H5"/>',
  rewind: '<path d="M12 5 4 12l8 7zM21 5l-8 7 8 7z" fill="currentColor" stroke-width="1.5"/>',
  rotL: '<path d="M5 9a8 8 0 1 1-1 7M4 3v7h7"/>', rotR: '<path d="M19 9a8 8 0 1 0 1 7M20 3v7h-7"/>', tiltU: '<path d="M4 3h16M12 21V8M6 13l6-6 6 6"/>', tiltD: '<path d="M4 21h16M12 3v13M6 11l6 6 6-6"/>',
};
export type Icon = keyof typeof PATH;
export const icon = (k: Icon, w = 20) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true">${PATH[k]}</svg>`;
export const PAUSE = '<svg width="14" height="16" fill="currentColor" aria-hidden="true"><path d="M0 0h5v16H0zM9 0h5v16H9z"/></svg>';
export const arrow = (rad: number) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" style="transform:rotate(${Math.round((-rad * 180) / Math.PI)}deg)" aria-hidden="true"><path d="M2 12h18M13 5l7 7-7 7"/></svg>`;
/** cor E forma: visto = verde, triângulo = amarelo, traço = vermelho; sem semáforo: losango cede, ponto tem a preferência */
export const lamp = (v: 0 | 1 | 2 | 'cede' | 'pref') => {
  const s = (label: string, d: string) => `<svg width="18" height="18" role="img" aria-label="${label}">${d}</svg>`;
  return v === 2 ? s('verde', '<circle cx="9" cy="9" r="8" fill="#157347"/><path d="m5 9 3 3 5-6" stroke="#fff" stroke-width="2.2" fill="none"/>') : v === 1 ? s('amarelo', '<path d="M9 1l8 15H1z" fill="#ffc72c" stroke="#584a68"/>') : v === 0 ? s('vermelho', '<path d="M2 2h14v14H2z" fill="#ad2f18"/><path d="M5 9h8" stroke="#fff" stroke-width="2.6"/>')
    : v === 'cede' ? s('dá a preferência', '<path d="M1 2h16L9 17z" fill="none" stroke="#ad2f18" stroke-width="2.4"/>') : s('preferencial', '<path d="M9 1l8 8-8 8-8-8z" fill="#ffc72c" stroke="#1d0a30" stroke-width="1.6"/>');
};
export const kv = (k: string, v: string) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
export const bar = (k: string, v: string, p: number, red = false) => `<div class="via"><span>${k}</span><b>${v}</b><div class="barra"><i class="${red ? 'r' : ''}" style="width:${Math.round(Math.max(0, Math.min(100, p)))}%"></i></div></div>`;
export const big = (n: string, unit: string, title: string, sub = '', cls = '') => `<div class="gr"><span class="t n">${n}${unit ? `<small> ${unit}</small>` : ''}</span><div class="${cls}"><b>${title}</b>${sub}</div></div>`;
export const btn = (act: string, label: string, cls = '', off = false, aria = '') => `<button class="bt ${cls}" data-act="${act}"${off ? ' disabled' : ''}${aria ? ` aria-label="${aria}"` : ''}>${label}</button>`;

/** série (NaN = buraco) → caminho SVG */
export function line(a: ArrayLike<number>, W: number, H: number, max: number): string {
  let s = '', up = true; for (let i = 0; i < a.length; i++) { if (Number.isNaN(a[i])) { up = true; continue; } s += (up ? 'M' : 'L') + (((i + 0.5) / a.length) * W).toFixed(1) + ' ' + (H - (a[i] / max) * (H - 3)).toFixed(1); up = false; } return s || 'M0 0';
}

/** leva `el` ao estado de `html` preservando os nós iguais: foco, toque em andamento e rolagem não se perdem */
export function patch(el: Element, html: string) {
  if ((el as any).__h === html) return; (el as any).__h = html;
  const t = document.createElement('template'); t.innerHTML = html; sync(el, t.content);
}
function sync(a: Node, b: Node) {
  const A = [...a.childNodes], B = [...b.childNodes];
  B.forEach((n, i) => {
    const o = A[i]; if (!o) { a.appendChild(n); return; }
    if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName || (o as Element).id !== (n as Element).id) { a.replaceChild(n, o); return; }
    if (o.nodeType === 3) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return; }
    if (!(o instanceof Element) || !(n instanceof Element)) return;
    for (const x of [...o.attributes]) if (!n.hasAttribute(x.name)) o.removeAttribute(x.name);
    for (const x of n.attributes) if (o.getAttribute(x.name) !== x.value) o.setAttribute(x.name, x.value);
    if (o instanceof HTMLInputElement) { const m = n as HTMLInputElement; if (o.type === 'checkbox') o.checked = m.checked; return; }
    if (o instanceof HTMLSelectElement) { if (o !== document.activeElement) o.value = (n as HTMLSelectElement).value; return; }
    sync(o, n);
  });
  for (let i = B.length; i < A.length; i++) a.removeChild(A[i]);
}
