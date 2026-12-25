# populacao — residentes, domicílios, empregos, demografia
**Responsabilidade:** `PlaceTable` (lugares = lotes CNEFE + serviços) e distribuição da população.
- Residentes: população do setor (IBGE 2022) distribuída nos lotes residenciais do CNEFE ∝ domicílios (maiores restos ⇒ total do setor conservado exatamente; testado).
- Empregos por tipo de lote (`JOBS_PER_UNIT`, premissas) + serviços; total escalado para ≈ trabalhadores esperados ×1,02.
- Demografia (`demografia.ts`): fatias etárias PREMISSA (a malha básica não traz idade) → papéis infantil/pré-escola/aluno/universitário/trabalhador/aposentado/outro.
**Entradas:** `BakedCity`, `RoadGraph`. **Saída:** `PopulationBuild { places, sectorPlaces, facilityPlace }`.
**Eventos:** nenhum diretamente (economia emite `population:changed` ao crescer).
**Estender:** juntar `Agregados_por_setores_demografia` do IBGE para pirâmide etária real por setor; renda do responsável para carro/atratividade.
