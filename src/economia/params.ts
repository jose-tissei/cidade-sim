/**
 * Parâmetros fiscais PLAUSÍVEIS (ordem de grandeza de um município de ~400 mil hab.), NÃO calibrados com o orçamento real.
 * Valores anuais em R$; o sistema divide por 365 por dia simulado.
 */
export const FISCAL = {
  iptuPerDwelling: 650,
  issPerJob: 2400,
  transferPerCapita: 4200,
  roadPerKm: { 0: 30000, 1: 22000, 2: 16000, 3: 12000, 4: 9000, 5: 6000, 6: 5000, 7: 4000 } as Record<number, number>,
  perStudent: 8000,
  healthPerCapita: 1300,
  securityPerCapita: 250,
  adminPerCapita: 900,
  busPerKm: 7.5,
  facilityOpex: { 0: 2_400_000, 1: 1_800_000, 2: 1_500_000, 3: 600_000 } as Record<number, number>,
  facilityBuild: { 0: 9_000_000, 1: 4_500_000, 2: 3_000_000, 3: 2_000_000 } as Record<number, number>,
  busLineBuild: 300_000,
};
