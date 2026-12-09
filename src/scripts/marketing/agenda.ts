import "dotenv/config";
import { supabase } from "../../config/supabase.js";
import { consigneReelV4, heureParis, marquerCreneau, ouvrirCreneaux, quandParis } from "../../lib/agenda.js";
import { informer } from "../../lib/qg.js";

/**
 * Le planificateur de l'agenda des posts (09/12/2026) — toutes les 15 min avec instagram-production.yml.
 *
 *  - ouvre les créneaux des 8 prochains jours (agenda_posts, calendrier v4 d'instagram_strategie) ;
 *  - CARROUSEL : 6 h avant, tâche à Rose (plugin carrousel v2) avec l'heure du créneau ;
 *  - REEL : 7 h avant, rappel WhatsApp « choisis un sujet dans la sélection d'Iris » ; 3 h 30 avant, sans choix,
 *    Edgar prend le n° 1 de la dernière sélection pas encore traité (ou le thème du créneau) : le post est prêt à l'heure ;
 *  - suit chaque post : prêt (demande sur WhatsApp), remis (à poster), manqué.
 *
 *   npx tsx src/scripts/marketing/agenda.ts --planifier | --semaine
 */
const NOEMIE = "tache:back:publications-reseaux.yml";
const EDGAR = "claude:redacteur", ROSE = "claude:rose";
const H = 3600e3;

async function derniereSelection(): Promise<{ id: string; statut: string; sujets: any[] } | null> {
  const { data } = await supabase.from("qg_demandes").select("id, statut, apercu").eq("action", "choisir_sujet")
    .gte("cree_le", new Date(Date.now() - 48 * H).toISOString()).order("cree_le", { ascending: false }).limit(1);
  const d = data?.[0];
  return d ? { id: d.id, statut: d.statut, sujets: (d.apercu as any)?.sujets ?? [] } : null;
}

async function sujetsDejaPris(): Promise<Set<string>> {
  const { data } = await supabase.from("agenda_posts").select("sujet").not("sujet", "is", null).gte("creneau", new Date(Date.now() - 10 * 864e5).toISOString());
  return new Set((data ?? []).map((x: any) => String(x.sujet).toLowerCase()));
}

/**
 * Ce qui a VRAIMENT été posté (09/12) : les posts relevés par Iris (iris_nos_posts, Instagram + TikTok, toutes les heures)
 * sont rattachés au créneau le plus proche (± 4 h, même famille : reel/vidéo ou carrousel) → statut « publie ».
 * Un post sans créneau reste « hors agenda » (visible dans DAEDALUS).
 */
async function rattacherPublications(): Promise<number> {
  const debut = Date.now() - 14 * 864e5;
  const [{ data: creneaux }, { data: posts }] = await Promise.all([
    supabase.from("agenda_posts").select("creneau, format, statut, publications").gte("creneau", new Date(debut).toISOString()).lte("creneau", new Date(Date.now() + 4 * H).toISOString()).neq("statut", "annule"),
    supabase.from("iris_nos_posts").select("plateforme, post_id, url, publie_le, format").gte("publie_le", new Date(debut - 4 * H).toISOString()),
  ]);
  const video = (f: string) => f === "reel" || f === "video";
  const pris = new Set<string>();
  for (const c of creneaux ?? []) for (const x of (c.publications ?? []) as any[]) pris.add(`${x.plateforme}:${x.post_id}`);
  let n = 0;
  for (const c of (creneaux ?? []).sort((a: any, b: any) => a.creneau.localeCompare(b.creneau))) {
    const t = Date.parse(c.creneau);
    const deja = (c.publications ?? []) as any[];
    const ajout: any[] = [];
    for (const plateforme of ["instagram", "tiktok"]) {
      if (deja.some(x => x.plateforme === plateforme)) continue;
      const candidats = (posts ?? []).filter((x: any) => x.plateforme === plateforme && !pris.has(`${x.plateforme}:${x.post_id}`)
        && Math.abs(Date.parse(x.publie_le) - t) <= 4 * H
        && (plateforme === "tiktok" || (c.format === "reel" ? video(x.format) : !video(x.format))))
        .sort((a: any, b: any) => Math.abs(Date.parse(a.publie_le) - t) - Math.abs(Date.parse(b.publie_le) - t));
      const x = candidats[0];
      if (!x) continue;
      pris.add(`${x.plateforme}:${x.post_id}`);
      ajout.push({ plateforme, post_id: x.post_id, url: x.url, publie_le: x.publie_le });
    }
    if (!ajout.length) continue;
    const toutes = [...deja, ...ajout];
    const premier = toutes.map(x => x.publie_le).sort()[0];
    await supabase.from("agenda_posts").update({ publications: toutes, publie_le: premier, statut: "publie", maj_le: new Date().toISOString() }).eq("creneau", c.creneau);
    n++;
  }
  return n;
}

async function planifier() {
  const publies = await rattacherPublications();
  const ouverts = await ouvrirCreneaux();
  const maintenant = Date.now();
  const { data: lignes } = await supabase.from("agenda_posts").select("*")
    .gte("creneau", new Date(maintenant - 2 * H).toISOString()).lte("creneau", new Date(maintenant + 36 * H).toISOString()).order("creneau");
  let actions = 0;
  for (const l of lignes ?? []) {
    const t = Date.parse(l.creneau), reste = t - maintenant, hp = heureParis(l.creneau), maj = new Date().toISOString();
    // Suivi : la demande WhatsApp du créneau (Oscar v4 ou Rose posent l'heure du créneau dans apercu.heure).
    if (["en_production", "prevu", "rappel", "pret"].includes(l.statut)) {
      const { data: dem } = await supabase.from("qg_demandes").select("id, statut, resultat").eq("action", "publier_instagram")
        .eq("apercu->>heure", new Date(t).toISOString()).not("statut", "in", "(annulee,refusee)").order("cree_le", { ascending: false }).limit(1);
      const d = dem?.[0];
      if (d) {
        const statut = d.statut === "executee" ? "remis" : "pret";
        if (statut !== l.statut || d.id !== l.demande) { await marquerCreneau(l.creneau, statut, d.id); actions++; }
        continue;
      }
    }
    if (reste < -30 * 60e3) {
      if (["prevu", "rappel", "en_production"].includes(l.statut)) {
        await supabase.from("agenda_posts").update({ statut: "manque", note: "rien de prêt à l'heure", maj_le: maj }).eq("creneau", l.creneau);
        await informer({ agent: NOEMIE, cle: `agenda-manque-${l.creneau}`, texte: `⚠️ Agenda : le ${l.format} de ${hp} (« ${l.contenu} ») n'a pas été prêt à temps. Je regarde pourquoi ; rien à faire de ton côté.` });
        actions++;
      }
      continue;
    }
    if (reste < 0) continue;
    if (l.format === "carrousel" && l.statut === "prevu" && reste <= 6 * H) {
      const { data: tache, error } = await supabase.from("qg_taches").insert({
        agent: ROSE, donnee_par: "agenda",
        consigne: `Carrousel de l'agenda pour ${quandParis(l.creneau)} : « ${l.contenu} ». Choisis le sujet du moment qui colle (actu des fiches du site, playbook d'Iris ~/lpcs/iris/playbook.md, ce qui a surperformé cette semaine), écris-le avec Edgar si besoin, monte-le au plugin carrousel v2 (jamais l'ancien atelier), faits vérifiés, neutralité. La demande publier_instagram doit porter l'heure du créneau : apercu.heure = ${new Date(t).toISOString()}. Hippolyte le postera à la main sur Instagram et TikTok (mode photo).`,
        parametres: { agenda: true, creneau: new Date(t).toISOString(), heure: new Date(t).toISOString(), contenu: l.contenu, pilier: l.pilier },
      }).select("id").single();
      if (error) throw new Error(`qg_taches : ${error.message}`);
      await supabase.from("agenda_posts").update({ statut: "en_production", tache: tache.id, maj_le: maj }).eq("creneau", l.creneau);
      actions++;
      continue;
    }
    if (l.format !== "reel" || !["prevu", "rappel"].includes(l.statut)) continue;
    const sel = await derniereSelection();
    if (l.statut === "prevu" && reste <= 7 * H && reste > 3.5 * H) {
      await supabase.from("agenda_posts").update({ statut: "rappel", maj_le: maj }).eq("creneau", l.creneau);
      await informer({ agent: NOEMIE, cle: `agenda-rappel-${l.creneau}`, texte: `📅 Reel de ${hp} (« ${l.contenu} ») : ${sel?.statut === "a_valider" ? "choisis le sujet dans la sélection d'Iris (✅ = le n° 1, ✏️ puis « 2 »…)" : "pas encore de sujet"}. Sans réponse d'ici ${heureParis(new Date(t - 3.5 * H).toISOString())}, Edgar prend ${sel?.sujets?.length ? "le n° 1 de la sélection" : "le thème du créneau"} pour qu'il soit prêt à l'heure.` });
      actions++;
      continue;
    }
    if (reste <= 3.5 * H) {
      const pris = await sujetsDejaPris();
      const s = (sel?.sujets ?? []).find((x: any) => !pris.has(String(x.titre).toLowerCase()));
      const titre = s?.titre ?? l.contenu;
      const iso = new Date(t).toISOString();
      const { data: tache, error } = await supabase.from("qg_taches").insert({
        agent: EDGAR, donnee_par: "agenda",
        consigne: consigneReelV4(titre, s ? "n° " + s.n + " de la sélection d'Iris, pris d'office faute de choix" : "thème du créneau de l'agenda", iso,
          s ? `Angle : ${s.angle ?? ""} Sources : ${(s.sources_site ?? []).join(" ")}. ` : `Choisis le sujet de la semaine qui colle au thème (fiches du site, actu officielle). `).slice(0, 1900),
        parametres: { origine: "agenda", creneau: iso, heure: iso, sujet: s ?? null, demande: sel?.id ?? null, choix: s?.n ?? null },
      }).select("id").single();
      if (error) throw new Error(`qg_taches : ${error.message}`);
      await supabase.from("agenda_posts").update({ statut: "en_production", tache: tache.id, sujet: titre.slice(0, 300), maj_le: maj }).eq("creneau", l.creneau);
      await informer({ agent: NOEMIE, cle: `agenda-auto-${l.creneau}`, texte: `⏱️ Reel de ${hp} : pas de choix, Edgar prend « ${titre} »${s ? ` (n° ${s.n} de la sélection d'Iris)` : ""}. Il t'arrive ici pour ✅ avant l'heure ; ❌ si tu n'en veux pas.` });
      actions++;
    }
  }
  console.log(`Agenda : ${ouverts} créneau(x) ouverts sur 8 jours, ${publies} créneau(x) rattaché(s) à un post publié, ${actions} action(s).`);
}

async function semaine() {
  await ouvrirCreneaux();
  const { data } = await supabase.from("agenda_posts").select("creneau, format, contenu, statut, sujet").gte("creneau", new Date(Date.now() - 2 * H).toISOString()).order("creneau").limit(20);
  for (const l of data ?? []) console.log(`${quandParis(l.creneau).padEnd(18)} ${l.format.padEnd(9)} ${l.statut.padEnd(13)} ${l.sujet ?? l.contenu}`);
}

const arg = process.argv[2];
(arg === "--planifier" ? planifier() : arg === "--semaine" ? semaine() : Promise.resolve(console.log("Usage : agenda.ts --planifier | --semaine")))
  .then(() => process.exit(0))
  .catch(e => { console.log(`::error::Agenda : ${(e as Error).message}`); process.exit(1); });
