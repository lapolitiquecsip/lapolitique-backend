-- Iris 3.1 (08/12/2026, cahier des charges « Agent 01 » envoyé par Hippolyte) :
-- 1. Score d'anomalie : vues ÷ MÉDIANE des 20 derniers posts de l'auteur (et non plus seulement vues ÷ abonnés),
--    ratio « débat » (partages + commentaires) ÷ vues, vélocité (vues par heure).
-- 2. Les 4 piliers éditoriaux (portefeuille, preuve_vote, local, route_2027) sur les pépites et nos posts.
-- 3. iris_hypotheses : la mémoire évolutive (« learned_rules ») — chaque hypothèse est testée sur nos posts,
--    son effet est MESURÉ par le script (jamais estimé par l'IA) et son statut validée / invalidée en découle.
-- Clé de service seulement (RLS sans politique), comme les autres tables d'Iris.

alter table public.iris_pepites
  add column if not exists outlier        numeric,   -- vues ÷ médiane des 20 derniers posts de l'auteur
  add column if not exists mediane_auteur numeric,
  add column if not exists debat          numeric,   -- (partages + commentaires) ÷ vues
  add column if not exists velocite       numeric,   -- vues par heure depuis la publication
  add column if not exists pilier         text;

alter table public.iris_nos_posts
  add column if not exists pilier     text,
  add column if not exists cta        text,                         -- appel à l'action utilisé (lien en bio, /tt, mot-clé…)
  add column if not exists hypotheses text[] not null default '{}'; -- hypothèses testées par ce post (slugs de iris_hypotheses)

create table if not exists public.iris_hypotheses (
  slug      text primary key,
  enonce    text not null,          -- « Une accroche avec un montant en euros fait plus partager »
  pilier    text,
  variable  text,                   -- ce qu'on change dans le post
  mesure    text not null default 'vues_48h'
            check (mesure in ('vues_48h', 'partages', 'commentaires', 'enregistrements', 'debat', 'visites')),
  origine   text,                   -- pépite, autopsie, direct, Hippolyte
  statut    text not null default 'a_tester'
            check (statut in ('a_tester', 'en_test', 'validee', 'invalidee', 'abandonnee')),
  essais    jsonb not null default '[]'::jsonb,   -- nos posts qui l'ont testée et leur rapport à notre médiane
  effet     numeric,                -- médiane des rapports (1 = aucun effet, 1,3 = +30 %)
  notes     text,
  cree_le   timestamptz not null default now(),
  maj_le    timestamptz not null default now()
);
alter table public.iris_hypotheses enable row level security;
