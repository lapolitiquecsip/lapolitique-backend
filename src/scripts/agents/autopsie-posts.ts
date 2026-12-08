import "dotenv/config";
import { supabase } from "../../config/supabase.js";

/**
 * Autopsie des posts Instagram (08/12/2026, demande d'Hippolyte : « l'agent qui analyse mon Instagram doit voir si tel
 * post n'a pas marché et analyser pourquoi, les stratégies de croissance… chaque agent apprend de ses erreurs »).
 *
 * Chaque jour, sans IA : les posts de 2 à 10 jours pas encore autopsiés sont comparés à la MÉDIANE des posts du même
 * format (score = valeur pour 100 comptes touchés, portée, partages, enregistrements, abonnements, visionnage). Ceux qui
 * sortent nettement du lot (en dessous ou au-dessus) partent en dossier chez Iris — exécutée sur le serveur par
 * Iris (`codex:iris`, Codex sur l'abonnement ChatGPT d'Hippolyte, 0 € ; avant le 08/12 : Edgar, `claude:redacteur`) — qui explique POURQUOI (couverture et accroche, sujet, format, heure, légende, longueur,
 * comparaison avec la veille des 26 comptes suivis) et écrit les LEÇONS dans ~/lpcs/lecons/contenu.md, que Rose, Edgar
 * et les reels relisent avant chaque post. Le dimanche, la tâche demande en plus 3 stratégies de croissance argumentées.
 * Les posts déjà autopsiés sont retenus dans qg_etat « autopsie_vus » (pas de modification du schéma).
 *
 *   npx tsx src/scripts/agents/autopsie-posts.ts [--sec] [--tout]
 */
const SEC = process.argv.includes("--sec"), TOUT = process.argv.includes("--tout");
const IRIS = "codex:iris";   // 08/12 : Iris a son propre agent (Codex, abonnement ChatGPT) ; avant, Edgar (claude:redacteur)
type Post = { media_id: string; format: string; publie_le: string; permalink: string; legende: string | null; miniature: string | null; fiche: any;
  portee: number | null; vues: number | null; likes: number | null; commentaires: number | null; enregistrements: number | null; partages: number | null;
  abonnements: number | null; visites_profil: number | null; visionnage_moyen_ms: number | null; score: number | null };

const mediane = (v: number[]) => { const t = v.filter(Number.isFinite).sort((a, b) => a - b); if (!t.length) return null; const m = t.length >> 1; return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2; };
const heureParis = (iso: string) => new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", hour: "2-digit", minute: "2-digit" });

async function main() {
  const { data, error } = await supabase.from("instagram_posts")
    .select("media_id, format, publie_le, permalink, legende, miniature, fiche, portee, vues, likes, commentaires, enregistrements, partages, abonnements, visites_profil, visionnage_moyen_ms, score")
    .order("publie_le", { ascending: false }).limit(60);
  if (error) throw error;
  const posts = (data ?? []) as Post[];
  const { data: etat } = await supabase.from("qg_etat").select("valeur").eq("cle", "autopsie_vus").maybeSingle();
  const vus = new Set<string>(TOUT ? [] : ((etat?.valeur as any)?.ids ?? []));

  // Médianes par format, sur les posts d'au moins 48 h (les chiffres d'un post plus jeune ne sont pas comparables).
  const age = (p: Post) => (Date.now() - Date.parse(p.publie_le)) / 3600e3;
  const murs = posts.filter(p => age(p) >= 48);
  const med: Record<string, Record<string, number | null>> = {};
  for (const f of new Set(murs.map(p => p.format))) {
    const l = murs.filter(p => p.format === f);
    med[f] = Object.fromEntries((["score", "portee", "partages", "enregistrements", "abonnements", "commentaires", "visionnage_moyen_ms"] as const)
      .map(k => [k, mediane(l.map(p => Number(p[k] ?? NaN)))])) as Record<string, number | null>;
    med[f].nb = l.length;
  }

  const candidats = murs.filter(p => age(p) <= 240 && !vus.has(p.media_id));
  const dossier = [];
  for (const p of candidats) {
    const m = med[p.format] ?? {};
    const rel = (k: keyof Post) => (m[k as string] ? Math.round(Number(p[k] ?? 0) / Number(m[k as string]) * 100) : null);
    const rScore = rel("score"), rPortee = rel("portee");
    const verdict = (m.nb ?? 0) < 3 ? "trop peu de posts de ce format pour comparer (à décrire, sans conclure)"
      : (rScore !== null && rScore < 70) || (rPortee !== null && rPortee < 70) ? "EN DESSOUS de la médiane"
      : (rScore !== null && rScore > 130) || (rPortee !== null && rPortee > 130) ? "AU-DESSUS de la médiane" : "dans la norme";
    dossier.push({
      lien: p.permalink, format: p.format, publie: heureParis(p.publie_le), verdict,
      en_pourcentage_de_la_mediane: { score: rScore, portee: rPortee, partages: rel("partages"), enregistrements: rel("enregistrements"), abonnements: rel("abonnements"), visionnage: rel("visionnage_moyen_ms") },
      chiffres: { portee: p.portee, vues: p.vues, likes: p.likes, commentaires: p.commentaires, partages: p.partages, enregistrements: p.enregistrements, abonnements: p.abonnements, visites_profil: p.visites_profil, visionnage_moyen_s: p.visionnage_moyen_ms ? Math.round(p.visionnage_moyen_ms / 100) / 10 : null, score: p.score },
      miniature: p.miniature, legende: (p.legende ?? "").slice(0, 900),
      fiche: p.fiche ? { gabarit: p.fiche.gabarit, type: p.fiche.type, accroche: p.fiche.accroche, slides: p.fiche.slides, palette: p.fiche.palette_atelier ?? p.fiche.palette, sujet: p.fiche.theme ?? p.fiche.slug ?? null } : null,
    });
  }
  const { data: compte } = await supabase.from("instagram_compte").select("jour, abonnes, portee, visites_profil, clics_site").order("jour", { ascending: false }).limit(14);
  console.log(`${posts.length} posts lus, ${candidats.length} à autopsier ; médianes : ${JSON.stringify(med)}`);
  const dimanche = new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long" }) === "dimanche";
  if (!dossier.length && !dimanche) { console.log("Rien de nouveau à autopsier."); return; }
  if (SEC) { console.log(JSON.stringify({ dossier, compte }, null, 1).slice(0, 4000)); return; }

  const consigne = `Tu es IRIS, l'analyste Instagram de LPCS. ${dossier.length ? `Autopsie de ${dossier.length} post(s) de 2 à 10 jours (dossier dans parametres : chiffres, % de la médiane du même format, miniature, légende, fiche).` : "Pas de nouveau post à autopsier aujourd'hui."}
POUR CHAQUE POST « en dessous » ou « au-dessus » : explique POURQUOI, preuves à l'appui (regarde la miniature et le post via son lien) : couverture et accroche (le grand titre dit-il une information ?), sujet (concerne-t-il le public 18-34 ans ? actualité chaude ou froide ?), format, nombre de slides, heure de publication, légende (question finale, longueur), partages/enregistrements (utile ou pas ?), comparaison avec ce qui marche chez les comptes suivis (rapports de veille ~/lpcs/rapports/*iris* et *vigie*). Pas de conclusion sur un seul post : une hypothèse, notée comme telle, devient une LEÇON quand 2-3 posts la confirment.
ÉCRIS LES LEÇONS dans ~/lpcs/lecons/contenu.md (date, leçon en une phrase, preuves = liens des posts, « à appliquer par » Rose / Edgar / reels) ; corrige ou retire une ancienne leçon que les chiffres contredisent. Rose, Edgar et les reels la relisent avant chaque post.
${dimanche ? "C'EST DIMANCHE : propose aussi 3 STRATÉGIES DE CROISSANCE argumentées (chiffres du compte sur 14 jours dans parametres.compte, ce qui marche chez les concurrents, formats à tester, rythme, séries, collaborations), chacune avec un test mesurable sur 2 semaines → UNE demande `strategie_croissance` à Hippolyte (qg demander)." : ""}
Rapport court : ~/lpcs/rapports/AAAA-MM-JJ-iris-autopsie.md. Neutralité politique stricte. Aucune publication, aucune dépense.`;
  const { data: t, error: e2 } = await supabase.from("qg_taches").insert({
    agent: IRIS, consigne, donnee_par: "autopsie-posts",
    parametres: { origine: "autopsie-posts", medianes: med, dossier, compte: compte ?? [], dimanche },
  }).select("id").single();
  if (e2) throw e2;
  await supabase.from("qg_etat").upsert({ cle: "autopsie_vus", valeur: { ids: [...new Set([...vus, ...candidats.map(p => p.media_id)])].slice(-300) }, maj_le: new Date().toISOString() });
  console.log(`Dossier confié à Iris : tâche ${t.id} (${dossier.length} post(s)${dimanche ? ", + stratégies de croissance" : ""}).`);
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
