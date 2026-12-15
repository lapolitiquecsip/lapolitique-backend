import { createClient } from '@supabase/supabase-js';
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';

const api = 'https://data.europarl.europa.eu/api/v2/meps';
const format = 'format=application%2Fld%2Bjson';
const groups = {
  PPE: ['PPE', 'Groupe du Parti populaire européen'],
  Renew: ['RE', 'Groupe Renew Europe'],
  'S&D': ['SD', 'Groupe de l’Alliance progressiste des socialistes et démocrates'],
  'The Left': ['GUE', 'Le groupe de la gauche au Parlement européen - GUE/NGL'],
  'Verts/ALE': ['VERTS', 'Groupe des Verts/Alliance libre européenne'],
  PfE: ['PfE', 'Groupe Patriotes pour l’Europe'],
  ECR: ['ECR', 'Groupe des Conservateurs et Réformistes européens'],
  ESN: ['ESN', 'Groupe de l’Europe des nations souveraines'],
  NI: ['NI', 'Non-inscrits'],
} as const;

type Person = {
  identifier: string;
  givenName: string;
  familyName: string;
};
type CurrentMep = Person & {
  'api:country-of-representation': string;
  'api:political-group': string;
};
type Membership = {
  organization: string;
  memberDuring: { startDate: string; endDate?: string };
};
type MepDetail = Person & { citizenship: string; hasMembership: Membership[] };

async function fetchData<T>(path: string): Promise<T[]> {
  const res = await fetch(`${api}/${path}${path.includes('?') ? '&' : '?'}${format}`, {
    headers: {
      'User-Agent': 'LaPolitiqueCestSimple/1.0 (+https://lapolitiquecestsimple.fr)',
      Accept: 'application/ld+json',
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Parlement européen : HTTP ${res.status} (${path})`);
  const { data } = await res.json();
  if (!Array.isArray(data)) throw new Error(`Liste invalide du Parlement européen (${path})`);
  return data;
}

const slugify = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

async function currentMeps() {
  const french = await fetchData<CurrentMep>('show-current?country-of-representation=FR&limit=100');
  const ids = new Set(french.map(m => m.identifier));
  if (ids.size < 75 || ids.size !== french.length ||
      french.some(m => m['api:country-of-representation'] !== 'FR')) {
    throw new Error(`Liste française invalide : ${ids.size} identifiants distincts (minimum 75, sans doublons)`);
  }
  if (french.length >= 100) throw new Error('Liste française potentiellement tronquée (limite 100)');

  // Le mandat de Christophe Grudler manque dans show-current. Sa fiche individuelle
  // fournit une affiliation à la 10e législature et au groupe Renew (org/7035).
  if (!ids.has('197557')) {
    const [grudler] = await fetchData<MepDetail>('197557');
    if (grudler?.identifier !== '197557' || !Array.isArray(grudler.hasMembership)) {
      throw new Error('Fiche individuelle de Christophe Grudler invalide');
    }
    const today = new Date().toISOString().slice(0, 10);
    const active = (organization: string) => grudler.hasMembership.some(m =>
      m.organization === organization && m.memberDuring.startDate <= today &&
      (!m.memberDuring.endDate || m.memberDuring.endDate >= today));
    if (active('org/ep-10')) {
      if (grudler.citizenship !== 'http://publications.europa.eu/resource/authority/country/FRA' ||
          !active('org/7035')) {
        throw new Error('Pays ou groupe de Christophe Grudler à vérifier dans sa fiche officielle');
      }
      french.push({ ...grudler, 'api:country-of-representation': 'FR', 'api:political-group': 'Renew' });
    }
  }

  return french.map(m => {
    const group = m['api:political-group'];
    if (typeof m.identifier !== 'string' || !/^\d+$/.test(m.identifier) ||
        !m.givenName?.trim() || !m.familyName?.trim() || !Object.prototype.hasOwnProperty.call(groups, group)) {
      throw new Error(`Fiche ou groupe invalide (identifiant PE ${m.identifier})`);
    }
    const [ep_group_code, ep_group] = groups[group as keyof typeof groups];
    return {
      id: m.identifier,
      first_name: m.givenName.trim(),
      last_name: m.familyName.trim(),
      full_name: `${m.givenName.trim()} ${m.familyName.trim()}`,
      ep_group,
      ep_group_code,
    };
  });
}

async function main() {
  const french = await currentMeps();
  console.log(`> ${french.length} eurodéputés français en exercice.`);
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });
  }
  const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: existing, error: readError } = await supabase.from('meps').select('id, slug, photo_url');
  if (readError) throw readError;

  const byId = new Map(existing.map(m => [m.id, m]));
  const slugs = new Set(existing.map(m => m.slug).filter(Boolean));
  const now = new Date().toISOString();
  const rows = french.map(m => {
    const previous = byId.get(m.id);
    let slug = previous?.slug;
    if (!slug) {
      const base = slugify(m.full_name);
      slug = base;
      while (slugs.has(slug)) slug = `${slug}-${m.id}`;
      slugs.add(slug);
    }
    return {
      ...m,
      slug,
      photo_url: previous?.photo_url || `https://www.europarl.europa.eu/mepphoto/${m.id}.jpg`,
      country: 'France',
      sitting: true,
      updated_at: now,
    };
  });

  // national_party est absent du nouveau flux : l'upsert préserve la valeur existante.
  const { error: writeError } = await supabase.from('meps').upsert(rows, { onConflict: 'id' });
  if (writeError) throw writeError;

  const { error: retireError } = await supabase.from('meps')
    .update({ sitting: false, updated_at: now })
    .eq('country', 'France')
    .eq('sitting', true)
    .not('id', 'in', `(${rows.map(m => m.id).join(',')})`);
  if (retireError) throw retireError;

  console.log(`--- TERMINÉ. ${rows.length} eurodéputés en exercice à jour. ---`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
