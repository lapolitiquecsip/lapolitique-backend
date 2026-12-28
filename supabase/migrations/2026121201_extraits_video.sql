-- Extraits vidéo des reels venant de YouTube et autres plateformes (12/12/2026, Hippolyte : « reprends des extraits des
-- chaînes sur YouTube etc. ! »). Les serveurs (GitHub, VPS) sont bloqués par YouTube : c'est le PC d'Hippolyte qui
-- télécharge (oscar.ts --extraits-pc, tâche planifiée Windows toutes les 5 min). Edgar donne le lien et la phrase exacte ;
-- le PC trouve la phrase dans les sous-titres, coupe l'extrait à la seconde, le range dans le stockage, et relance Oscar.
create table if not exists public.extraits_video (
  id          text primary key,                -- empreinte (source + citation + minutage demandé)
  source      text not null,                   -- page de la vidéo (YouTube, Dailymotion, X…)
  citation    text,                            -- les mots exacts demandés par Edgar
  vers_s      numeric,                         -- minutage approximatif (facultatif) pour aider la recherche
  debut_s     numeric,                         -- minutage retenu (trouvé dans les sous-titres, ou donné)
  fin_s       numeric,
  statut      text not null default 'a_telecharger' check (statut in ('a_telecharger','pret','echec')),
  fichier     text,                            -- publications/extraits/<id>.mp4
  mots        jsonb,                           -- [{ mot, debut, fin }] relatifs au début de l'extrait (sous-titres calés)
  chaine      text,                            -- nom de la chaîne (crédit à l'écran)
  tache       uuid,                            -- tâche Oscar v4 qui attend cet extrait
  erreur      text,
  cree_le     timestamptz not null default now(),
  maj_le      timestamptz not null default now()
);
create index if not exists extraits_video_statut on public.extraits_video (statut);
alter table public.extraits_video enable row level security;   -- clé service seulement
