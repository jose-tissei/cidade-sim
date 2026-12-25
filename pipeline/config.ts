// Recorte da POC: perímetro das áreas urbanas (SITUACAO=Urbana) do município de Maringá/PR
// (IBGE 4115200) + margem. Exclui a zona rural (21 setores, ~0,1% da população).
export const CITY = {
  name: 'Maringá',
  ibge: '4115200',
  osmRelation: 297521,
  population2022: 409657,
  // [oeste, sul, leste, norte]
  bbox: [-52.075, -23.53, -51.855, -23.35] as [number, number, number, number],
};
export const UA = 'cidade-sim-poc/0.1 (offline data bake; contact via repo)';
export const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
export const RAW = 'data/raw';
export const OUT = 'public/data';
