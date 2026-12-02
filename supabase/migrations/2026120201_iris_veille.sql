-- Iris 2.0 — veille des autres comptes (Instagram, TikTok, LinkedIn), étape 1 : collecte et scores.
-- Autorisée par Hippolyte le 02/12/2026 (« Lance l'étape 1 »), plafond 1 $ par mois (poste « veille »).
-- Préfixe iris_ : à ne pas confondre avec veille_posts (Lucie). Lecture et écriture par la clé de
-- service seulement (RLS sans politique) : aucune donnée exposée au site.
-- Aucune liste d'abonnés, aucun nom de commentateur n'est stocké.

create table if not exists public.iris_comptes (
  id          uuid primary key default gen_random_uuid(),
  plateforme  text not null check (plateforme in ('instagram', 'tiktok', 'linkedin')),
  pseudo      text not null,                      -- @ sans arobase ; LinkedIn : identifiant de la page
  nom         text,
  url         text,
  categorie   text,                               -- vulgarisation, generaliste, politique, institution…
  statut      text not null default 'propose' check (statut in ('propose', 'suivi', 'refuse', 'pause')),
  ajoute_par  text not null default 'iris',       -- iris | hippolyte
  abonnes     bigint,
  notes       text,
  cree_le     timestamptz not null default now(),
  maj_le      timestamptz not null default now(),
  unique (plateforme, pseudo)
);

create table if not exists public.iris_releves_comptes (
  id        bigint generated always as identity primary key,
  compte    uuid not null references public.iris_comptes(id) on delete cascade,
  jour      date not null,
  abonnes   bigint,
  nb_posts  bigint,
  lus       int,                                  -- publications lues à ce relevé
  source    text,
  usd       numeric(10, 6) not null default 0,
  erreur    text,
  cree_le   timestamptz not null default now(),
  unique (compte, jour)
);

create table if not exists public.iris_publications (
  id          uuid primary key default gen_random_uuid(),
  plateforme  text not null,
  post_id     text not null,
  compte      uuid not null references public.iris_comptes(id) on delete cascade,
  url         text,
  publie_le   timestamptz,
  format      text,                               -- reel, carrousel, image, video, texte, lien, document
  legende     text,
  hashtags    text[] not null default '{}',
  duree_s     numeric,
  nb_slides   int,
  miniature   text,
  couleurs    jsonb,
  -- Chiffres du dernier relevé et du précédent, et le dernier relevé fait dans chaque tranche d'âge
  -- (« <24h », « 24-72h », « 3-7j », « >7j ») : la ligne de base d'un auteur se lit ici, sans
  -- parcourir toute la série iris_releves.
  dernier     jsonb,
  precedent   jsonb,
  par_tranche jsonb not null default '{}',
  cree_le     timestamptz not null default now(),
  unique (plateforme, post_id)
);
create index if not exists iris_publications_compte on public.iris_publications (compte, publie_le desc);

-- Série temporelle : un relevé par publication et par passage.
create table if not exists public.iris_releves (
  id            bigint generated always as identity primary key,
  publication   uuid not null references public.iris_publications(id) on delete cascade,
  releve_le     timestamptz not null default now(),
  age_h         numeric,
  vues          bigint,
  likes         bigint,
  commentaires  bigint,
  partages      bigint,
  enregistrements bigint
);
create index if not exists iris_releves_publication on public.iris_releves (publication, releve_le desc);

create table if not exists public.iris_scores (
  publication  uuid primary key references public.iris_publications(id) on delete cascade,
  calcule_le   timestamptz not null default now(),
  s            numeric,                           -- score de surperformance (écart robuste à l'auteur)
  ecarts       jsonb,                             -- z par métrique
  base         jsonb,                             -- m, MAD, n, tranche d'âge, format : pour recalculer
  statut       text check (statut in ('exceptionnel', 'fort', 'normal', 'insuffisant'))
);

create table if not exists public.iris_tendances (
  id          bigint generated always as identity primary key,
  jour        date not null,
  plateforme  text not null,                      -- ou « toutes »
  terme       text not null,
  lift        numeric,
  nb_posts    int,
  s_moyen     numeric,
  source      text not null default 'calcul',
  unique (jour, plateforme, terme, source)
);

-- Étapes 2 et 3 (créées dès maintenant pour ne pas refaire de migration).
create table if not exists public.iris_analyses (
  publication       uuid primary key references public.iris_publications(id) on delete cascade,
  faits_observables jsonb,
  hypotheses        jsonb,
  questions         jsonb,
  modele            text,
  usd               numeric(10, 6) not null default 0,
  cree_le           timestamptz not null default now()
);

create table if not exists public.iris_rapports (
  jour        date primary key,
  rapport     jsonb not null,
  texte       text,
  usd         numeric(10, 6) not null default 0,
  lu_le       timestamptz,
  cree_le     timestamptz not null default now()
);

alter table public.iris_comptes enable row level security;
alter table public.iris_releves_comptes enable row level security;
alter table public.iris_publications enable row level security;
alter table public.iris_releves enable row level security;
alter table public.iris_scores enable row level security;
alter table public.iris_tendances enable row level security;
alter table public.iris_analyses enable row level security;
alter table public.iris_rapports enable row level security;
