-- Santé du système (15/12/2026) : voir d'un coup d'œil tout ce qui tourne, où que ce soit
-- (GitHub, pg_cron, serveur, fonctions), et être prévenu quand une tâche tombe ou se tait.
--
-- Le registre reste qg_agents. On y ajoute :
--   plateforme      github | pgcron | serveur | cycle | fonction | coffre | pc
--   planning        le rythme attendu en clair (« toutes les 20 min », « chaque jour à 5 h 30 »)
--   silence_max_h   au-delà, sans passage, la tâche est « muette » (null = pas de rythme attendu)
--   en_pause        mise en pause voulue : ni panne ni silence
--   probleme_depuis début de la panne ou du silence en cours (null = tout va bien)
--   planning_maj    dernière lecture du planning (relu une fois par jour)

alter table public.qg_agents add column if not exists plateforme text;
alter table public.qg_agents add column if not exists planning text;
alter table public.qg_agents add column if not exists silence_max_h numeric;
alter table public.qg_agents add column if not exists en_pause boolean not null default false;
alter table public.qg_agents add column if not exists probleme_depuis timestamptz;
alter table public.qg_agents add column if not exists planning_maj timestamptz;

update public.qg_agents set plateforme = case
  when source like 'github:%' then 'github'
  when source like 'cycle:%' then 'cycle'
  when source like 'fonction:%' then 'fonction'
  when source like 'coffre:%' then 'coffre'
  when source like 'vps:%' then 'serveur'
  else plateforme end
where plateforme is null;

-- Les tâches pg_cron, lues par le relevé de santé (service_role seulement).
create or replace function public.sante_pg_cron()
returns table(jobname text, schedule text, active boolean, dernier timestamptz, statut text, message text, echecs_24h int)
language sql security definer set search_path = public, cron as $$
  select j.jobname, j.schedule, j.active, d.start_time, d.status, left(d.return_message, 200),
    (select count(*) from cron.job_run_details x
      where x.jobid = j.jobid and x.status = 'failed' and x.start_time > now() - interval '1 day')::int
  from cron.job j
  left join lateral (
    select * from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1
  ) d on true
$$;
revoke all on function public.sante_pg_cron() from public, anon, authenticated;
grant execute on function public.sante_pg_cron() to service_role;

-- Le garde du garde : si le relevé de santé lui-même (qg-etats, GitHub) se tait plus de 2 h,
-- plus personne ne voit les pannes. pg_cron le vérifie chaque heure et prévient sur WhatsApp
-- (un message par jour au plus). Il purge aussi l'historique pg_cron de plus de 7 jours
-- (qg-co-ceo seul y ajoute 1 440 lignes par jour).
create or replace function public.sante_garde()
returns void language plpgsql security definer set search_path = public, cron as $$
declare dernier timestamptz;
begin
  select max(dernier_passage) into dernier from public.qg_agents where id = 'tache:back:qg-etats.yml';
  if dernier is null or dernier < now() - interval '2 hours' then
    insert into public.qg_messages(agent, equipe, societe, texte, images, cle)
    values ('sante', 'direction', 'lpcs',
      '🩺 Santé · Le relevé de santé (GitHub, qg-etats) ne tourne plus depuis '
        || coalesce(to_char(dernier at time zone 'Europe/Paris', 'DD/MM HH24:MI'), 'jamais')
        || '. Les pannes ne sont plus détectées : vérifier GitHub Actions (dépôt backend).',
      '[]'::jsonb, 'sante-garde-' || to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD'))
    on conflict do nothing;
  end if;
  delete from cron.job_run_details where start_time < now() - interval '7 days';
end $$;
revoke all on function public.sante_garde() from public, anon, authenticated;

select cron.unschedule('sante-garde') where exists (select 1 from cron.job where jobname = 'sante-garde');
select cron.schedule('sante-garde', '23 * * * *', $$ select public.sante_garde() $$);
