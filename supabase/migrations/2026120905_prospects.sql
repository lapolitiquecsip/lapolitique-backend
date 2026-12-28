-- Tableau des prospects de LPCS (09/12/2026, demande d'Hippolyte : « un tableau type Excel modifiable en temps réel par
-- l'IA, où on ajoute à la main ou par IA le nom, prénom, profession du prospect, si on a envoyé un message et sa réponse ;
-- une IA qui envoie mes messages sur LinkedIn le remplira automatiquement »).
-- Affiché et modifié dans l'app DAEDALUS (projet LPCS, onglet « Prospects ») par la fonction Edge « prospects » ;
-- rempli par les agents avec `npx tsx src/scripts/marketing/prospects.ts` (clé service).
create table if not exists public.prospects (
  id              uuid primary key default gen_random_uuid(),
  prenom          text,
  nom             text,
  profession      text,                       -- poste / fonction
  organisation    text,                       -- entreprise, institution, média…
  linkedin_url    text unique,
  email           text,
  message_envoye  boolean not null default false,
  envoye_le       timestamptz,
  canal           text default 'linkedin',    -- linkedin | email | autre
  message         text,                       -- le message envoyé
  reponse         text,                       -- sa réponse (texte)
  reponse_le      timestamptz,
  statut          text not null default 'a_contacter'
                  check (statut in ('a_contacter','envoye','relance','repondu','interesse','rdv','client','pas_interesse','injoignable')),
  relance_le      timestamptz,                -- prochaine relance prévue
  notes           text,
  source          text not null default 'manuel',   -- manuel | ia | notion
  maj_par         text,                       -- qui a modifié en dernier (« Hippolyte », « IA LinkedIn », « Edgar »…)
  notion_id       text unique,
  cree_le         timestamptz not null default now(),
  maj_le          timestamptz not null default now()
);
create index if not exists prospects_maj on public.prospects (maj_le desc);
alter table public.prospects enable row level security;   -- aucune lecture publique : fonction Edge + clé service seulement
