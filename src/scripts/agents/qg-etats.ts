import "dotenv/config";
import { supabase } from "../../config/supabase.js";
import { passage } from "../../lib/qg.js";
import { ecartMax, passagesPrevus, planningClair } from "../../lib/planning-cron.js";

/**
 * La santé de TOUT le système (24/11/2026, élargi le 15/12/2026), toutes les 30 minutes. Gratuit, sans IA.
 *
 * Registre : qg_agents. Chaque ligne a une plateforme :
 *   github   tâches GitHub des 2 dépôts : état des 5 derniers passages + planning lu dans le .yml (1×/jour)
 *   pgcron   tâches pg_cron de Supabase (fonction sante_pg_cron) : lignes créées ici
 *   serveur  timers systemd du VPS : lignes écrites par ~/lpcs/sante-serveur.py (toutes les 10 min) ;
 *            ici on ne fait que vérifier qu'elles ne se taisent pas
 *   cycle    agents de cycle : état de Cyrille (agents-cycles.yml), qui les réveille
 *
 * Une tâche a un problème si son dernier passage a échoué (« panne ») ou si elle n'a pas tourné depuis
 * plus de silence_max_h heures (« muette ») — sauf si elle est en pause voulue. Un problème qui
 * commence, ou qui se règle, part sur WhatsApp en UN message groupé (🩺 Santé). Le détail est dans
 * DAEDALUS › Santé. Le garde du garde (pg_cron sante-garde) prévient si ce relevé lui-même s'arrête.
 */
const DEPOTS: Record<string, string> = { front: "lapolitiquecsip/politique-pour-tous", back: "lapolitiquecsip/lapolitique-backend" };
const JETON = process.env.GITHUB_TOKEN;
const H = 3600e3;
const ENTETES = { Accept: "application/vnd.github+json", ...(JETON ? { Authorization: `Bearer ${JETON}` } : {}) };

type Etat = "ok" | "attention" | "panne";
type Ligne = {
  id: string; prenom: string; source: string | null; plateforme: string | null; dernier_passage: string | null;
  dernier_etat: Etat | null; dernier_message: string | null; silence_max_h: number | null; en_pause: boolean;
  probleme_depuis: string | null; planning_maj: string | null; planning: string | null;
};

/* ───────────── GitHub ───────────── */

async function gh(url: string, brut = false): Promise<any> {
  const r = await fetch(url, { headers: brut ? { ...ENTETES, Accept: "application/vnd.github.raw" } : ENTETES });
  if (!r.ok) return null;
  return brut ? r.text() : r.json();
}

/**
 * L'échec vient-il de la fermeture du site de l'Assemblée ? Lu dans le journal du passage raté (ligne de scripts/reseau.mjs).
 * 02/01/2027 : une seule maintenance de l'Assemblée affichait huit « pannes » chaque soir, alors que rien n'était à réparer.
 */
async function assembleeFermee(depot: string, run: number): Promise<boolean> {
  const j = await gh(`https://api.github.com/repos/${DEPOTS[depot]}/actions/runs/${run}/jobs?per_page=30`);
  for (const job of (j?.jobs ?? []).filter((x: any) => x.conclusion === "failure")) {
    const r = await fetch(`https://api.github.com/repos/${DEPOTS[depot]}/actions/jobs/${job.id}/logs`, { headers: ENTETES }).catch(() => null);
    if (r?.ok && /assemblee-nationale\.fr est en maintenance/.test(await r.text())) return true;
  }
  return false;
}
const ATTENTE_AN = "En attente : le site de l'Assemblée est en maintenance, reprise automatique à sa réouverture";

async function etatGithub(depot: string, fichier: string) {
  const j = await gh(`https://api.github.com/repos/${DEPOTS[depot]}/actions/workflows/${encodeURIComponent(fichier)}/runs?per_page=6&exclude_pull_requests=true`);
  const runs = ((j?.workflow_runs) || []).filter((x: any) => x.status === "completed").slice(0, 5);
  if (!runs.length) return null;
  const d = runs[0];
  if (d.conclusion === "failure" && await assembleeFermee(depot, d.id)) return { dernier_passage: d.updated_at as string, dernier_etat: "attention" as Etat, dernier_message: ATTENTE_AN };
  const echecs = runs.filter((x: any) => x.conclusion === "failure").length;
  // 16/12/2026 : une tâche mensuelle réparée restait « à surveiller » des mois à cause d'échecs anciens
  // (Marius, Diane, Mathilde). Après un passage réussi, on ne compte que les échecs des 7 derniers jours,
  // et deux réussites de suite valent « réparée ».
  const recents = runs.filter((x: any) => Date.now() - Date.parse(x.created_at) < 7 * 864e5);
  const echecsRecents = recents.filter((x: any) => x.conclusion === "failure").length;
  const repare = runs.length >= 2 && runs[0].conclusion === "success" && runs[1].conclusion === "success";
  const e: Etat = d.conclusion === "success" ? (echecsRecents >= 2 && !repare ? "attention" : "ok") : d.conclusion === "failure" ? "panne" : "attention";
  const message = e === "ok" ? null
    : d.conclusion === "failure" ? `Dernier passage en échec${echecs > 1 ? ` (${echecs} sur les ${runs.length} derniers)` : ""}`
    : d.conclusion === "success" ? `${echecsRecents} échecs en 7 jours (dernier passage réussi)`
    : `Dernier passage : ${d.conclusion}`;
  return { dernier_passage: d.updated_at as string, dernier_etat: e, dernier_message: message };
}

/** Planning lu dans le fichier du workflow, et pause voulue (workflow désactivé à la main). */
async function planningGithub(depot: string, fichier: string) {
  const wf = await gh(`https://api.github.com/repos/${DEPOTS[depot]}/actions/workflows/${encodeURIComponent(fichier)}`);
  const yml: string | null = await gh(`https://api.github.com/repos/${DEPOTS[depot]}/contents/.github/workflows/${encodeURIComponent(fichier)}`, true);
  // Horaires : `- cron:` (GitHub) ou, depuis le 14/12/2026, `# lanceur: '…'` (lancés par le serveur, lpcs-serveur/lanceur.py).
  const crons = yml ? [...yml.matchAll(/^\s*(?:-\s*cron|#\s*lanceur):\s*['"]([^'"]+)['"]/gm)].map(m => m[1]) : [];
  const prevus = crons.length ? passagesPrevus(crons) : [];
  const ecart = ecartMax(prevus);
  return {
    planning: crons.length ? planningClair(prevus) : "à la demande",
    // GitHub retarde souvent les tâches planifiées (jusqu'à 1 h, parfois plus) : marge large.
    silence_max_h: ecart === null ? null : Math.round((ecart * 1.5 + 2) * 10) / 10,
    en_pause: wf?.state === "disabled_manually",
    desactivee_inactivite: wf?.state === "disabled_inactivity",
  };
}

/* ───────────── pg_cron ───────────── */

const PGCRON: Record<string, { prenom: string; role: string; equipe: string }> = {
  "qg-co-ceo": { prenom: "Co-CEO · envoi", role: "Envoie les messages et demandes de validation sur WhatsApp", equipe: "direction" },
  "qg-cerveau": { prenom: "Co-CEO · tour horaire", role: "Tour horaire du co-CEO : relit tout, confie des tâches", equipe: "direction" },
  "analyste-releve": { prenom: "Analyste · relevé", role: "Déclenche le relevé des comptes (analyste.yml)", equipe: "marketing" },
  "ig-apprendre": { prenom: "Instagram · apprentissage", role: "Déclenche l'apprentissage Instagram", equipe: "marketing" },
  "ig-preparer": { prenom: "Instagram · préparation", role: "Prépare les publications du jour", equipe: "marketing" },
  "ig-publier": { prenom: "Instagram · publication", role: "Publie les posts validés à l'heure prévue", equipe: "marketing" },
  "iris-chasse": { prenom: "Iris · chasse", role: "Chasse de formats (en pause)", equipe: "marketing" },
  "iris-direct": { prenom: "Iris · direct", role: "Veille en direct (en pause)", equipe: "marketing" },
  "veille-posts": { prenom: "Veille des posts", role: "Repère les idées de post", equipe: "marketing" },
  "veille-posts-recap": { prenom: "Veille · récap 21 h", role: "Récap du soir des idées de post", equipe: "marketing" },
  "sante-garde": { prenom: "Santé · garde", role: "Prévient si le relevé de santé s'arrête ; purge l'historique pg_cron", equipe: "direction" },
};

async function releverPgCron(): Promise<number> {
  const { data, error } = await supabase.rpc("sante_pg_cron");
  if (error) { console.warn(`[santé] pg_cron illisible : ${error.message}`); return 0; }
  const { data: existants } = await supabase.from("qg_agents").select("id, probleme_depuis").like("id", "pgcron:%");
  const deja = new Map((existants ?? []).map(e => [e.id, e.probleme_depuis]));
  for (const j of (data ?? []) as any[]) {
    const prevus = passagesPrevus([j.schedule]);
    const ecart = ecartMax(prevus);
    const desc = PGCRON[j.jobname] ?? { prenom: j.jobname, role: "Tâche pg_cron", equipe: "production" };
    const etat: Etat = !j.statut ? "attention" : j.statut === "failed" ? "panne" : j.echecs_24h >= 2 ? "attention" : "ok";
    const id = `pgcron:${j.jobname}`;
    await supabase.from("qg_agents").upsert({
      id, prenom: desc.prenom, role: desc.role, equipe: desc.equipe, societe: "lpcs", source: `pgcron:${j.jobname}`,
      plateforme: "pgcron", outil: "pg_cron (Supabase)", rythme: planningClair(prevus), planning: planningClair(prevus),
      silence_max_h: ecart === null ? null : Math.round((ecart * 1.5 + 0.5) * 10) / 10, en_pause: !j.active,
      dernier_passage: j.dernier, dernier_etat: etat, probleme_depuis: deja.get(id) ?? null,
      dernier_message: etat === "panne" ? `Échec : ${j.message ?? "?"}` : etat === "attention" && j.statut ? `${j.echecs_24h} échecs sur 24 h` : null,
      maj_le: new Date().toISOString(),
    });
  }
  return (data ?? []).length;
}

/* ───────────── Problèmes et alertes ───────────── */

type Probleme = { genre: "panne" | "muette"; texte: string };

function probleme(l: Ligne, maintenant: number): Probleme | null {
  if (l.en_pause) return null;
  if (l.dernier_etat === "panne") return { genre: "panne", texte: l.dernier_message ?? "dernier passage en échec" };
  if (l.silence_max_h != null) {
    const depuis = l.dernier_passage ? (maintenant - Date.parse(l.dernier_passage)) / H : Infinity;
    if (depuis > l.silence_max_h) {
      const duree = depuis === Infinity ? "n'a jamais tourné" : depuis >= 48 ? `muette depuis ${Math.round(depuis / 24)} j` : `muette depuis ${Math.round(depuis)} h`;
      return { genre: "muette", texte: `${duree}${l.planning ? ` (prévue ${l.planning})` : ""}` };
    }
  }
  return null;
}

const ICONE: Record<string, string> = { github: "GitHub", pgcron: "pg_cron", serveur: "serveur", cycle: "cycle", fonction: "fonction", coffre: "coffre", pc: "PC" };

async function main() {
  const maintenant = Date.now();
  let { data, error } = await supabase.from("qg_agents")
    .select("id, prenom, source, plateforme, dernier_passage, dernier_etat, dernier_message, silence_max_h, en_pause, probleme_depuis, planning_maj, planning");
  // Migration 2026121501_sante pas encore appliquée : on garde l'ancien relevé (états GitHub seuls).
  const complet = !error;
  if (error) {
    console.log(`::warning::Colonnes de santé absentes (migration 2026121501_sante à appliquer) : relevé GitHub seul. ${error.message}`);
    ({ data, error } = await supabase.from("qg_agents").select("id, prenom, source, dernier_passage, dernier_etat, dernier_message"));
    if (error) throw error;
  }
  const lignes = (data ?? []) as Ligne[];

  // 1. GitHub : état des passages, et planning relu une fois par jour.
  let n = 0, cyrille: Awaited<ReturnType<typeof etatGithub>> = null;
  for (const a of lignes.filter(l => l.source?.startsWith("github:"))) {
    const [, depot, fichier] = String(a.source).split(":");
    const maj: Record<string, unknown> = {};
    if (complet && (!a.planning_maj || maintenant - Date.parse(a.planning_maj) > 24 * H)) {
      const p = await planningGithub(depot, fichier);
      Object.assign(maj, { planning: p.planning, silence_max_h: p.silence_max_h, en_pause: p.en_pause, planning_maj: new Date().toISOString() });
      if (p.desactivee_inactivite) Object.assign(maj, { dernier_etat: "panne", dernier_message: "Désactivée par GitHub (dépôt inactif 60 j) : à réactiver" });
    }
    const e = await etatGithub(depot, fichier);
    if (e && maj.dernier_etat !== "panne") Object.assign(maj, e);
    if (fichier === "agents-cycles.yml") cyrille = e;
    if (e && e.dernier_etat === "panne" && a.dernier_etat !== "panne") {
      await supabase.from("qg_activite").insert({ agent: a.id, equipe: "production", genre: "panne", message: `En panne : ${e.dernier_message}` });
    }
    if (Object.keys(maj).length) { await supabase.from("qg_agents").update(maj).eq("id", a.id); Object.assign(a, maj); }
    n++;
  }
  if (cyrille) {
    await supabase.from("qg_agents").update({ dernier_passage: cyrille.dernier_passage, dernier_etat: cyrille.dernier_etat === "panne" ? "attention" : cyrille.dernier_etat })
      .like("source", "cycle:%");
  }

  if (!complet) { console.log(`[santé] ${n} tâches GitHub relevées (mode réduit).`); return; }

  // 2. pg_cron.
  const nPg = await releverPgCron();

  // 3. Problèmes : tout le registre relu (les lignes du serveur sont écrites par le VPS).
  const { data: tout } = await supabase.from("qg_agents")
    .select("id, prenom, source, plateforme, dernier_passage, dernier_etat, dernier_message, silence_max_h, en_pause, probleme_depuis, planning_maj, planning");
  const nouveaux: string[] = [], regles: string[] = [];
  let enCours = 0;
  // Si le relevé du serveur est lui-même en retard (> 1 h), ses lignes sont figées : un seul problème (le relevé), pas quinze « muettes ».
  const releve = ((tout ?? []) as Ligne[]).find(l => l.id === "serveur:lpcs-sante");
  const serveurFige = !!releve?.dernier_passage && maintenant - Date.parse(releve.dernier_passage) > H;
  for (const l of (tout ?? []) as Ligne[]) {
    let p = probleme(l, maintenant);
    if (serveurFige && l.plateforme === "serveur" && l.id !== "serveur:lpcs-sante" && p?.genre === "muette") p = null;
    if (p) enCours++;
    if (p && !l.probleme_depuis) {
      await supabase.from("qg_agents").update({ probleme_depuis: new Date().toISOString() }).eq("id", l.id);
      nouveaux.push(`${p.genre === "panne" ? "🔴" : "🔇"} ${l.prenom} (${ICONE[l.plateforme ?? ""] ?? "?"}) : ${p.texte}`);
    } else if (!p && l.probleme_depuis) {
      await supabase.from("qg_agents").update({ probleme_depuis: null }).eq("id", l.id);
      regles.push(l.prenom);
    }
  }

  // Plus aucun WhatsApp de santé (29/12/2026, Hippolyte) : les problèmes restent dans DAEDALUS › Santé et Léon les répare.
  for (const x of nouveaux) console.log(`[santé] nouveau : ${x}`);
  if (regles.length) console.log(`[santé] réglés : ${regles.join(", ")}`);
  console.log(`[santé] ${n} tâches GitHub, ${nPg} pg_cron ; ${enCours} problèmes en cours (${nouveaux.length} nouveaux, ${regles.length} réglés).`);
  // Son propre passage (14/12/2026) : le garde du garde (pg_cron sante_garde) surveille « releve:sante ».
  await passage("releve:sante", "ok", `${n} tâches GitHub, ${nPg} pg_cron ; ${enCours} problème${enCours > 1 ? "s" : ""} en cours`);
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
