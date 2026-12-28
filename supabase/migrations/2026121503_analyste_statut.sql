-- 15/12/2026 : la migration 2026121402_analyste n'avait pas élargi la règle du statut : inscrire un concurrent de
-- l'Analyste (statut « analyste », hors veille d'Iris) échouait en silence (iris_comptes_statut_check).
alter table public.iris_comptes drop constraint if exists iris_comptes_statut_check;
alter table public.iris_comptes add constraint iris_comptes_statut_check
  check (statut in ('propose', 'suivi', 'refuse', 'pause', 'analyste'));
