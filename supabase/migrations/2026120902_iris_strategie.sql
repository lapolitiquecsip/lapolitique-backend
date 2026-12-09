-- 09/12/2026 — Iris applique à NOTRE compte ce qu'elle apprend des comptes de la niche (demande d'Hippolyte) :
-- la stratégie qu'elle en tire est gardée jour par jour (et la dernière dans qg_etat « iris_strategie »).
alter table public.iris_bilans add column if not exists strategie jsonb;
