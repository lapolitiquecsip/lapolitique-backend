-- 15/12/2026 : e-mail de bienvenue des comptes gratuits, envoyé une seule fois.
-- La fonction Edge `bienvenue` pose la date dans la même requête qui vérifie qu'elle est vide :
-- deux appels simultanés n'envoient pas deux e-mails.
alter table public.profiles add column if not exists bienvenue_envoyee_le timestamptz;
