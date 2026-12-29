-- 29/12/2026 (Hippolyte) : plus aucun message WhatsApp de santé. Le garde ne fait plus que la purge du journal pg_cron ;
-- un relevé à l'arrêt se voit dans DAEDALUS › Santé.
create or replace function public.sante_garde()
returns void language plpgsql security definer set search_path = public, cron as $$
begin
  delete from cron.job_run_details where start_time < now() - interval '7 days';
end $$;
revoke all on function public.sante_garde() from public, anon, authenticated;
