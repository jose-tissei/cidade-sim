# economia — demanda RCI, atratividade, orçamento, crescimento
**Responsabilidade:** a cada dia: demanda R (empregos/mão de obra + atratividade), C (população por emprego comercial), I (desemprego); atratividade por setor = 0,30·cobertura escola + 0,30·saúde + 0,15·segurança + 0,25·(1−congestionamento local); crescimento/declínio populacional (≤ ~2%/ano com demanda máxima, setores sorteados por atratividade³ ou (1−atr.)³) criando/removendo agentes; orçamento diário (IPTU, ISS, transferências × manutenção viária, alunos, saúde, segurança, administração, ônibus-km, unidades).
**Parâmetros:** `params.ts` — plausíveis, NÃO calibrados com o orçamento real.
**Obras** (`FISCAL`): toda ação com custo mostra o preço antes, é recusada sem saldo e pode ser desfeita por 10 s. Início: R$ 30 mi e cerca de +R$ 1 mi por semana sem obras. A demanda comercial é relativa à do primeiro dia.
**Eventos:** emite `budget:day`, `population:changed`; escuta `day`, `hour`, `services:updated`.
**Estender:** crescimento de prédios (níveis/uso do solo) por lote; zoneamento do jogador; impostos ajustáveis.

**Terrenos** (`landPrice`): R$ 500 a R$ 2.600 por m², da periferia ao centro, 1,5× de frente para avenida, mais indenização por m² construído de quem sai. Preços e venda são inventados; os lotes são os da prefeitura.
