import { supabase } from '../../config/supabase.js';

/** Agenda du Parlement (29/12/2026) : règles communes à l'Assemblée et au Sénat.
 *  - n'écrit que ce qui change : le résumé court est effacé quand l'ordre du jour change ;
 *  - un point NOUVEAU OU MODIFIÉ à venir reprend une date de collecte, donc les veilles Pro le relisent
 *    (elles ne préviennent jamais deux fois pour la même réunion) ; le passé corrigé ne prévient personne ;
 *  - ce qui a été supprimé à la source disparaît ; ce qui est annulé reste, écrit « Annulée ». */
export type Rdv = {
  id: string; date: string; title: string; description: string; institution: string; category: string; source_url: string;
  etat?: string | null; lieu?: string | null; ouverte_presse?: boolean | null; filmee?: boolean | null;
};

const liste = (x: any): any[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
const net = (t: any) => (typeof t === 'string' ? t : '').replace(/<[^>]+>/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\u2212/g, '-').replace(/;\s*-\s/g, '; ').replace(/:\s*-\s/g, ': ').replace(/[\s\u00a0]+/g, ' ').trim().replace(/^[-–—•*]\s*/, '').replace(/\s*[;,]$/, '').trim();

/** Une réunion de la source de l'Assemblée → notre rendez-vous. null = supprimée, ou sans date. */
export function lireReunionAN(r: any): Omit<Rdv, 'id'> | null {
  const debut: string = r?.timeStampDebut || r?.timestampDebut || '';
  const etat: string = r?.cycleDeVie?.etat || '';
  if (!/^\d{4}-\d{2}-\d{2}/.test(debut) || etat === 'Supprimé') return null;
  const heure = debut.match(/T(\d{2}:\d{2})/)?.[1];
  const seance = r['@xsi:type'] === 'seance_type';
  // Séance publique : l'ordre du jour est dans pointsODJ ; commission : dans convocationODJ, à défaut resumeODJ.
  const points = seance
    ? liste(r.ODJ?.pointsODJ?.pointODJ).filter(p => !/^(Annulé|Supprimé)$/.test(p?.cycleDeVie?.etat || '')).map(p => net(p?.objet))
    : (liste(r.ODJ?.convocationODJ?.item).length ? liste(r.ODJ?.convocationODJ?.item) : liste(r.ODJ?.resumeODJ?.item)).map(net);
  const odj = [...new Set(points.filter(Boolean))];
  let sujet = odj[0] || '';
  if (/:$/.test(sujet) && odj.length > 1) sujet = `${sujet} ${odj.slice(1).join(' ; ')}`;
  else if (odj.length > 1) sujet += ` (et ${odj.length - 1} autre${odj.length > 2 ? 's' : ''} point${odj.length > 2 ? 's' : ''})`;
  if (seance) sujet = sujet ? `Séance publique : ${sujet}` : 'Séance publique (ordre du jour à venir)';
  if (!sujet) sujet = net(r.libelle) || 'Réunion';
  const vrai = (v: any) => (v === 'true' || v === true ? true : v === 'false' || v === false ? false : null);
  return {
    date: debut.slice(0, 10),
    title: `${heure ? `[${heure}] ` : ''}${etat === 'Annulé' ? 'Annulée : ' : ''}${sujet}${etat === 'Eventuel' ? ' (à confirmer)' : ''}`,
    description: odj.join('\n') || sujet,
    institution: 'AN',
    category: r.organeReuniRef || 'Réunion',
    source_url: `https://www.assemblee-nationale.fr/dyn/17/agenda/${r.uid}`,
    etat: etat || null, lieu: net(r.lieu?.libelleLong) || null, ouverte_presse: vrai(r.ouverturePresse), filmee: vrai(r.captationVideo),
  };
}

/** Lecture d'une page avec trois essais : senat.fr laisse parfois tomber la connexion. */
export async function lirePage(url: string): Promise<string> {
  let derniere: any;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) { derniere = e; await new Promise(f => setTimeout(f, 3000 * (i + 1))); }
  }
  throw derniere;
}

const aujourdhui = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
const CHAMPS = ['date', 'title', 'description', 'institution', 'category', 'source_url', 'etat', 'lieu', 'ouverte_presse', 'filmee'] as const;

/** Enregistre les différences, puis retire les rendez-vous de `retirer`. */
export async function enregistrer(rdv: Rdv[], retirer: string[] = [], dry = process.argv.includes('--dry')) {
  const jour = aujourdhui(), maintenant = new Date().toISOString();
  const uniques = [...new Map(rdv.map(r => [r.id, r])).values()];
  const connus = new Map<string, any>();
  for (let i = 0; i < uniques.length; i += 150) {
    const { data, error } = await supabase.from('events').select(`id, ${CHAMPS.join(', ')}`).in('id', uniques.slice(i, i + 150).map(r => r.id));
    if (error) throw new Error(`Lecture de l'agenda : ${error.message}`);
    for (const d of (data || []) as any[]) connus.set(d.id, d);
  }
  const neufs: any[] = [], modifies: any[] = [], retouches: any[] = [];
  for (const r of uniques) {
    const v = connus.get(r.id);
    if (!v) { neufs.push({ ...r, collected_at: maintenant }); continue; }
    if (CHAMPS.every(c => (v[c] ?? null) === ((r as any)[c] ?? null))) continue;
    const texte = v.title !== r.title || v.description !== r.description;
    if (texte && r.date >= jour) modifies.push({ ...r, short_title: null, short_summary: null, collected_at: maintenant });
    else if (texte && /^(\[[^\]]*\]\s*)?R[ée]union\s*$/i.test(v.title || '')) modifies.push({ ...r, short_title: null, short_summary: null });
    else if (texte) retouches.push(r);   // le passé garde son résumé court
    else retouches.push(r);
  }
  console.log(`> ${uniques.length} rendez-vous lus : ${neufs.length} nouveaux, ${modifies.length} modifiés, ${retouches.length} complétés, ${retirer.length} à retirer.`);
  if (dry) { for (const x of [...neufs, ...modifies].filter(x => x.date >= jour).slice(0, 12)) console.log(`  ${x.date} ${x.title}`); return; }
  // Une même requête doit porter les mêmes colonnes sur toutes ses lignes : un lot par forme.
  for (const lot of [neufs, modifies.filter(x => x.collected_at), modifies.filter(x => !x.collected_at), retouches]) {
    for (let i = 0; i < lot.length; i += 300) {
      const { error } = await supabase.from('events').upsert(lot.slice(i, i + 300), { onConflict: 'id' });
      if (error) throw new Error(`Écriture de l'agenda : ${error.message}`);
    }
  }
  for (let i = 0; i < retirer.length; i += 150) {
    const { error } = await supabase.from('events').delete().in('id', retirer.slice(i, i + 150));
    if (error) throw new Error(`Retrait de l'agenda : ${error.message}`);
  }
}
