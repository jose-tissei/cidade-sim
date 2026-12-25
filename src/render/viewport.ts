/** Câmera 2D: converte metros (mundo, y para o norte) ↔ pixels (tela, y para baixo). */
export class Viewport {
  cx = 0; cy = 0;
  /** pixels por metro */
  k = 0.06;
  w = 800; h = 600;
  version = 0;
  toScreenX(x: number) { return (x - this.cx) * this.k + this.w / 2; }
  toScreenY(y: number) { return (this.cy - y) * this.k + this.h / 2; }
  toWorldX(sx: number) { return (sx - this.w / 2) / this.k + this.cx; }
  toWorldY(sy: number) { return this.cy - (sy - this.h / 2) / this.k; }
  bounds(margin = 0): [number, number, number, number] {
    return [this.toWorldX(-margin), this.toWorldY(this.h + margin), this.toWorldX(this.w + margin), this.toWorldY(-margin)];
  }
  pan(dxPx: number, dyPx: number) { this.cx -= dxPx / this.k; this.cy += dyPx / this.k; this.version++; }
  zoomAt(sx: number, sy: number, factor: number) {
    const wx = this.toWorldX(sx), wy = this.toWorldY(sy);
    this.k = Math.max(0.02, Math.min(8, this.k * factor));
    this.cx = wx - (sx - this.w / 2) / this.k; this.cy = wy + (sy - this.h / 2) / this.k;
    this.version++;
  }
  fit(minX: number, minY: number, maxX: number, maxY: number) {
    this.cx = (minX + maxX) / 2; this.cy = (minY + maxY) / 2;
    this.k = Math.min(this.w / (maxX - minX), this.h / (maxY - minY)) * 0.95;
    this.version++;
  }
}
