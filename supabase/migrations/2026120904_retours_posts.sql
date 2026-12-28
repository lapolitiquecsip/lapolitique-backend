-- Retour sur chaque post publié + suivi « prévu / posté » de l'agenda (09/12/2026, demande d'Hippolyte : « on ne voit pas
-- ce qui a été effectivement posté ; je veux des retours en temps réel : ce post n'a pas marché, quoi améliorer la
-- prochaine fois, et que ça auto-apprenne au fur et à mesure des posts »).

-- iris_nos_posts.retour : { h24: {…mesure au même âge…}, h48: {…}, analyse: { pourquoi, a_ameliorer[], garder[], lecon, le } }
alter table public.iris_nos_posts add column if not exists retour jsonb;

-- agenda_posts : ce qui a vraiment été posté sur le créneau (Instagram et TikTok).
alter table public.agenda_posts add column if not exists publications jsonb not null default '[]'::jsonb;
alter table public.agenda_posts add column if not exists publie_le timestamptz;
alter table public.agenda_posts drop constraint if exists agenda_posts_statut_check;
alter table public.agenda_posts add constraint agenda_posts_statut_check
  check (statut in ('prevu','rappel','en_production','pret','remis','publie','manque','annule'));
