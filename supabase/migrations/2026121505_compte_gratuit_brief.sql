-- Conversion (15/12/2026, audit + décision d'Hippolyte « Brief + 1 élu + présidentielle ») :
-- un compte GRATUIT reçoit le récap du samedi (« Mon brief politique », version allégée) et peut suivre UN élu,
-- dont les votes paraissent dans ce brief (pas d'alerte immédiate : c'est l'avantage Premium).

-- Consentement explicite au brief (compte gratuit) : date de l'accord, case cochée par le membre. Jamais présumé.
alter table public.user_preferences add column if not exists brief_consenti_le timestamptz;

-- Un seul élu suivi (député, sénateur ou eurodéputé) pour un compte gratuit. Premium, Pro et accès offerts : sans limite.
create or replace function public.limite_suivi_gratuit() returns trigger
language plpgsql security definer set search_path = public as $$
declare niveau text; offert boolean; deja int;
begin
  if new.deputy_id is null and new.senator_id is null and new.mep_id is null then return new; end if;
  select subscription_tier, coalesce(niveau_offert, false) into niveau, offert from profiles where id = new.user_id;
  if coalesce(niveau, 'free') in ('elite', 'pro') or offert then return new; end if;
  select count(*) into deja from user_follows
   where user_id = new.user_id and (deputy_id is not null or senator_id is not null or mep_id is not null);
  if deja >= 1 then
    raise exception 'suivi_gratuit_limite' using hint = 'Un compte gratuit suit un élu ; Premium en suit autant qu''il veut.';
  end if;
  return new;
end $$;
drop trigger if exists limite_suivi_gratuit on public.user_follows;
create trigger limite_suivi_gratuit before insert on public.user_follows
  for each row execute function public.limite_suivi_gratuit();
