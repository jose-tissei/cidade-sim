/** Projeção equirretangular local (metros) em torno de uma origem. x = leste, y = norte. Suficiente para ~25 km. */
const R = 6371008.8;
const RAD = Math.PI / 180;

export interface Origin { lon: number; lat: number }
export interface Projection {
  origin: Origin;
  toXY(lon: number, lat: number): [number, number];
  toLonLat(x: number, y: number): [number, number];
}

export function makeProjection(origin: Origin): Projection {
  const kx = R * Math.cos(origin.lat * RAD) * RAD;
  const ky = R * RAD;
  return {
    origin,
    toXY: (lon, lat) => [(lon - origin.lon) * kx, (lat - origin.lat) * ky],
    toLonLat: (x, y) => [origin.lon + x / kx, origin.lat + y / ky],
  };
}
