-- Iris à l'heure (03/12/2026, accord d'Hippolyte). Les crons GitHub de instagram-apprentissage.yml
-- ont sauté 4 passages d'affilée (02/12 18 h 17 → 03/12 12 h 17) : pas de rapport du matin, pas de
-- solde Treg. Même recette que ig_declencher (2026112701) : pg_cron lance le workflow par l'API GitHub.
--
-- gh_declencher est générique : n'importe quel workflow du dépôt lapolitique-backend qui a un
-- « workflow_dispatch ». Jeton : « github_actions_token » du coffre (Actions en écriture, ce dépôt seul).

create or replace function public.gh_declencher(fichier text, entrees jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if fichier !~ '^[a-z0-9-]+\.yml$' then
    raise exception 'workflow invalide : %', fichier;
  end if;
  perform net.http_post(
    url := 'https://api.github.com/repos/lapolitiquecsip/lapolitique-backend/actions/workflows/' || fichier || '/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_actions_token'),
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'lpcs-pg-cron',
      'Content-Type', 'application/json'),
    body := jsonb_build_object('ref', 'main', 'inputs', entrees)
  );
end $$;
-- Lit un secret du coffre : jamais appelable depuis le site.
revoke all on function public.gh_declencher(text, jsonb) from public, anon, authenticated;

-- Aux heures de l'ancien cron GitHub (UTC) : 6 h 17, 12 h 17, 18 h 17, 0 h 17 à Paris l'hiver.
-- Le cron GitHub est retiré du workflow (sinon deux passages à la suite).
select cron.schedule('ig-apprendre', '17 5,11,17,23 * * *',
  $$ select public.gh_declencher('instagram-apprentissage.yml', '{"mode":"normal"}'::jsonb) $$);
