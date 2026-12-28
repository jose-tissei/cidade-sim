/**
 * Parâmetros fiscais PLAUSÍVEIS (ordem de grandeza de um município de ~400 mil hab.), NÃO calibrados com o orçamento real.
 * Valores anuais em R$; o sistema divide por 365 por dia simulado.
 */
export const FISCAL = {
  iptuPerDwelling: 650,
  issPerJob: 2400,
  /** calibrado para o jogo se equilibrar (~+R$ 1 mi por semana sem obras), não é dado real */
  transferPerCapita: 5900,
  roadPerKm: { 0: 30000, 1: 22000, 2: 16000, 3: 12000, 4: 9000, 5: 6000, 6: 5000, 7: 4000 } as Record<number, number>,
  perStudent: 8000,
  healthPerCapita: 1300,
  securityPerCapita: 250,
  adminPerCapita: 900,
  busPerKm: 7.5,
  facilityOpex: { 0: 2_400_000, 1: 1_800_000, 2: 1_500_000, 3: 600_000 } as Record<number, number>,
  facilityBuild: { 0: 9_000_000, 1: 4_500_000, 2: 3_000_000, 3: 2_000_000 } as Record<number, number>,
  busLineBuild: 300_000,
  signalBuild: 250_000, signalRemove: 20_000,
  /** faixa acima do original (R$ por km e sentido); repintar até o original */
  laneBuildKm: 3_000_000, lanePaintKm: 300_000,
  speedChange: 20_000,
  /** por rua fechada, por dia (desvio, agentes, sinalização) */
  closedPerDay: 10_000,
  startBalance: 30_000_000,
};
/** teto de velocidade (km/h) por classe de via: expressa 80, avenida 60, local 40 */
export const speedCap = (cls: number) => (cls <= 1 ? 80 : cls <= 4 ? 60 : 40);
