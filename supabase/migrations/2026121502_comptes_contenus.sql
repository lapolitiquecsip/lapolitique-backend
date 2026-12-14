-- Usine à comptes, étape 2 (15/12/2026) : le COMPTE devient l'unité.
--   comptes  : une fiche par compte de réseaux sociaux (niche, ligne, DA, voix, créneaux, réseaux, mode de publication…).
--              Créer un compte = remplir une fiche (DAEDALUS, étape 6). Aucun jeton ici : les secrets restent dans les .env.
--   contenus : UN fil de vie par contenu, pour tous les comptes :
--              idee → script → rendu → controle → pret → envoye → publie → mesure → analyse  (ou echec / abandonne).
-- Reprise de l'existant : Chinois (journal des épisodes), LPCS (posts publiés iris_nos_posts + créneaux agenda_posts).
-- Tant que les anciens agents LPCS écrivent dans agenda_posts / iris_nos_posts, des déclencheurs recopient dans contenus.

create table if not exists public.comptes (
  slug text primary key check (slug ~ '^[a-z0-9-]+$'),
  nom text not null,
  emoji text,
  couleur text,
  statut text not null default 'actif' check (statut in ('actif', 'pause', 'projet', 'arrete')),
  niche text,
  public_cible text,
  ligne_editoriale text,
  formats jsonb not null default '{}'::jsonb,              -- plan de la semaine : {"lundi": "caractère", …}
  direction_artistique jsonb not null default '{}'::jsonb, -- {"nom", "gabarits", "charte"}
  voix jsonb not null default '{}'::jsonb,                 -- {"fournisseur", "id", "secours"}
  creneaux jsonb not null default '[]'::jsonb,             -- [{"jours": "tous", "heure": "18:00", "plateformes": ["tiktok"]}]
  reseaux jsonb not null default '[]'::jsonb,              -- [{"plateforme", "pseudo", "url"}]
  publication text not null default 'validation' check (publication in ('manuel', 'validation', 'auto')),
  budget_usd_mois numeric,                                 -- IA payante à l'usage ; null = abonnements seulement
  fabrication jsonb not null default '{}'::jsonb,          -- {"ou", "minuteur", "redacteur", "consigne", "monteur"}
  verificateurs text[] not null default '{}',
  notes text,
  ordre int not null default 100,
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now()
);

create table if not exists public.contenus (
  id uuid primary key default gen_random_uuid(),
  compte text not null references public.comptes(slug) on update cascade,
  source text unique,                          -- clé de reprise / d'upsert : 'chinois:jour-03', 'agenda:<créneau>', 'iris:<id>'
  numero int,                                  -- n° d'épisode quand le compte en a (Chinois : Jour NN)
  jour date,                                   -- jour prévu de publication (Paris)
  creneau timestamptz,
  format text,
  titre text,
  sujet jsonb,                                 -- ce que le contenu enseigne / traite (Chinois : les mots)
  etape text not null default 'idee' check (etape in
    ('idee', 'script', 'rendu', 'controle', 'pret', 'envoye', 'publie', 'mesure', 'analyse', 'echec', 'abandonne')),
  historique jsonb not null default '[]'::jsonb, -- [{"etape", "le"}] tenu par déclencheur
  plateformes text[] not null default '{}',
  fichiers jsonb not null default '{}'::jsonb,  -- {"video", "whatsapp", "episode", …} (URL publiques ou chemins serveur)
  legende text,
  duree_s numeric,
  controle jsonb,                               -- {"ok", "erreurs", "remarques"}
  publications jsonb not null default '{}'::jsonb, -- {"tiktok": {"url", "post_id", "le"}, …}
  publie_le timestamptz,
  mesures jsonb not null default '{}'::jsonb,   -- {"2h": {…}, "24h": {…}, "7j": {…}, "dernier": {…}}
  analyse_id uuid references public.analyste_notes(id) on delete set null,
  echec text,
  note text,
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now()
);
create unique index if not exists contenus_compte_numero on public.contenus (compte, numero) where numero is not null;
create index if not exists contenus_compte_jour on public.contenus (compte, jour desc);
create index if not exists contenus_etape on public.contenus (etape);

alter table public.comptes enable row level security;
alter table public.contenus enable row level security;
-- Aucune politique : lecture et écriture par service_role seulement (agents, fonctions Edge de DAEDALUS).

-- Historique des étapes + maj_le.
create or replace function public.contenus_suivi() returns trigger language plpgsql as $$
begin
  new.maj_le := now();
  if tg_op = 'INSERT' then
    if new.historique = '[]'::jsonb then
      new.historique := jsonb_build_array(jsonb_build_object('etape', new.etape, 'le', now()));
    end if;
  elsif new.etape is distinct from old.etape then
    new.historique := coalesce(old.historique, '[]'::jsonb) || jsonb_build_object('etape', new.etape, 'le', now());
  end if;
  if new.etape = 'publie' and new.publie_le is null then new.publie_le := now(); end if;
  return new;
end $$;
drop trigger if exists contenus_suivi on public.contenus;
create trigger contenus_suivi before insert or update on public.contenus for each row execute function public.contenus_suivi();

create or replace function public.comptes_maj() returns trigger language plpgsql as $$
begin new.maj_le := now(); return new; end $$;
drop trigger if exists comptes_maj on public.comptes;
create trigger comptes_maj before update on public.comptes for each row execute function public.comptes_maj();

-- ── Les deux comptes d'aujourd'hui ──────────────────────────────────────────────────────────────
insert into public.comptes (slug, nom, emoji, couleur, statut, niche, public_cible, ligne_editoriale, formats,
  direction_artistique, voix, creneaux, reseaux, publication, fabrication, verificateurs, notes, ordre) values
('lpcs', 'La politique c''est simple', '🏛️', '#1d4ed8', 'pause',
 'Politique française expliquée simplement',
 'Citoyens 18-35 ans qui veulent comprendre la politique sans jargon',
 'Faits vérifiés aux sources officielles, ton neutre, rien d''inventé ; renvoie vers le site lapolitiquecestsimple.fr.',
 '{"reel": "programme d''un candidat, loi expliquée", "carrousel": "plugin Affiche (10 gabarits)"}',
 '{"nom": "V5 (13/12/2026)", "gabarits": "Desktop/motion-lpcs (ReelV5) + plugin carrousel Affiche"}',
 '{"fournisseur": "elevenlabs", "id": "nr2EGJNe96rzn9FRlTId"}',
 '[{"jours": "agenda", "heure": "agenda_posts", "plateformes": ["instagram", "tiktok"]}]',
 '[{"plateforme": "instagram", "pseudo": "lapolitiquecestsimple", "url": "https://www.instagram.com/lapolitiquecestsimple/"},
   {"plateforme": "tiktok", "pseudo": "lapolitiquecestsimple", "url": "https://www.tiktok.com/@lapolitiquecestsimple"}]',
 'validation',
 '{"ou": "VPS + GitHub Actions", "note": "reels et carrousels EN PAUSE depuis le 14/12/2026"}',
 '{"sources-officielles"}',
 'Reels/carrousels en pause depuis le 14/12/2026 (voir pause-videos-carrousels-treg). Instagram publié par API après ✅ WhatsApp ; TikTok à la main.',
 10),
('chinois', 'Chinois chaque jour', '🐼', '#f5b800', 'actif',
 'Apprendre le chinois mandarin en 1 vidéo par jour',
 'Francophones débutants curieux du chinois',
 '« Le chinois, c''est facile » : un caractère ou une phrase utile par jour, logique des caractères, tons, rythme posé. Rien d''inventé : pinyin et décompositions vérifiés.',
 '{"lundi": "caractère", "mardi": "Dis-le en chinois", "mercredi": "caractère", "jeudi": "business", "vendredi": "piège du ton", "samedi": "Dis-le en chinois", "dimanche": "révision (quiz ×3)"}',
 '{"nom": "Encre & soleil", "gabarits": "lpcs-serveur/chinois-studio/src/chinois/gabarits/Episode.tsx", "charte": "chinois-studio/scripts/chinois/GABARITS.md"}',
 '{"fournisseur": "elevenlabs", "id": "MBIQRZjHPU6xEjGuB3b8", "secours": "edge"}',
 '[{"jours": "tous", "heure": "18:00", "plateformes": ["tiktok"]}]',
 '[{"plateforme": "tiktok", "pseudo": "chinois_chaque_jour", "url": "https://www.tiktok.com/@chinois_chaque_jour"}]',
 'manuel',
 '{"ou": "VPS", "minuteur": "chinois-fabrication 05:30, chinois-livraison 09:00", "redacteur": "claude-sonnet-5-5 (compte Claude 2)", "consigne": "chinois-studio/REDACTEUR-PROMPT.md", "monteur": "chinois-studio/monter.sh (sans IA)", "secours": "claude-opus-5-5 + CHINOIS-PROMPT.md"}',
 '{"cc-cedict", "make-me-a-hanzi"}',
 'Vidéo + légende sur WhatsApp à 9 h ; Hippolyte poste à la main à 18 h.',
 20)
on conflict (slug) do nothing;

-- ── Reprise : Chinois (journal des épisodes du serveur) ─────────────────────────────────────────
insert into public.contenus (compte, source, numero, jour, format, titre, sujet, etape, plateformes, duree_s, note) values
('chinois', 'chinois:jour-01', 1, '2026-12-14', 'caractère', '日 + 月 = 明',
 '[{"hanzi":"日","pinyin":"rì","sens":"soleil"},{"hanzi":"月","pinyin":"yuè","sens":"lune"},{"hanzi":"明","pinyin":"míng","sens":"lumineux"},{"hanzi":"天","pinyin":"tiān","sens":"jour"},{"hanzi":"明天","pinyin":"míngtiān","sens":"demain"}]',
 'envoye', '{tiktok}', 25, 'Repris du journal. Hippolyte : DA « super », hook trop peu travaillé, trop rapide.'),
('chinois', 'chinois:jour-02', 2, '2026-12-14', 'caractère', '女 + 子 = 好',
 '[{"hanzi":"女","pinyin":"nǚ","sens":"femme"},{"hanzi":"子","pinyin":"zǐ","sens":"enfant"},{"hanzi":"好","pinyin":"hǎo","sens":"bien, bon"},{"hanzi":"你","pinyin":"nǐ","sens":"toi"},{"hanzi":"你好","pinyin":"nǐhǎo","sens":"bonjour"}]',
 'envoye', '{tiktok}', 55, 'Repris du journal. Voix ElevenLabs ; 55 s (au-dessus de la consigne de 45 s).')
on conflict (source) do nothing;

-- ── Reprise et suivi : LPCS, posts publiés (iris_nos_posts) ─────────────────────────────────────
create or replace function public.contenus_depuis_iris() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into contenus (compte, source, jour, format, legende, etape, plateformes, duree_s, publications, publie_le, mesures)
  values (coalesce(new.projet, 'lpcs'), 'iris:' || new.id, (new.publie_le at time zone 'Europe/Paris')::date, new.format, new.legende,
          'mesure', array[new.plateforme], new.duree_s,
          jsonb_build_object(new.plateforme, jsonb_build_object('url', new.url, 'post_id', new.post_id, 'le', new.publie_le)),
          new.publie_le, jsonb_build_object('dernier', new.dernier))
  on conflict (source) do update set legende = excluded.legende, duree_s = excluded.duree_s, publications = excluded.publications,
    publie_le = excluded.publie_le, mesures = contenus.mesures || excluded.mesures;
  return new;
end $$;
drop trigger if exists contenus_depuis_iris on public.iris_nos_posts;
create trigger contenus_depuis_iris after insert or update on public.iris_nos_posts
  for each row when (coalesce(new.projet, 'lpcs') in ('lpcs', 'chinois')) execute function public.contenus_depuis_iris();
update public.iris_nos_posts set maj_le = maj_le where coalesce(projet, 'lpcs') in ('lpcs', 'chinois');  -- reprise

-- ── Reprise et suivi : LPCS, créneaux à venir (agenda_posts) ────────────────────────────────────
-- Un créneau publié disparaît de contenus : le post publié y arrive par iris_nos_posts (pas de doublon).
create or replace function public.contenus_depuis_agenda() returns trigger language plpgsql security definer set search_path = public as $$
declare e text;
begin
  if tg_op = 'DELETE' then delete from contenus where source = 'agenda:' || old.creneau; return old; end if;
  if new.statut = 'publie' then delete from contenus where source = 'agenda:' || new.creneau; return new; end if;
  e := case new.statut when 'prevu' then 'idee' when 'rappel' then 'idee' when 'en_production' then 'script'
         when 'pret' then 'pret' when 'remis' then 'envoye' else 'abandonne' end;
  insert into contenus (compte, source, jour, creneau, format, titre, etape, plateformes, note)
  values ('lpcs', 'agenda:' || new.creneau, (new.creneau at time zone 'Europe/Paris')::date, new.creneau, new.format,
          coalesce(new.sujet, new.contenu), e, coalesce(new.plateformes, '{}'), new.note)
  on conflict (source) do update set etape = excluded.etape, titre = excluded.titre, format = excluded.format,
    plateformes = excluded.plateformes, note = excluded.note;
  return new;
end $$;
drop trigger if exists contenus_depuis_agenda on public.agenda_posts;
create trigger contenus_depuis_agenda after insert or update or delete on public.agenda_posts
  for each row execute function public.contenus_depuis_agenda();
update public.agenda_posts set maj_le = maj_le;  -- reprise
