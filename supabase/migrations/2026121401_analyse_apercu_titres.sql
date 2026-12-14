-- 14/12/2026 — parcours de conversion : l'aperçu public d'une analyse détaillée donne aussi les
-- TITRES des mesures (6 au plus), sans leur contenu. Le visiteur voit le vrai sommaire de l'analyse
-- en clair, le détail (avant / après, chiffres, calendrier) reste réservé aux abonnés.
create or replace function public.public_analyse_apercu(p_dossier_id uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'mesures', coalesce(jsonb_array_length(a.analyse_loi->'mesures'), 0),
    'chiffres', coalesce(jsonb_array_length(a.analyse_loi->'chiffres_cles'), 0),
    'cadre', a.cadre is not null,
    'generated_at', a.generated_at,
    'titres', coalesce((select jsonb_agg(left(m->>'titre', 140) order by o)
                        from jsonb_array_elements(a.analyse_loi->'mesures') with ordinality as t(m, o)
                        where o <= 6 and coalesce(m->>'titre', '') <> ''), '[]'::jsonb)
  )
  from public.dossier_analyses_approfondies a
  where a.dossier_id = p_dossier_id;
$function$;
