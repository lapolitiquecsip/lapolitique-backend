-- Agenda des publications Instagram + TikTok (09/12/2026, demande d'Hippolyte : « un vrai agenda de post », prêts à
-- l'heure sur WhatsApp, postés à la main). Le calendrier type est dans instagram_strategie (version 4) ; cette table
-- suit chaque créneau réel : prévu → rappel → en production → prêt (sur WhatsApp) → remis (à poster) / manqué.
create table if not exists public.agenda_posts (
  creneau      timestamptz primary key,          -- l'heure du post (UTC)
  format       text not null,                    -- reel | carrousel
  contenu      text not null,                    -- ce que le calendrier prévoit à ce créneau
  pilier       text,
  plateformes  text[] not null default '{instagram,tiktok}',
  statut       text not null default 'prevu' check (statut in ('prevu','rappel','en_production','pret','remis','manque','annule')),
  sujet        text,                             -- le sujet retenu (titre)
  tache        uuid,                             -- qg_taches (Edgar ou Rose)
  demande      uuid,                             -- qg_demandes publier_instagram
  note         text,
  cree_le      timestamptz not null default now(),
  maj_le       timestamptz not null default now()
);
alter table public.agenda_posts enable row level security;
-- Pas de lecture publique : la page Marketing de l'app DAEDALUS lit l'agenda par la fonction Edge « agenda ».

-- Calendrier v4 : 5 reels + 4 carrousels par semaine, Instagram ET TikTok (carrousels en mode photo sur TikTok).
update public.instagram_strategie set statut = 'remplacee' where statut = 'active';
insert into public.instagram_strategie (version, statut, active_depuis, calendrier, regles, raisons)
values (4, 'active', now(),
'{
  "lundi":    [{"heure":"12:30","format":"carrousel","contenu":"La semaine au Parlement : ce qui se vote","pilier":"agenda","plateformes":["instagram","tiktok"]},
               {"heure":"18:30","format":"reel","contenu":"Reprise d''un sujet qui a surperformé (sélection d''Iris)","pilier":"tendance","plateformes":["instagram","tiktok"]}],
  "mardi":    [{"heure":"18:00","format":"reel","contenu":"Une loi ou une décision expliquée : ce que ça change pour toi","pilier":"portefeuille","plateformes":["instagram","tiktok"]}],
  "mercredi": [{"heure":"12:30","format":"carrousel","contenu":"Un chiffre officiel expliqué (budget, dette, impôts)","pilier":"chiffre","plateformes":["instagram","tiktok"]},
               {"heure":"18:00","format":"reel","contenu":"Reprise d''un sujet qui a surperformé (sélection d''Iris)","pilier":"tendance","plateformes":["instagram","tiktok"]}],
  "jeudi":    [{"heure":"18:30","format":"reel","contenu":"Le vote de la semaine : qui a voté quoi","pilier":"vote","plateformes":["instagram","tiktok"]}],
  "vendredi": [{"heure":"12:30","format":"carrousel","contenu":"Actu décryptée : la décision de la semaine","pilier":"actu","plateformes":["instagram","tiktok"]}],
  "samedi":   [{"heure":"11:00","format":"carrousel","contenu":"Programme d''un candidat 2027 (série)","pilier":"route_2027","plateformes":["instagram","tiktok"]}],
  "dimanche": [{"heure":"19:30","format":"reel","contenu":"Présidentielle 2027 : un candidat, une mesure, en 60 s","pilier":"route_2027","plateformes":["instagram","tiktok"]}]
}'::jsonb,
'{
  "publication": "Hippolyte poste lui-même : 15 min avant chaque créneau, la vidéo ou les images + la légende arrivent sur WhatsApp ; le reel part aussi en brouillon TikTok.",
  "reels": "Sujet choisi par Hippolyte dans la sélection d''Iris (✅ = n° 1) ; sans choix 3 h avant, Edgar prend le n° 1 (ou le thème du créneau). Kit v4, voix en une prise, accroche reprise d''un hook qui a surperformé.",
  "carrousels": "Rose, plugin carrousel v2 (jamais l''ancien atelier) ; sur TikTok en mode photo avec la même légende.",
  "exploration": "1 créneau sur 5 peut tester une autre heure ou un autre format, proposé par Iris (hypothèse suivie)."
}'::jsonb,
'{
  "heures": "Midi (12:30, 11:00 le samedi) = pause déjeuner, pic Instagram ; notre meilleur post (Villepin, 7 715 comptes touchés, 140 abonnés) est sorti un samedi à 11 h. 18:00-19:30 = sortie des cours et du travail, pic TikTok : les vidéos de la niche qui surperforment sortent surtout entre 16 h et 20 h. Nos posts de 5-6 h du matin : 125 à 408 comptes touchés, on arrête.",
  "jours": "Dimanche = jour n° 1 des vidéos de la niche qui surperforment (14 sur 39), puis lundi et samedi ; notre Lisnard du dimanche 19 h 33 = 248 partages. Le vendredi soir et le samedi soir sont faibles : pas de reel.",
  "mélange": "5 reels (la vidéo fait la portée, surtout sur TikTok) + 4 carrousels (les enregistrements et les partages : le programme d''un candidat est notre format le plus fort). Piliers en rotation : agenda, loi, chiffre, vote, actu, tendance (×2), présidentielle 2027 (×2).",
  "sources": "instagram_posts (20 posts, 28/10-09/12), iris_pepites (39 vidéos à ×3 et plus de la niche) ; à revoir chaque lundi avec le bilan d''Iris."
}'::jsonb);
