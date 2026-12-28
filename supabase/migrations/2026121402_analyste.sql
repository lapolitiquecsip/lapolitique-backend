-- L'analyste (14/12/2026, demande d'Hippolyte) : un agent qui suit les CONCURRENTS de chaque projet et NOS
-- comptes, et ne rend que des analyses et des recommandations (continuer, arrêter, essayer, copier, éviter),
-- jamais des listes de vidéos brutes. Projets : « lpcs » (La Politique c'est Simple) et « chinois »
-- (TikTok @chinois_chaque_jour). Collecte : src/scripts/marketing/analyste.ts ; rédaction : Iris (Codex, VPS),
-- partie L de sa consigne ; lecture : DAEDALUS (fonction analyste-espace) et un résumé court sur WhatsApp.

-- 1. Chaque compte suivi et chaque post de nous appartient à un projet.
alter table public.iris_comptes add column if not exists projet text not null default 'lpcs';
alter table public.iris_nos_posts add column if not exists projet text not null default 'lpcs';
create index if not exists iris_comptes_projet_idx on public.iris_comptes (projet, categorie, statut);
create index if not exists iris_nos_posts_projet_idx on public.iris_nos_posts (projet, publie_le desc);

-- 2. Notre compte dans le temps (abonnés, likes, nombre de vidéos) : un point par relevé.
create table if not exists public.analyste_compte (
  id          bigint generated always as identity primary key,
  projet      text not null,
  plateforme  text not null,
  pseudo      text,
  releve_le   timestamptz not null default now(),
  abonnes     bigint,
  likes       bigint,
  videos      integer,
  source      text
);
create index if not exists analyste_compte_idx on public.analyste_compte (projet, plateforme, releve_le desc);
alter table public.analyste_compte enable row level security;

-- 3. Les analyses rendues : une ligne = une analyse lisible (post, concurrents, semaine, démarrage d'un post).
create table if not exists public.analyste_notes (
  id               uuid primary key default gen_random_uuid(),
  projet           text not null check (projet in ('lpcs', 'chinois')),
  sorte            text not null check (sorte in ('demarrage', 'post', 'concurrents', 'semaine')),
  cible            text not null default '',          -- post_id (démarrage, post) ou jour/semaine (concurrents, semaine)
  titre            text not null,
  resume           text,
  verdict          text,                               -- « au-dessus », « dans la norme », « en dessous » (posts)
  recommandations  jsonb not null default '[]'::jsonb, -- [{action, quoi, pourquoi, preuve}]
  details          jsonb not null default '{}'::jsonb, -- points jugés, mouvements des concurrents, chiffres
  whatsapp         text,
  cree_le          timestamptz not null default now(),
  unique (projet, sorte, cible)
);
create index if not exists analyste_notes_idx on public.analyste_notes (projet, cree_le desc);
alter table public.analyste_notes enable row level security;

-- 4. Relevé toutes les 20 minutes (nos comptes ; les concurrents une fois par jour, décidé par le script).
select cron.unschedule(jobid) from cron.job where jobname = 'analyste-releve';
select cron.schedule('analyste-releve', '*/20 * * * *',
  $$ select public.gh_declencher('analyste.yml', '{"mode":"releve"}'::jsonb) $$);
