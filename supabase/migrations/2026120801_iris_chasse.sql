-- Iris 3 — la chasseuse de formats (08/12/2026, accord d'Hippolyte : « go … je suis ok pour tout »).
-- 1. iris_pepites : vidéos et posts qui SURPERFORMENT dans notre niche (recherche TikTok/Instagram par mots-clés,
--    et posts exceptionnels des comptes suivis), préparés pour être regardés (planches d'images, sous-titres),
--    puis analysés par Iris (Codex, abonnement ChatGPT d'Hippolyte — pas de Gemini gratuit, décision du 08/12).
-- 2. iris_formats : la bibliothèque de formats (« Et si X gagnait ? », « Vrai/faux en 30 s »…) : exemples,
--    performance chez les autres ET chez nous.
-- 3. iris_nos_posts : nos propres posts Instagram et TikTok relevés toutes les heures (courbe de démarrage),
--    pour réagir en direct quand un post décolle ou cale.
-- Clé de service seulement (RLS sans politique) : rien n'est exposé au site. Aucun nom de commentateur stocké.
-- Budget : poste « veille » porté à 2 $ par mois (budget-claude.ts).

create table if not exists public.iris_pepites (
  id               uuid primary key default gen_random_uuid(),
  plateforme       text not null check (plateforme in ('instagram', 'tiktok')),
  post_id          text not null,
  url              text,
  auteur           text,                 -- pseudo, sans arobase
  auteur_nom       text,
  auteur_abonnes   bigint,
  publie_le        timestamptz,
  format           text,                 -- video, reel, carrousel, image
  duree_s          numeric,
  legende          text,
  miniature        text,
  vues             bigint,
  likes            bigint,
  commentaires     bigint,
  partages         bigint,
  enregistrements  bigint,
  ratio            numeric,              -- vues ÷ abonnés de l'auteur (le signal « format » : petit compte, grosses vues)
  s                numeric,              -- écart à la normale de l'auteur (comptes suivis, iris_scores)
  note             numeric,              -- classement du jour
  origine          text not null,        -- recherche | suivi
  requetes         text[] not null default '{}',
  statut           text not null default 'nouvelle' check (statut in ('nouvelle', 'a_preparer', 'prete', 'analysee', 'ecartee')),
  medias           jsonb,                -- { couverture, accroche, deroule, coupes, coupes_par_s, duree, transcription, erreur }
  decomposition    jsonb,                -- écrite par Iris (« analyse » est un mot réservé de PostgreSQL) (accroche, déroulé, rythme, pourquoi, à notre sauce…)
  format_iris      text,                 -- slug de iris_formats
  analyse_par      text,
  analyse_le       timestamptz,
  vu_le            timestamptz not null default now(),
  cree_le          timestamptz not null default now(),
  unique (plateforme, post_id)
);
create index if not exists iris_pepites_statut on public.iris_pepites (statut, note desc);
create index if not exists iris_pepites_auteur on public.iris_pepites (plateforme, auteur);

create table if not exists public.iris_formats (
  slug             text primary key,
  nom              text not null,
  description      text,
  recette          jsonb,                -- { accroche, deroule, duree, rythme, texte_ecran, voix, cta, pieges }
  exemples         int not null default 0,
  ratio_median     numeric,
  essais           jsonb not null default '[]'::jsonb,   -- nos posts faits sur ce format et leur résultat
  score_chez_nous  numeric,              -- médiane de nos essais rapportée à notre médiane du format (1 = normal)
  statut           text not null default 'observe' check (statut in ('observe', 'a_tester', 'en_test', 'gagnant', 'abandonne')),
  notes            text,
  cree_le          timestamptz not null default now(),
  maj_le           timestamptz not null default now()
);

create table if not exists public.iris_nos_posts (
  id               uuid primary key default gen_random_uuid(),
  plateforme       text not null check (plateforme in ('instagram', 'tiktok')),
  post_id          text not null,
  url              text,
  publie_le        timestamptz,
  format           text,
  legende          text,
  duree_s          numeric,
  miniature        text,
  format_iris      text,                 -- format de la bibliothèque utilisé (noté par Iris)
  dernier          jsonb,                -- derniers chiffres { le, age_h, vues, portee, likes, commentaires, partages, enregistrements, abonnements }
  serie            jsonb not null default '[]'::jsonb,   -- un point par heure les 72 premières heures, puis par jour
  alertes          text[] not null default '{}',         -- « decolle », « cale » : une seule fois chacune
  maj_le           timestamptz not null default now(),
  unique (plateforme, post_id)
);

alter table public.iris_pepites enable row level security;
alter table public.iris_formats enable row level security;
alter table public.iris_nos_posts enable row level security;

-- Déclenchement à l'heure près par pg_cron (même recette que ig-apprendre, fonction gh_declencher de 2026120301).
-- Chasse : 6 h 40 UTC (7 h 40 à Paris l'hiver), après le relevé du matin d'Iris (5 h 17 UTC) ; une seconde à 15 h 40 UTC.
-- Direct : nos posts, toutes les heures de 6 h à 21 h UTC.
select cron.unschedule(jobid) from cron.job where jobname in ('iris-chasse', 'iris-direct');
select cron.schedule('iris-chasse', '40 6,15 * * *',
  $$ select public.gh_declencher('iris-chasse.yml', '{"mode":"chasse"}'::jsonb) $$);
select cron.schedule('iris-direct', '25 6-21 * * *',
  $$ select public.gh_declencher('iris-chasse.yml', '{"mode":"direct"}'::jsonb) $$);
