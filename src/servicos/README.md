# servicos — cobertura de escola / saúde / segurança
**Responsabilidade:** distância **a pé, pela rua** até a unidade mais próxima (Dijkstra multi-fonte, sem mão de direção; rua fechada a carros continua valendo). Cobertura = % de moradores a até 800 m (escola), 1 km (saúde) ou 1,5 km (segurança), por setor e total. Fonte das unidades: OSM (`school/kindergarten/college/university`, `hospital/clinic/doctors`, `police/fire_station`).
**Eventos:** escuta `facility:added`; emite `services:updated`. `addFacility` (ação do jogador) também cria um lugar com empregos.
**Escolas** têm vagas estimadas (o OSM não informa). Escola construída pelo jogador recebe, na virada do dia, alunos excedentes de escolas a até 3 km (`agentes`).
**Estender:** custo de manutenção por unidade; lotação de saúde.

**Construir** (`Interventions.build`): o jogador compra um terreno e a obra leva dias (`FISCAL.facilityDays`). Enquanto isso ela é um `Project` em `projects`; pronta, vira unidade e emite `facility:ready`. O terreno (`Site`) fica em `sites` e vai para o jogo salvo.
