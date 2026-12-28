-- 14/12/2026 : GitHub ne lançait le relevé de santé (qg-etats, prévu toutes les 30 min) que 2 fois par jour.
-- Il tourne désormais sur le SERVEUR (timer lpcs-etats) et note son propre passage sous « releve:sante ».
-- Le garde du garde surveille cette ligne (et l'ancienne, pour la transition).
insert into public.qg_agents (id, prenom, societe, equipe, role, outil, rythme, actif, source, plateforme, planning, silence_max_h)
values ('releve:sante', 'Relevé de santé', 'lpcs', 'direction',
        'Relève l''état de toutes les tâches (GitHub, pg_cron, serveur) et prévient sur WhatsApp à chaque nouveau problème',
        'serveur', 'toutes les 30 min', true, 'vps:lpcs-etats', 'serveur', 'toutes les 30 min', 1.5)
on conflict (id) do nothing;

create or replace function public.sante_garde()
returns void language plpgsql security definer set search_path = public, cron as $$
declare dernier timestamptz;
begin
  select max(dernier_passage) into dernier from public.qg_agents where id in ('releve:sante', 'tache:back:qg-etats.yml');
  if dernier is null or dernier < now() - interval '2 hours' then
    insert into public.qg_messages(agent, equipe, societe, texte, images, cle)
    values ('sante', 'direction', 'lpcs',
      '🩺 Santé · Le relevé de santé ne tourne plus depuis '
        || coalesce(to_char(dernier at time zone 'Europe/Paris', 'DD/MM HH24:MI'), 'jamais')
        || '. Les pannes ne sont plus détectées : vérifier le serveur (timer lpcs-etats).',
      '[]'::jsonb, 'sante-garde-' || to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD'))
    on conflict do nothing;
  end if;
  delete from cron.job_run_details where start_time < now() - interval '7 days';
end $$;
revoke all on function public.sante_garde() from public, anon, authenticated;
