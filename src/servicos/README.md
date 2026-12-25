# servicos — cobertura de escola / saúde / segurança
**Responsabilidade:** tempo de viagem até a unidade mais próxima (Dijkstra multi-fonte no grafo, em tempo livre, respeita vias fechadas; aproxima o sentido inverso pelo sentido direto) → cobertura = % de residentes ≤ 8 min (escola/segurança) ou 10 min (saúde), por setor e total. Fonte das unidades: OSM (`school/kindergarten/college/university`, `hospital/clinic/doctors`, `police/fire_station`).
**Eventos:** escuta `road:changed`, `facility:added`; emite `services:updated`. `addFacility` (ação do jogador) também cria um lugar com empregos.
**Estender:** capacidade/lotação (alunos × vagas) afetando atratividade; raios por tipo; custo de manutenção por faixa.
