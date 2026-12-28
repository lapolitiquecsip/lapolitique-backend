-- 15/12/2026 (audit conversion §14) : l'entonnoir de conversion, par source et par appareil.
-- Compté en VISITEURS distincts (identifiant de navigateur), sur la période. Les navigateurs marqués
-- « interne » (administrateur ou accès offert connecté au moins une fois, niveau = 'interne') sont exclus
-- de TOUTES leurs visites, même déconnectées.
create or replace function public.entonnoir_conversion(p_jours integer default 30)
returns jsonb
language plpgsql stable security definer
set search_path to 'public'
as $$
declare
  debut timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_jours, 30), 400)));
begin
  if not est_administrateur() then raise exception 'Réservé aux administrateurs du site'; end if;
  return (
    with internes as (
      select distinct visiteur from site_events where niveau = 'interne'
    ), ev as (
      select e.* from site_events e
      where e.at >= debut and e.visiteur not in (select visiteur from internes)
    ), premiere as (
      -- La source d'un visiteur : sa première page vue de la période.
      select distinct on (visiteur) visiteur, device,
        case
          when via like 'ig-%' or referrer ~ 'instagram' then 'Instagram'
          when via like 'tt-%' or referrer ~ 'tiktok' then 'TikTok'
          when via like 'li-%' or referrer ~ 'linkedin|lnkd' then 'LinkedIn'
          when ref_code is not null then 'Parrainage'
          when referrer ~ '(^|\.)(google|bing|ecosia|duckduckgo|qwant|yahoo)\.|search\.brave|googlequicksearchbox' and referrer !~ 'accounts\.google' then 'Moteurs de recherche'
          when coalesce(referrer, '') = '' then 'Direct'
          else 'Autres sites'
        end as source
      from ev where kind = 'vue' order by visiteur, at
    ), etapes as (
      select visiteur,
        true as arrive,
        bool_or(kind = 'action' and (name like 'brief_cta:%' or name like 'invitation_compte_clic%' or name like 'depute_cp:%' or name like 'suivre%' or name = 'brief_etape:cp')) as interesse,
        bool_or(kind = 'vue' and path like '/mon-brief%') as brief_ouvert,
        bool_or(kind = 'action' and name in ('brief_etape:sujets', 'brief_vers_inscription')) as brief_rempli,
        bool_or(kind = 'action' and (name like 'inscription%' or name = 'google_login' or name = 'brief_vers_inscription')) as inscription,
        bool_or(kind = 'action' and name = 'brief_active') as brief_active,
        bool_or((kind = 'vue' and path like '/premium%') or (kind = 'action' and name = 'clic_offres')) as offres,
        bool_or(kind = 'action' and (name like 'achat_choix_%' or name like 'essai_%' or name = 'accueil_essai_premium')) as choix_offre,
        bool_or(kind = 'action' and name = 'clic_paiement') as paiement_ouvert,
        bool_or(kind = 'action' and name = 'paiement_reussi') as paiement_reussi
      from ev group by visiteur
    ), t as (
      select coalesce(p.source, 'Direct') as source, coalesce(p.device, '?') as device, e.*
      from etapes e left join premiere p using (visiteur)
    ), agg as (
      select source, device,
        count(*) as arrive, count(*) filter (where interesse) as interesse, count(*) filter (where brief_ouvert) as brief_ouvert,
        count(*) filter (where brief_rempli) as brief_rempli, count(*) filter (where inscription) as inscription,
        count(*) filter (where brief_active) as brief_active, count(*) filter (where offres) as offres,
        count(*) filter (where choix_offre) as choix_offre, count(*) filter (where paiement_ouvert) as paiement_ouvert,
        count(*) filter (where paiement_reussi) as paiement_reussi
      from t group by grouping sets ((), (source), (device))
    )
    select jsonb_build_object(
      'debut', debut,
      'internes', (select count(*) from internes),
      'total', (select to_jsonb(a) - 'source' - 'device' from agg a where source is null and device is null),
      'sources', (select coalesce(jsonb_agg(to_jsonb(a) - 'device' order by a.arrive desc), '[]') from agg a where source is not null),
      'appareils', (select coalesce(jsonb_agg(to_jsonb(a) - 'source' order by a.arrive desc), '[]') from agg a where device is not null),
      -- Côté comptes (base, pas la mesure) : nouveaux comptes, brief consenti, bienvenue envoyée, hors comptes offerts.
      'comptes', (select jsonb_build_object(
          'crees', count(*),
          'brief', count(*) filter (where up.brief_consenti_le is not null),
          'bienvenue', count(*) filter (where pr.bienvenue_envoyee_le is not null),
          'payants', count(*) filter (where pr.subscription_tier in ('elite', 'pro') and not coalesce(pr.niveau_offert, false)))
        from auth.users u join profiles pr on pr.id = u.id left join user_preferences up on up.user_id = u.id
        where u.created_at >= debut and not coalesce(pr.niveau_offert, false) and not exists (select 1 from administrateurs ad where ad.user_id = u.id))
    )
  );
end $$;
grant execute on function public.entonnoir_conversion(integer) to authenticated;
