// Baixa: malha de setores censitários 2022 c/ atributos (PR), CSV básico (validação) e CNEFE 2022 de Maringá.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { RAW, UA } from './config.ts';

const S = 'https://ftp.ibge.gov.br/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios';
const C = 'https://ftp.ibge.gov.br/Cadastro_Nacional_de_Enderecos_para_Fins_Estatisticos/Censo_Demografico_2022/Arquivos_CNEFE/CSV/Municipio/41_PR/4115200_MARINGA.zip';
const files: [string, string][] = [
  [`${S}/malha_com_atributos/setores/shp/UF/PR/PR_setores_CD2022.zip`, `${RAW}/ibge_shp`],
  [`${S}/Agregados_por_Setor_csv/Agregados_por_setores_basico_BR_20260520.zip`, `${RAW}/ibge_csv`],
  [C, `${RAW}/cnefe`],
];
for (const [url, dir] of files) {
  mkdirSync(dir, { recursive: true });
  const zip = `${dir}/src.zip`;
  if (!existsSync(zip)) {
    console.log('baixando', url);
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(url + ' HTTP ' + res.status);
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  }
  const entries = unzipSync(new Uint8Array(readFileSync(zip)));
  for (const [name, data] of Object.entries(entries)) writeFileSync(`${dir}/${name.split('/').pop()}`, data);
}
console.log('IBGE ok');
