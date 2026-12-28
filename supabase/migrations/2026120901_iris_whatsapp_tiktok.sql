-- 09/12/2026 — demandes d'Hippolyte : « je veux recevoir sur WhatsApp, chaque fois qu'Iris le fait, les résultats de
-- sa chasse … son analyse doit analyser mon compte jour après jour (tel post qui marche, tel post qui marche pas) »
-- et « brancher TikTok pour poster automatiquement ».

-- 1. Messages d'INFORMATION (sans bouton) que le co-CEO (fonction Edge qg, passage de chaque minute) envoie sur
--    WhatsApp. Une demande de validation reste dans qg_demandes ; ici, seulement « pour que tu saches ».
create table if not exists public.qg_messages (
  id uuid primary key default gen_random_uuid(),
  societe text not null default 'lpcs',
  equipe text not null default 'marketing',
  agent text not null,
  texte text not null,
  images jsonb not null default '[]'::jsonb,       -- [{ "url": "...", "legende": "..." }], envoyées avant le texte
  cle text unique,                                  -- anti-doublon (même clé = un seul message)
  cree_le timestamptz not null default now(),
  envoye_le timestamptz,
  erreur text
);
create index if not exists qg_messages_a_envoyer on public.qg_messages (cree_le) where envoye_le is null;
alter table public.qg_messages enable row level security;

-- 2. Le bilan du compte, jour après jour : chiffres calculés sans IA (chaque post comparé à notre normale au même
--    âge), puis l'analyse d'Iris (pourquoi tel post marche ou pas, leçon), relue par Iris les jours suivants.
create table if not exists public.iris_bilans (
  jour date primary key,
  chiffres jsonb not null default '{}'::jsonb,
  texte text,                                       -- le bilan chiffré envoyé le matin
  lecture jsonb,                                    -- { texte, posts: [{ post_id, verdict, pourquoi, lecon }] } écrit par Iris
  lecture_le timestamptz,
  maj_le timestamptz not null default now()
);
alter table public.iris_bilans enable row level security;

-- 3. TikTok (Content Posting API) : jeton d'accès 24 h + jeton de rafraîchissement 365 jours.
alter table public.jetons_reseaux add column if not exists rafraichir text;
alter table public.jetons_reseaux add column if not exists rafraichir_expire_le timestamptz;
alter table public.jetons_reseaux add column if not exists details jsonb;
