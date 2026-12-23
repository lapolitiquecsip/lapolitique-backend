import "dotenv/config";
import { supabase } from "../../config/supabase.js";
import { consigneReelV4, heureParis, marquerCreneau, ouvrirCreneaux, quandParis } from "../../lib/agenda.js";
import { informer } from "../../lib/qg.js";

/**
 * Le planificateur de l'agenda des posts (09/12/2026) — toutes les 15 min avec instagram-production.yml.
 *
 *  - ouvre les créneaux des 8 prochains jours (agenda_posts, calendrier v4 d'instagram_strategie) ;
 *  - CARROUSEL : fabriqué la veille sur le serveur (~/lpcs/carrousels, Edgar + ChatGPT, 23/12) ; ici, suivi seulement ;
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

/**
 * L'agenda qui s'améliore tout seul (09/12, Hippolyte : « si sur une semaine certains trucs marchent mieux que
 * d'autres, on les met en priorité la semaine d'après »). Chaque dimanche soir (planificateur, dès 20 h Paris) :
 *  1. chaque post des 14 derniers jours reçoit sa note = son retour à 48 h (sinon 24 h) face à notre normale au même âge ;
 *  2. notes regroupées par PILIER (celui du créneau, sinon l'étiquette d'Iris) et par HEURE (midi / soir) ;
 *  3. le pilier le plus fort (≥ ×1,3, 2 posts mesurés au moins) prend UN créneau du pilier le plus faible (≤ ×0,8,
 *     2 posts au moins), même format conservé — un seul échange par semaine, pour mesurer l'effet ;
 *  4. nouvelle version d'instagram_strategie (les créneaux « prévu » à venir sont refaits), bilan rangé dans qg_etat
 *     « agenda_revision » (affiché dans DAEDALUS) et envoyé sur WhatsApp. Pas assez de données → rien ne bouge, on le dit.
 */
const NOTE_MIN = 2;
type Note = { pilier: string; ratio: number; heure: number; format: string; titre: string };

async function notesDesPosts(jours = 14): Promise<Note[]> {
  const depuis = new Date(Date.now() - jours * 864e5).toISOString();
  const [{ data: posts }, { data: creneaux }] = await Promise.all([
    supabase.from("iris_nos_posts").select("plateforme, post_id, publie_le, format, legende, pilier, retour").gte("publie_le", depuis).not("retour", "is", null),
    supabase.from("agenda_posts").select("pilier, publications").gte("creneau", depuis).not("pilier", "is", null),
  ]);
  const pilierDuCreneau = new Map<string, string>();
  for (const c of creneaux ?? []) for (const x of (c.publications ?? []) as any[]) pilierDuCreneau.set(`${x.plateforme}:${x.post_id}`, c.pilier);
  const notes: Note[] = [];
  for (const x of posts ?? []) {
    const r: any = x.retour ?? {};
    const ratio = r.h48?.ratio ?? r.h24?.ratio;
    const pilier = pilierDuCreneau.get(`${x.plateforme}:${x.post_id}`) ?? x.pilier;
    if (ratio == null || !pilier) continue;
    notes.push({ pilier, ratio: Number(ratio), heure: Number(new Date(x.publie_le).toLocaleString("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false })), format: x.format, titre: String(x.legende ?? "").split("\n")[0].slice(0, 60) });
  }
  return notes;
}
const med = (v: number[]) => { const t = [...v].sort((a, b) => a - b); const n = t.length; return n ? (n % 2 ? t[(n - 1) / 2] : (t[n / 2 - 1] + t[n / 2]) / 2) : NaN; };
const fx = (r: number) => `×${r.toFixed(1).replace(".", ",")}`;

async function reviser(forcer = false) {
  const semaine = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const { data: etat } = await supabase.from("qg_etat").select("valeur").eq("cle", "agenda_revision").maybeSingle();
  if (!forcer && (etat?.valeur as any)?.le && Date.now() - Date.parse((etat!.valeur as any).le) < 5 * 864e5) return console.log("Révision déjà faite cette semaine.");
  const { data: strat } = await supabase.from("instagram_strategie").select("*").eq("statut", "active").maybeSingle();
  if (!strat) return console.log("Pas de stratégie active.");
  const cal = JSON.parse(JSON.stringify(strat.calendrier ?? {})) as Record<string, any[]>;
  const notes = await notesDesPosts();
  const parPilier = new Map<string, number[]>();
  for (const n of notes) parPilier.set(n.pilier, [...(parPilier.get(n.pilier) ?? []), n.ratio]);
  const piliers = [...parPilier].map(([pilier, v]) => ({ pilier, n: v.length, mediane: Number(med(v).toFixed(2)) })).sort((a, b) => b.mediane - a.mediane);
  const heures = ["midi", "soir"].map(h => { const v = notes.filter(n => (h === "midi" ? n.heure < 15 : n.heure >= 15)).map(n => n.ratio); return { creneau: h, n: v.length, mediane: v.length ? Number(med(v).toFixed(2)) : null }; });
  const creneaux = Object.entries(cal).flatMap(([jour, l]) => (l ?? []).map((c: any, i: number) => ({ jour, i, ...c })));
  const fort = piliers.find(p => p.n >= NOTE_MIN && p.mediane >= 1.3);
  const faible = [...piliers].reverse().find(p => p.n >= NOTE_MIN && p.mediane <= 0.8 && p.pilier !== fort?.pilier && creneaux.some(c => c.pilier === p.pilier));
  const changements: string[] = [];
  if (fort && faible) {
    const cible = creneaux.filter(c => c.pilier === faible.pilier).sort((a, b) => (a.format === "reel" ? -1 : 1) - (b.format === "reel" ? -1 : 1))[0];
    const modele = creneaux.find(c => c.pilier === fort.pilier && c.format === cible.format) ?? creneaux.find(c => c.pilier === fort.pilier);
    const contenu = modele?.contenu ?? `${fort.pilier} (ce qui a le mieux marché)`;
    cal[cible.jour][cible.i] = { ...cal[cible.jour][cible.i], pilier: fort.pilier, contenu: modele && modele.format !== cible.format ? `${contenu} (en ${cible.format})` : contenu, ajoute_le: semaine, remplace: cible.contenu };
    changements.push(`${cible.jour} ${cible.heure} (${cible.format}) : « ${cible.contenu} » (${faible.pilier}, ${fx(faible.mediane)} sur ${faible.n} posts) → « ${cal[cible.jour][cible.i].contenu} » (${fort.pilier}, ${fx(fort.mediane)} sur ${fort.n} posts)`);
  }
  const mesures = notes.length;
  const texte = [
    `📅 *Agenda : bilan de la semaine et semaine prochaine*`,
    mesures ? `${mesures} post(s) mesurés (14 jours), note = résultat à 48 h face à notre normale au même âge.` : "Aucun post mesuré à 48 h sur 14 jours.",
    piliers.length ? `Par thème : ${piliers.map(p => `${p.pilier} ${fx(p.mediane)} (${p.n})`).join(" · ")}` : "",
    heures.some(h => h.n) ? `Par moment : ${heures.filter(h => h.n).map(h => `${h.creneau} ${fx(h.mediane!)} (${h.n})`).join(" · ")}` : "",
    changements.length ? `✅ Changement pour la semaine prochaine :\n• ${changements.join("\n• ")}` : `Agenda inchangé : ${fort ? "aucun thème assez faible à remplacer" : `pas encore de thème nettement au-dessus (×1,3 sur ${NOTE_MIN} posts mesurés au moins)`}. On continue de mesurer.`,
  ].filter(Boolean).join("\n");
  const revision = { le: new Date().toISOString(), semaine, mesures, piliers, heures, changements, version: strat.version };
  if (process.argv.includes("--essai")) return console.log(`(essai, rien n'est enregistré)
${texte}`);
  if (changements.length) {
    const raisons = typeof strat.raisons === "string" ? (() => { try { return JSON.parse(strat.raisons); } catch { return { note: strat.raisons }; } })() : (strat.raisons ?? {});
    raisons[`ajustement du ${semaine}`] = changements.join(" ; ");
    await supabase.from("instagram_strategie").update({ statut: "remplacee" }).eq("version", strat.version);
    const { error } = await supabase.from("instagram_strategie").insert({ version: strat.version + 1, statut: "active", active_depuis: new Date().toISOString(), calendrier: cal, regles: strat.regles, raisons: typeof strat.raisons === "string" ? JSON.stringify(raisons) : raisons });
    if (error) throw new Error(`instagram_strategie : ${error.message}`);
    // Les créneaux pas encore lancés suivent le nouveau calendrier.
    await supabase.from("agenda_posts").delete().eq("statut", "prevu").gt("creneau", new Date(Date.now() + 6 * H).toISOString());
    await ouvrirCreneaux();
    revision.version = strat.version + 1;
  }
  await supabase.from("qg_etat").upsert({ cle: "agenda_revision", valeur: { ...revision, texte }, maj_le: new Date().toISOString() });
  await informer({ agent: NOEMIE, cle: `agenda-revision-${semaine}`, texte });
  console.log(texte);
}

async function planifier() {
  // Dimanche dès 20 h (Paris) : l'agenda de la semaine suivante se corrige sur les résultats.
  const paris = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" }));
  // 15/12/2026 : c'est désormais Iris qui fait l'agenda de la semaine suivante (bilan du dimanche soir de l'Analyste,
  // qg_etat agenda_iris_lpcs). La révision automatique par règles ne sert plus que si l'Analyste n'a rien écrit lundi 6 h.
  if (paris.getDay() === 1 && paris.getHours() >= 6) {
    const { data: plan } = await supabase.from("qg_etat").select("valeur").eq("cle", "agenda_iris_lpcs").maybeSingle();
    const lundi = paris.toLocaleDateString("sv-SE");
    if (!((plan?.valeur as any)?.du >= lundi)) await reviser().catch(e => console.log(`Révision : ${(e as Error).message}`));
  }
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
    // « video » (21/12/2026) : fabriquée la nuit par le serveur (lpcs-lancer.sh, d'après l'agenda d'Iris) et envoyée sur WhatsApp
    // à 9 h 10. Rien à produire ici, et pas d'alerte « pas prête » : seul le rattachement de la publication (plus haut) la suit.
    if (l.format === "video") continue;
    // « carrousel » (23/12/2026) : préparé la veille à 21 h 30 par ~/lpcs/carrousels/carrousel.py (sujet d'Iris → texte d'Edgar →
    // design ChatGPT), qui dépose la demande à l'heure du créneau. Aucune tâche à Rose ici ; l'alerte « manqué » reste.
    if (reste < -30 * 60e3) {
      if (["prevu", "rappel", "en_production"].includes(l.statut)) {
        await supabase.from("agenda_posts").update({ statut: "manque", note: "rien de prêt à l'heure", maj_le: maj }).eq("creneau", l.creneau);
        await informer({ agent: NOEMIE, cle: `agenda-manque-${l.creneau}`, texte: `⚠️ Agenda : le ${l.format} de ${hp} (« ${l.contenu} ») n'a pas été prêt à temps. Je regarde pourquoi ; rien à faire de ton côté.` });
        actions++;
      }
      continue;
    }
    if (reste < 0) continue;
    if (process.env.ANCIEN_CARROUSEL === "1" && l.format === "carrousel" && l.statut === "prevu" && reste <= 6 * H) {
      const { data: tache, error } = await supabase.from("qg_taches").insert({
        agent: ROSE, donnee_par: "agenda",
        consigne: `Carrousel de l'agenda pour ${quandParis(l.creneau)} : « ${l.contenu} ». Choisis le sujet du moment qui colle (actu des fiches du site, playbook d'Iris ~/lpcs/iris/playbook.md, ce qui a surperformé cette semaine), écris-le avec Edgar si besoin, monte-le au plugin carrousel v2 (jamais l'ancien atelier), faits vérifiés, neutralité. La demande publier_instagram doit porter l'heure du créneau : apercu.heure = ${new Date(t).toISOString()}. Hippolyte le postera à la main sur ${(l.plateformes ?? ["instagram", "tiktok"]).map((x: string) => x === "tiktok" ? "TikTok (mode photo)" : "Instagram").join(" et ")}.`,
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
      // Sans choix d'Hippolyte : le sujet libre du pilier qui marche le mieux chez nous (bilan de la semaine), sinon le n° 1.
      const { data: rev } = await supabase.from("qg_etat").select("valeur").eq("cle", "agenda_revision").maybeSingle();
      const force = new Map((((rev?.valeur as any)?.piliers ?? []) as any[]).filter(p => p.n >= 2).map(p => [p.pilier, p.mediane]));
      const s = (sel?.sujets ?? []).filter((x: any) => !pris.has(String(x.titre).toLowerCase()))
        .sort((a: any, b: any) => ((force.get(b.pilier) ?? 1) - (force.get(a.pilier) ?? 1)) || (a.n - b.n))[0];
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
(arg === "--planifier" ? planifier() : arg === "--semaine" ? semaine() : arg === "--reviser" ? reviser(process.argv.includes("--forcer")) : Promise.resolve(console.log("Usage : agenda.ts --planifier | --semaine | --reviser [--forcer]")))
  .then(() => process.exit(0))
  .catch(e => { console.log(`::error::Agenda : ${(e as Error).message}`); process.exit(1); });
