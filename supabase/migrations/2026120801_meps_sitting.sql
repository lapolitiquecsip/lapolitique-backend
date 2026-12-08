-- Les fiches et les votes restent consultables après la fin du mandat.
ALTER TABLE public.meps
  ADD COLUMN IF NOT EXISTS sitting BOOLEAN NOT NULL DEFAULT TRUE;
