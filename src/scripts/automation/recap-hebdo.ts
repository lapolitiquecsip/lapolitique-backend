import "dotenv/config";
import crypto from "crypto";
import { supabase } from "../../config/supabase.js";
import { bloc, H, T } from "../../lib/sas.js";
import { resilientDeepSeek } from "../../lib/deepseek-client.js";
import { matchDomains, INTEREST_DOMAINS } from "../../lib/interest-domains.js";
import { fetchAll, resolveLocation, withImplied, importanceOf } from "./generate-interest-notifications.js";
import { silenceSondages } from "../../lib/sondage-notice.js";
import { faitsDesAlertes } from "../../lib/faits-suivis.js";
import { envoyerMail, adressesDesMembres, gabarit, rubrique, ligne, bouton, esc, resumeCourt, SITE_URL, COULEURS, simulation, antiDoublon } from "../../lib/mail.js";

/**
 * « La semaine politique en 5 minutes » — récap du samedi pour les membres Pro et Premium,
 * et « Mon brief politique » pour les comptes gratuits qui l'ont demandé (brief_consenti_le),
 * avec un encart qui présente Premium.
 *
 * Partie commune (calculée une fois) : un édito rédigé par l'IA à partir de ce que
 * le site a publié dans la semaine, puis Parlement (lois, Assemblée, Sénat),
 * exécutif et présidentielle. Partie personnelle, sans IA : les votes de ses élus,
 * ses suivis (partis, ministères, candidats, commissions), son territoire et ses
 * centres d'intérêt, d'après son profil.
 *
 * Envoi : samedi à 8 h, heure de Paris (le cron passe à 6 h et 7 h UTC, le script
 * ne part qu'à 8 h locales — été comme hiver). Un récap par membre et par semaine
 * (table recaps_envoyes).
 *
 *   --test=adresse@exemple.fr  : un seul envoi, à ce membre, à toute heure, sans journal
 *   --force                    : ignore l'heure (rattrapage)
 *   --apercu=fichier.html      : écrit l'e-mail du premier membre dans un fichier, n'envoie rien
 *   --formule=gratuit          : avec --test, force la version (pro, premium, gratuit)
 *   --relecture                : vendredi soir — aperçu envoyé aux administrateurs, chaque ligne
 *                                avec « Retirer de l'envoi » ; l'édito est figé pour samedi
 */
const arg = (n: string) => process.argv.find(a => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");
const TEST = arg("test");
const APERCU = arg("apercu");
const FORCE = process.argv.includes("--force");
const RELECTURE = process.argv.includes("--relecture");
// Lignes retirées à la relecture du vendredi (clé = titre normalisé).
const cleTitre = (t: string) => crypto.createHash("md5").update(norm(String(t || "")).replace(/\s+/g, " ").trim().slice(0, 140)).digest("hex").slice(0, 16);
type Formule = "pro" | "premium" | "gratuit";
let EXCLUES = new Set<string>();
let SAMEDI = "";
const JOUR = 86400000;
const norm = (s: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const labelDomaine = (c: string) => INTEREST_DOMAINS.find(d => d.code === c)?.label || c;

// Actes de routine (nominations, titularisations, délégations) : comptés, pas listés.
const ROUTINE = /^(nomination|titularisation|d[ée]l[ée]gation de signature|cessation de fonctions|admission|promotion|r[ée]int[ée]gration|d[ée]tachement|mise [àa] disposition|portant nomination)/i;

type Info = { titre: string; resume: string | null; url: string | null; date: string | null; source: string; importance: number; chambre?: string | null; etiquette?: string | null };

/* ───────────────────────── Partie commune ───────────────────────── */

async function semaine(depuis: string) {
  const jour = depuis.slice(0, 10);
  const [dossiers, scrutins, comptesRendus, ministeres, decrets, actus, sondages, candidats] = await Promise.all([
    fetchAll("legislative_dossiers", "id, title, status_code, status_label, current_chamber, latest_step_at", q => q.gte("latest_step_at", depuis)),
    fetchAll("legislative_scrutins", "chamber, title, result_label, for_count, against_count, voted_at, source_url", q => q.gte("voted_at", depuis)),
    fetchAll("commission_reports", "chamber, commission, title, summary, cr_url, meeting_date, word_count", q => q.gte("meeting_date", jour)),
    fetchAll("entity_feed", "entity_id, title, summary, url, published_at, news_type", q => q.eq("entity_type", "ministry").gte("published_at", depuis)),
    fetchAll("decrees", "title, display_title, summary, source_url, date_publi, nature", q => q.gte("date_publi", jour)),
    fetchAll("content", "titre_simplifie, titre_original, resume_flash, source_url, institution, date_publication, source_name", q => q.gte("created_at", depuis)),
    // Veille et jour du vote : ni sondage ni commentaire de sondage (loi de 1977, art. 11), y compris dans l'édito.
    silenceSondages() ? Promise.resolve([]) : fetchAll("sondages", "institut, commanditaire, echantillon, date_debut, date_fin, hypothese, resultats, tour", q => q.eq("tour", 1).gte("date_fin", jour)),
    fetchAll("candidate_news", "title, summary, source_url, date, news_type", q => q.gte("date", jour).not("verifie_le", "is", null)),
  ]);
  // Nom lisible d'un ministère (le fil ne porte qu'un identifiant : « ministere-de-l-interieur »).
  const slug = (t: string) => norm(t).replace(/[’']/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  const nomsMinisteres = new Map((await fetchAll("ministries", "name", q => q)).map((m: any) => [slug(m.name), m.name.charAt(0).toUpperCase() + m.name.slice(1)]));
  const titres = new Map<string, string>();
  if (dossiers.length) {
    const { data } = await supabase.from("dossier_display_title").select("dossier_id, display_title").in("dossier_id", dossiers.map((d: any) => String(d.id)));
    for (const t of data || []) titres.set(t.dossier_id, t.display_title);
  }
  const dossier = (d: any): Info => ({
    titre: titres.get(String(d.id)) || d.title, resume: d.status_label || null, url: `${SITE_URL}/lois/?dossier=${d.id}`,
    date: d.latest_step_at, source: "dossier", importance: /promulg|adopt|vot/.test(d.status_code || "") ? 5 : 3, chambre: d.current_chamber,
  });
  const ordreStatut = (s: string) => (/promulg/.test(s) ? 0 : /adopt|voted/.test(s) ? 1 : /public_debate/.test(s) ? 2 : /committee/.test(s) ? 3 : 4);
  const trie = (l: any[]) => [...l].sort((a, b) => ordreStatut(a.status_code || "") - ordreStatut(b.status_code || "") || String(b.latest_step_at).localeCompare(String(a.latest_step_at)));

  const lois = trie(dossiers.filter((d: any) => /promulg|adopt|voted/.test(d.status_code || ""))).map(dossier);
  const parChambre = (ch: string) => ({
    textes: trie(dossiers.filter((d: any) => d.current_chamber === ch && /public_debate|committee/.test(d.status_code || ""))).slice(0, 3).map(dossier),
    votes: scrutins.filter((s: any) => s.chamber === ch).slice(0, 3).map((s: any): Info => ({
      titre: s.title, resume: s.result_label ? `${s.result_label}${s.for_count != null ? ` — ${s.for_count} pour, ${s.against_count} contre` : ""}` : null,
      url: s.source_url, date: s.voted_at, source: "scrutin", importance: 4, chambre: ch,
    })),
    commissions: comptesRendus.filter((c: any) => c.chamber === ch && c.summary).sort((a: any, b: any) => (b.word_count || 0) - (a.word_count || 0)).slice(0, 2)
      .map((c: any): Info => ({ titre: c.title, resume: c.summary, url: c.cr_url, date: c.meeting_date, source: "commission", importance: 3, etiquette: c.commission })),
    nbCommissions: comptesRendus.filter((c: any) => c.chamber === ch).length,
  });
  const executif = [
    ...ministeres.map((m: any): Info => ({ titre: m.title, resume: m.summary, url: m.url, date: m.published_at, source: "ministere", importance: importanceOf(m.news_type), etiquette: nomsMinisteres.get(m.entity_id) || "Gouvernement" })),
  ].filter(i => !ROUTINE.test(i.titre)).sort((a, b) => b.importance - a.importance).slice(0, 4);
  const decretsNotables = decrets.filter((d: any) => d.summary && !ROUTINE.test(d.display_title || d.title)).slice(0, 3)
    .map((d: any): Info => ({ titre: d.display_title || d.title, resume: d.summary, url: d.source_url, date: d.date_publi, source: "decret", importance: 4, etiquette: "Journal officiel" }));
  const actualites = actus.filter((a: any) => a.titre_simplifie || a.titre_original)
    .map((a: any): Info => ({ titre: a.titre_simplifie || a.titre_original, resume: a.resume_flash, url: a.source_url, date: a.date_publication, source: "actu", importance: 3, etiquette: a.institution || a.source_name }));

  // Présidentielle : le dernier sondage de la semaine, hypothèse 1.
  const dernierSondage = [...sondages].sort((a: any, b: any) => String(b.date_fin).localeCompare(String(a.date_fin)) || a.hypothese - b.hypothese)[0];
  const nbSondages = new Set(sondages.map((s: any) => `${s.institut}|${s.date_fin}`)).size;

  return { lois, an: parChambre("AN"), senat: parChambre("SENAT"), executif, decretsNotables, nbDecrets: decrets.length,
    actualites, dernierSondage, nbSondages, candidats,
    // Réservoir pour les centres d'intérêt de chacun.
    // Réservoir des centres d'intérêt : hors textes de loi, déjà dans « Au Parlement ».
    reservoir: [...actualites, ...executif, ...decretsNotables] };
}

/** Édito commun : l'IA gratuite, et en secours (un seul appel par semaine) DeepSeek payant. */
async function edito(s: Awaited<ReturnType<typeof semaine>>): Promise<{ accroche: string; edito: string; a_retenir: string[] } | null> {
  const lignes = [
    ...s.lois.slice(0, 6).map(l => `[Loi] ${l.titre} (${l.resume || ""})`),
    ...[...s.an.textes, ...s.an.votes].map(l => `[Assemblée] ${l.titre}`),
    ...[...s.senat.textes, ...s.senat.votes].map(l => `[Sénat] ${l.titre}`),
    ...s.executif.map(l => `[Exécutif] ${l.titre}`),
    ...s.actualites.slice(0, 18).map(l => `[Actu] ${l.titre}${l.resume ? ` — ${resumeCourt(l.resume, 140)}` : ""}`),
    ...(s.dernierSondage ? [`[Sondage] ${s.dernierSondage.institut} : ${(s.dernierSondage.resultats as any[]).slice(0, 3).map(r => `${r.nom} ${r.pct} %`).join(", ")}`] : []),
  ];
  if (lignes.length < 3) return null;
  const params = {
    model: "deepseek-chat", max_tokens: 3000, responseFormat: "json_object" as const, sansReflexion: true,
    system: `Tu rédiges l'édito d'une lettre d'information civique hebdomadaire, « La semaine politique en 5 minutes », pour un site neutre et non partisan.
À partir UNIQUEMENT des éléments fournis (publiés cette semaine sur le site), écris :
- "accroche" : une phrase-titre de 6 à 12 mots résumant la semaine ;
- "edito" : 70 à 110 mots, clairs et vivants, factuels, sans opinion ni adjectif de jugement, qui relient les faits marquants ;
- "a_retenir" : 3 à 5 points très courts (12 mots max chacun), les faits les plus importants.
N'invente rien. Si un élément est incertain, ne le cite pas.
EXACTITUDE DU STADE : un texte déposé n'est ni examiné ni voté ; un article adopté n'est pas une loi adoptée ; une adoption en première lecture n'est pas une adoption définitive ; une proposition d'un sénateur n'est pas une décision du Sénat. Garde toujours le stade exact, y compris dans les points courts.
Réponds en JSON : {"accroche":"…","edito":"…","a_retenir":["…"]}`,
    messages: [{ role: "user" as const, content: lignes.join("\n") }],
  };
  const lire = (r: any) => { const t = r.content?.[0]?.text ?? ""; const m = t.match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : null; };
  const appel = async (p: typeof params) => {
    try { return await resilientDeepSeek.createMessage(p, { timeoutMs: 90000 }); }
    catch { return await resilientDeepSeek.createMessage(p, { timeoutMs: 90000, payant: true }); }   // un appel ou deux par semaine
  };
  const sources = lignes.join("\n");

  // Deux essais au plus ; un édito qui ne passe pas les contrôles n'est pas envoyé.
  let consigne = "";
  for (let essai = 1; essai <= 3; essai++) {
    let ed: any;
    try { ed = lire(await appel({ ...params, messages: [{ role: "user" as const, content: sources + consigne }] })); }
    catch (e: any) { console.warn(`[Récap] édito impossible : ${e.message}`); return null; }
    if (!ed?.edito) continue;
    const doutes = [...controleMecanique(ed, sources), ...await controleIA(ed, sources, appel)];
    if (!doutes.length) { console.log(`[Récap] édito vérifié (essai ${essai}).`); return ed; }
    console.warn(`[Récap] édito écarté (essai ${essai}) : ${doutes.join(" | ")}`);
    consigne = `\n\nATTENTION : une version précédente contenait des éléments absents des sources (${doutes.join(" ; ")}). Ne les reprends pas ; n'utilise que ce qui figure ci-dessus.`;
  }
  return null;
}

/**
 * Contrôle sans IA : chaque nombre et chaque nom propre de l'édito doit figurer dans
 * les sources de la semaine. Un chiffre ou un nom inventé suffit à écarter l'édito.
 */
const MOTS_COURANTS = new Set(["le", "la", "les", "l", "un", "une", "des", "du", "de", "ce", "cette", "en", "au", "aux", "et", "a", "à", "il", "elle", "ils", "on", "par", "pour", "sur", "dans", "avec", "après", "avant", "face", "côté", "semaine", "assemblée", "sénat", "parlement", "gouvernement", "france", "français", "française", "etat", "état", "république", "loi", "lois", "projet", "proposition", "nationale", "premier", "ministre", "président"]);
function controleMecanique(ed: any, sources: string): string[] {
  const src = norm(sources);
  const texte = [ed.accroche, ed.edito, ...(ed.a_retenir || [])].join(" \n ");
  const doutes: string[] = [];
  for (const n of texte.match(/\d+(?:[.,]\d+)?/g) || []) if (!src.includes(n.replace(",", ".")) && !src.includes(n.replace(".", ","))) doutes.push(`chiffre « ${n} »`);
  // Sigles : acceptés si les initiales d'une suite de mots des sources les forment
  // (« PLFSS » = projet de loi de financement de la sécurité sociale).
  const MOTS_VIDES = new Set(["de", "la", "le", "les", "du", "des", "l", "d", "et", "a", "au", "aux", "en", "pour", "sur"]);
  const motsSrc = src.split(/[^a-z0-9]+/).filter(w => w && !MOTS_VIDES.has(w));
  const initiales = motsSrc.map(w => w[0]).join("");
  const sigleConnu = (sigle: string) => initiales.includes(norm(sigle).replace(/[^a-z]/g, ""));
  // Noms propres : mots à majuscule qui ne commencent pas une phrase.
  for (const m of texte.matchAll(/(?<![.!?:\n]\s)(?<!^)\b([A-ZÉÈÀÂÎÔÛÇ][\p{L}'’-]{2,})/gu)) {
    const mot = norm(m[1]).replace(/^l['’]/, "");
    if (MOTS_COURANTS.has(mot)) continue;
    if (/^[A-Z]{2,7}$/.test(m[1]) && (src.includes(mot) || sigleConnu(m[1]))) continue;
    if (!src.includes(mot.slice(0, Math.max(4, mot.length - 2)))) doutes.push(`nom « ${m[1]} »`);
  }
  return [...new Set(doutes)].slice(0, 8);
}

/** Contrôle par une seconde lecture de l'IA : chaque affirmation doit être appuyée par une source. */
async function controleIA(ed: any, sources: string, appel: (p: any) => Promise<any>): Promise<string[]> {
  try {
    const r = await appel({
      model: "deepseek-chat", max_tokens: 1500, responseFormat: "json_object", sansReflexion: true,
      system: `Tu es vérificateur de faits. On te donne des SOURCES (titres et résumés publiés) et un TEXTE rédigé à partir d'elles.
Liste chaque affirmation du TEXTE qui n'est PAS directement appuyée par les SOURCES (fait ajouté, chiffre, nom, date, causalité ou interprétation absente des sources).
Signale AUSSI tout raccourci qui change le sens : stade législatif inexact (déposé/examiné/adopté/définitif), un article présenté comme la loi entière, l'initiative d'un élu présentée comme celle de l'assemblée.
Ne signale pas les simples reformulations fidèles. Réponds en JSON : {"non_appuyees": ["…"]} (liste vide si tout est appuyé).`,
      messages: [{ role: "user", content: `SOURCES :\n${sources}\n\nTEXTE :\n${ed.accroche}\n${ed.edito}\n${(ed.a_retenir || []).join("\n")}` }],
    });
    const t = r.content?.[0]?.text ?? ""; const m = t.match(/\{[\s\S]*\}/);
    const l = m ? JSON.parse(m[0]).non_appuyees : [];
    // Un signalement n'est retenu que si l'affirmation ne se retrouve vraiment pas dans
    // une ligne des sources (le juge signale parfois des reformulations fidèles).
    const lignesSrc = sources.split("\n").map(x => new Set(norm(x).split(/[^a-z0-9]+/).filter(w => w.length >= 4)));
    const appuyee = (affirmation: string) => {
      const mots = [...new Set(norm(affirmation).split(/[^a-z0-9]+/).filter(w => w.length >= 4))];
      if (!mots.length) return true;
      return lignesSrc.some(ls => mots.filter(w => ls.has(w) || [...ls].some(x => x.startsWith(w.slice(0, 5)))).length / mots.length >= 0.6);
    };
    return (Array.isArray(l) ? l : []).filter((x: string) => !appuyee(String(x))).map((x: string) => `non appuyé : ${String(x).slice(0, 90)}`).slice(0, 5);
  } catch (e: any) {
    // Sans seconde lecture possible, on ne prend pas le risque.
    return [`vérification impossible (${e.message})`];
  }
}

/* ───────────────────────── E-mail ───────────────────────── */

const fmtJour = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" });

/** Anti-doublon de l'e-mail en cours (composer) : un même fait ne paraît qu'une fois, toutes rubriques confondues. */
let NOUVEAU: ReturnType<typeof antiDoublon> = antiDoublon();

/**
 * Une ligne d'e-mail, sauf si l'éditeur l'a retirée ou si le fait est déjà plus haut ; en relecture,
 * avec « Retirer de l'envoi ». `mode` : « libre » pour les votes (deux élus, un même scrutin),
 * « repere » pour une ligne toujours montrée mais qui écarte ses doublons plus bas.
 */
function ligneR(o: Parameters<typeof ligne>[0], mode: "unique" | "libre" | "repere" = "unique", fait?: string | null): string {
  if (EXCLUES.has(cleTitre(o.titre))) return "";
  if (mode !== "libre" && !NOUVEAU(o.titre, o.url, fait) && mode === "unique") return "";
  if (RELECTURE) return ligne({ ...o, libelleRetour: "Retirer de l'envoi",
    retour: `${SITE_URL}/admin/recap/?s=${SAMEDI}&k=${cleTitre(o.titre)}&t=${encodeURIComponent(o.titre.slice(0, 110))}` });
  return ligne(o);
}

/** L'édito, phrase par phrase : une phrase fausse est retirée sans emporter les autres. */
const phrases = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-ZÀÂÇÉÈÊËÎÏÔÛÙÜŸŒ«"0-9])/).filter(Boolean);

function composer(commun: Awaited<ReturnType<typeof semaine>>, ed: Awaited<ReturnType<typeof edito>>, perso: {
  prenom: string; votes: any[]; suivis: any[]; local: Info[]; sujets: (Info & { domaine: string })[]; lieu: string | null; demo: boolean; jeton: string | null;
  textes: any[]; videos: Info[]; faits: Map<string, string>; formule?: Formule;
}, debut: Date, fin: Date) {
  const formule: Formule = perso.formule || "pro";
  const blocs: string[] = [];
  NOUVEAU = antiDoublon();
  const mots = (s: string) => s.split(/\s+/).length;
  let lecture = 0;
  // « Pas intéressant » : un clic depuis l'e-mail, enregistré avec le jeton personnel du membre.
  const retour = (cat: string, entite: string | null | undefined, titre: string) => perso.jeton
    ? `${SITE_URL}/retour/?j=${perso.jeton}&c=${cat}&e=${encodeURIComponent(String(entite || "").slice(0, 80))}&t=${encodeURIComponent(titre.slice(0, 110))}` : null;
  const lignes = (l: Info[], couleur: string, cat?: string, entiteDe?: (i: Info) => string | null) => { const vus = new Set<string>(); const h = l.filter(i => { const k = norm(i.titre).slice(0, 70); return !vus.has(k) && !!vus.add(k); }).map(i => ligneR({ titre: resumeCourt(i.titre, 115), url: i.url, resume: resumeCourt(i.resume, 170), etiquette: i.etiquette, couleur, retour: cat ? retour(cat, entiteDe?.(i), i.titre) : null })).join(""); lecture += mots(h.replace(/<[^>]+>/g, " ")); return h; };

  if (perso.demo) blocs.push(`<div style="margin-top:20px;padding:12px 14px;border-radius:12px;background:#fef3c7;font-size:12px;color:#92400e">Envoi de test : profil de démonstration (Paris, économie, sécurité, santé). Renseignez votre profil pour un récap à votre mesure.</div>`);

  // L'essentiel
  if (!ed) {
    // Pas d'édito vérifié cette semaine : l'essentiel en titres sourcés, sans rédaction.
    const essentiels = [...commun.lois, ...commun.an.votes, ...commun.senat.votes, ...commun.actualites].slice(0, 5);
    if (essentiels.length) blocs.push(`<div style="margin-top:26px"><div style="font-size:11px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:#7c3aed">L'essentiel</div>
      <div style="margin-top:10px;padding:16px 18px;border-radius:16px;background:#f5f3ff">${essentiels.map(e => bloc(`<div style="font-size:14px;line-height:1.5;color:${COULEURS.encre};padding:4px 0">▸ ${H(e.url ? `<a href="${esc(e.url)}" style="color:${COULEURS.encre};text-decoration:none">${esc(e.titre)}</a>` : esc(e.titre))}</div>`)).join("")}</div></div>`);
  }
  if (ed) {
    lecture += mots(ed.edito);
    blocs.push(bloc(`<div style="margin-top:26px">
      <div style="font-size:11px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:#7c3aed">L'essentiel</div>
      <div style="font-size:22px;line-height:1.25;font-weight:800;color:${COULEURS.encre};margin-top:8px">${H(esc(ed.accroche))}</div>
      <div style="font-size:15px;line-height:1.65;color:#334155;margin-top:10px">${phrases(ed.edito).map(p => T(`${esc(p)} `)).join("")}</div>
      ${RELECTURE ? `<div style="margin-top:8px;font-size:12px"><a href="${SITE_URL}/admin/recap/?s=${SAMEDI}&k=__edito__&t=${encodeURIComponent("Édito : " + ed.accroche)}" style="color:#b91c1c">Retirer cet édito (remplacé par la liste des titres sourcés)</a></div>` : ""}
      ${ed.a_retenir?.length ? `<div style="margin-top:16px;padding:16px 18px;border-radius:16px;background:#f5f3ff">
        <div style="font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#6d28d9;margin-bottom:6px">À retenir</div>
        ${ed.a_retenir.slice(0, 5).map(p => T(`<div style="font-size:14px;line-height:1.5;color:${COULEURS.encre};padding:4px 0">▸ ${esc(p)}</div>`)).join("")}
      </div>` : ""}
    </div>`));
  }

  // Pour vous
  const perso_: string[] = [];
  if (perso.textes.length) perso_.push(rubrique("📜", "Les textes qui vous concernent", "#7c3aed", perso.textes.slice(0, 5).map(t => {
    const r = t.donnees?.resultat;
    const res = r && r.pour != null ? `${r.adopte ? "Adopté" : "Rejeté"} — ${r.pour} pour, ${r.contre} contre, ${r.abstention} abstentions` : null;
    return ligneR({ titre: t.title, url: t.url, resume: [t.detail, res].filter(Boolean).join(" · ") || null, etiquette: t.domain, couleur: "#7c3aed", retour: retour("textes", t.domain, t.title) }, "repere");
  }).join("")));
  if (perso.votes.length) perso_.push(rubrique("🗳️", "Vos élus ont voté", "#4f46e5", perso.votes.slice(0, 6).map(v =>
    ligneR({ titre: v.detail || v.title, url: v.url, resume: v.detail ? v.title : null, etiquette: v.position ? `Vote : ${v.position}` : null,
      couleur: v.position === "POUR" ? "#059669" : v.position === "CONTRE" ? "#e11d48" : "#d97706" }, "libre")).join("")));
  if (perso.suivis.length) perso_.push(rubrique("⭐", "Ce que vous suivez", "#d97706", perso.suivis.slice(0, 7).map(s =>
    ligneR({ titre: s.title, url: s.url, resume: resumeCourt(s.detail, 150), etiquette: s.domain, couleur: "#b45309", retour: retour("suivis", s.domain, s.title) }, "unique", perso.faits.get(String(s.id)))).join("")));
  if (perso.videos.length) perso_.push(rubrique("📺", "À la télé et en débat", "#0f766e", lignes(perso.videos, "#0f766e", "tele", i => String(i.etiquette || "").split(" · ")[0]),
    "Les passages de la semaine des personnalités que vous suivez — résumés rédigés par IA à partir de ce qui y est dit (chiffres vérifiés contre la transcription)."));
  if (perso.local.length) perso_.push(rubrique("📍", perso.lieu ? `Près de chez vous · ${perso.lieu}` : "Près de chez vous", "#e11d48", lignes(perso.local, "#e11d48", "local", () => perso.lieu)));
  if (perso.sujets.length) perso_.push(rubrique("🎯", "Vos sujets", "#0891b2", perso.sujets.map(i =>
    ligneR({ titre: i.titre, url: i.url, resume: resumeCourt(i.resume, 150), etiquette: labelDomaine(i.domaine), couleur: "#0e7490", retour: retour("sujets", i.domaine, i.titre) })).join("")));
  if (perso_.length) blocs.push(`<div style="margin-top:34px;font-family:'Staatliches',Impact,'Arial Narrow Bold',sans-serif;font-size:26px;text-transform:uppercase;color:${COULEURS.encre}">Pour vous</div>`, ...perso_);

  // Au Parlement
  const parlement: string[] = [];
  if (commun.lois.length) parlement.push(rubrique("📜", "Textes adoptés", "#059669", lignes(commun.lois.slice(0, 4), "#059669")));
  for (const [ch, nom, couleur] of [["an", "Assemblée nationale", "#2563eb"], ["senat", "Sénat", "#dc2626"]] as const) {
    const c = commun[ch];
    const contenu = lignes([...c.votes, ...c.textes, ...c.commissions].slice(0, 4), couleur);
    if (contenu) parlement.push(rubrique(ch === "an" ? "🏛️" : "⚖️", nom, couleur, contenu, c.nbCommissions ? `${c.nbCommissions} réunion${c.nbCommissions > 1 ? "s" : ""} de commission analysée${c.nbCommissions > 1 ? "s" : ""} cette semaine` : undefined));
  }
  if (parlement.length) blocs.push(`<div style="margin-top:34px;font-family:'Staatliches',Impact,'Arial Narrow Bold',sans-serif;font-size:26px;text-transform:uppercase;color:${COULEURS.encre}">Au Parlement</div>`, ...parlement);

  // Exécutif
  const exe = [...commun.executif, ...commun.decretsNotables].slice(0, 5);
  if (exe.length) blocs.push(rubrique("🏢", "Gouvernement et Journal officiel", "#7c3aed", lignes(exe, "#7c3aed"),
    commun.nbDecrets ? `${commun.nbDecrets} décret${commun.nbDecrets > 1 ? "s" : ""} publié${commun.nbDecrets > 1 ? "s" : ""} au Journal officiel cette semaine` : undefined));

  // Présidentielle
  if (commun.dernierSondage) {
    const r = (commun.dernierSondage.resultats as any[]).slice(0, 4);
    const max = Math.max(...r.map(x => x.pct));
    const barres = r.map(x => `<tr><td style="width:120px;font-size:13px;font-weight:700;color:${COULEURS.encre};padding:4px 0">${esc(x.nom)}</td>
      <td style="padding:4px 8px"><div style="height:10px;border-radius:6px;background:#e2e8f0"><div style="height:10px;border-radius:6px;background:#4f46e5;width:${Math.round((x.pct / max) * 100)}%"></div></div></td>
      <td style="width:48px;text-align:right;font-size:13px;font-weight:800;color:${COULEURS.encre}">${String(x.pct).replace(".", ",")} %</td></tr>`).join("");
    blocs.push(rubrique("📊", "Présidentielle 2027", "#4f46e5", `<div style="padding:12px 0">
      <div style="font-size:13px;color:${COULEURS.doux};margin-bottom:8px">Dernier sondage : <strong style="color:${COULEURS.encre}">${esc(commun.dernierSondage.institut)}</strong>${commun.dernierSondage.commanditaire && commun.dernierSondage.commanditaire !== "—" ? ` pour ${esc(commun.dernierSondage.commanditaire)}` : ""}${commun.nbSondages > 1 ? ` — ${commun.nbSondages} sondages publiés cette semaine` : ""}</div>
      <table role="presentation" width="100%">${barres}</table>
      <div style="margin-top:6px;font-size:11px;color:${COULEURS.doux}">${commun.dernierSondage.echantillon ? `${Number(commun.dernierSondage.echantillon).toLocaleString("fr-FR")} personnes interrogées, ` : ""}${commun.dernierSondage.date_debut ? `du ${new Date(commun.dernierSondage.date_debut + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "long" })} ` : ""}au ${new Date(commun.dernierSondage.date_fin + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}. Notice consultable auprès de la Commission des sondages. Un sondage n'est pas une prédiction.</div>
      <div style="margin-top:8px"><a href="${SITE_URL}/presidentielles-2027/#sondages" style="font-size:12px;font-weight:800;color:#4f46e5;text-decoration:none">Tous les sondages et leur moyenne →</a></div>
    </div>`));
  }

  // Le fil de la semaine (si la place le permet)
  if (commun.actualites.length && lecture < 650) blocs.push(rubrique("📰", "Aussi cette semaine", "#475569", lignes(commun.actualites.slice(0, 4), "#475569")));

  // Compte gratuit : ce que Premium ajoute (seulement ce qui existe vraiment).
  if (formule === "gratuit") blocs.push(`<div style="margin-top:30px;padding:18px 20px;border-radius:16px;background:#fff7ed;border:1px solid #fed7aa">
      <div style="font-size:11px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:#c2410c">Avec Premium</div>
      <div style="font-size:14px;line-height:1.6;color:${COULEURS.encre};margin-top:8px">▸ Une alerte à chaque vote des élus que vous suivez, sans limite d'élus<br>▸ Chaque loi expliquée mesure par mesure, avec l'analyse des votes<br>▸ Le budget de votre commune et de vos collectivités</div>
      <div style="margin-top:12px">${bouton("Essayer Premium 7 jours gratuits", `${SITE_URL}/premium/?via=brief`, "#ea580c")}</div>
      <div style="font-size:12px;color:${COULEURS.doux};margin-top:6px">Puis 3,99 € par mois, sans engagement. Rien n'est prélevé pendant l'essai.</div>
    </div>`);

  const minutes = Math.max(3, Math.min(6, Math.round(lecture / 200)));
  const desabo = perso.jeton ? `${SITE_URL}/desabonnement/?t=${perso.jeton}` : `${SITE_URL}/dashboard#preferences`;
  const html = gabarit({
    preheader: ed?.accroche || "Ce qu'il faut retenir de la semaine politique.",
    surtitre: `Semaine du ${fmtJour(debut)} au ${fmtJour(fin)}`,
    titre: formule === "gratuit" ? "Mon brief <span style=\"color:#a78bfa\">politique</span>" : "La semaine politique <span style=\"color:#a78bfa\">en 5 minutes</span>",
    sousTitre: `${perso.prenom ? `Bonjour ${esc(perso.prenom)} — ` : ""}lecture : ${minutes} min · sélectionné pour vous d'après votre profil.`,
    corps: blocs.join("") + bouton("Ouvrir mon espace", `${SITE_URL}/dashboard`, "#7c3aed"),
    pied: `${formule === "gratuit" ? "Vous recevez ce brief car vous l'avez demandé en créant votre compte gratuit" : `Vous recevez ce récap car vous êtes membre ${formule === "pro" ? "Pro" : "Premium"}`} de La Politique C'est Simple.<br>
      <a href="${SITE_URL}/dashboard#preferences" style="color:#64748b">Personnaliser mes alertes</a> · <a href="${desabo}" style="color:#64748b">Ne plus recevoir le récap</a>`,
  });
  return { html, desabo, minutes };
}

/* ───────────────────────── Passage ───────────────────────── */

/** Description de vidéo sans la réclame de la chaîne (liens, « Participez à… », « Abonnez-vous »). */
function descriptionUtile(d: string | null): string {
  return String(d || "").split(/\n+/)
    .filter(l => !/https?:\/\/|www\.|^\s*(participez|abonnez|suivez|rejoignez|soutenez|faites un don|retrouvez)/i.test(l))
    .join(" ").trim();
}

/** Part des mots significatifs communs à deux titres (0 à 1). */
function motsCommuns(a: string, b: string): number {
  const mots = (t: string) => new Set(norm(t).replace(/^en direct\W*/, "").split(/[^a-z0-9]+/).filter(m => m.length > 3));
  const x = mots(a), y = mots(b);
  if (!x.size || !y.size) return 0;
  return [...x].filter(m => y.has(m)).length / Math.min(x.size, y.size);
}

async function main() {
  const heureParis = Number(new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Paris" }));
  if (!TEST && !APERCU && !FORCE && !RELECTURE && (heureParis < 8 || heureParis > 12)) { console.log(`[Récap] Il est ${heureParis} h à Paris : envoi entre 8 h et 12 h seulement.`); return; }

  const fin = new Date(); const debut = new Date(fin.getTime() - 7 * JOUR);
  // Le samedi d'envoi : aujourd'hui, ou le lendemain pour la relecture du vendredi.
  const samedi = new Date(fin.getTime() + ((6 - fin.getUTCDay() + 7) % 7) * JOUR).toISOString().slice(0, 10);
  SAMEDI = samedi;
  EXCLUES = new Set(((await supabase.from("recap_exclusions").select("cle").eq("semaine", samedi)).data || []).map((r: any) => r.cle));

  // Destinataires : membres Pro (ou le membre de test).
  let ids: string[];
  const formules = new Map<string, Formule>();
  if (RELECTURE) {
    ids = ((await supabase.from("administrateurs").select("user_id")).data || []).map((a: any) => a.user_id);
  } else if (TEST) {
    let trouve: string | null = null;
    for (let page = 1; page <= 20 && !trouve; page++) {
      const { data: u } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
      const membres = (u?.users || []) as { id: string; email?: string }[];
      trouve = membres.find(x => (x.email || "").toLowerCase() === TEST.toLowerCase())?.id ?? null;
      if (!u || u.users.length < 1000) break;
    }
    if (!trouve) throw new Error(`Aucun compte pour ${TEST}`);
    ids = [trouve];
    const t = (await supabase.from("profiles").select("subscription_tier").eq("id", trouve).maybeSingle()).data?.subscription_tier;
    formules.set(trouve, arg("formule") as Formule || (t === "pro" ? "pro" : t === "elite" ? "premium" : "gratuit"));
  } else {
    const payants = await fetchAll("profiles", "id, subscription_tier", q => q.in("subscription_tier", ["pro", "elite"]));
    for (const p of payants) formules.set(p.id, p.subscription_tier === "pro" ? "pro" : "premium");
    // Comptes gratuits : seulement ceux qui ont coché « Recevoir mon brief » (consentement explicite).
    const consentis = (await fetchAll("user_preferences", "user_id", q => q.not("brief_consenti_le", "is", null))).map((p: any) => p.user_id);
    if (consentis.length) {
      const gratuits = await fetchAll("profiles", "id, subscription_tier", q => q.in("id", consentis));
      for (const p of gratuits) if (!formules.has(p.id) && !["pro", "elite"].includes(p.subscription_tier)) formules.set(p.id, "gratuit");
    }
    ids = [...formules.keys()];
  }
  const prefs = new Map((await fetchAll("user_preferences", "user_id, interests, region, department, city, age_range, profession, perimetre, recap_hebdo, jeton_desabo, consentement_suivis", q => q.in("user_id", ids))).map((p: any) => [p.user_id, p]));
  const deja = TEST || APERCU || RELECTURE ? new Set<string>() : new Set((await fetchAll("recaps_envoyes", "user_id", q => q.eq("semaine", samedi))).map((r: any) => r.user_id));
  const destinataires = RELECTURE ? ids : ids.filter(id => (prefs.get(id)?.recap_hebdo ?? true) && !deja.has(id));
  const nb = (f: Formule) => [...formules.values()].filter(x => x === f).length;
  console.log(`[Récap] ${destinataires.length} destinataire(s) (${ids.length} inscrit(s) : ${nb("pro")} Pro, ${nb("premium")} Premium, ${nb("gratuit")} gratuit(s) ; ${deja.size} déjà servi(s)).`);
  if (!destinataires.length) return;

  const commun = await semaine(debut.toISOString());
  console.log(`[Récap] Semaine : ${commun.lois.length} texte(s) adopté(s), ${commun.actualites.length} actu(s), ${commun.executif.length} info(s) exécutif, ${commun.nbSondages} sondage(s).`);
  // Édito : celui validé à la relecture du vendredi s'il existe (le même texte part samedi),
  // sauf s'il a été retiré ; sinon rédigé et vérifié maintenant.
  let ed: Awaited<ReturnType<typeof edito>> = null;
  if (!EXCLUES.has("__edito__")) {
    const fige = RELECTURE ? null : (await supabase.from("recap_editos").select("contenu").eq("semaine", samedi).maybeSingle()).data?.contenu;
    ed = fige || await edito(commun);
    if (RELECTURE && ed && !simulation) await supabase.from("recap_editos").upsert({ semaine: samedi, contenu: ed }, { onConflict: "semaine" });
  }
  const adresses = await adressesDesMembres(destinataires);
  const { data: profils } = await supabase.from("profiles").select("id, display_name").in("id", destinataires);
  const prenom = new Map((profils || []).map((p: any) => [p.id, (p.display_name || "").split(" ")[0]]));

  // Vidéos et débats de la semaine (candidats), chargés une fois.
  const videosSemaine = await fetchAll("candidate_videos", "candidate_id, title, url, description, published_at, resume_ia", q => q.gte("published_at", debut.toISOString()));
  const debats = await fetchAll("candidate_debates", "candidate_id, title, url, broadcaster, kind, date, a_venir, resume_ia", q => q.gte("date", debut.toISOString().slice(0, 10)).eq("a_venir", false));

  // Fil local de la semaine, chargé une fois.
  const fil = await fetchAll("entity_feed", "entity_type, entity_id, title, summary, url, published_at, news_type, place, place_scope",
    q => q.in("entity_type", ["commune", "department", "region"]).gte("published_at", debut.toISOString()));

  let envoyes = 0;
  for (const id of destinataires) {
    let p = prefs.get(id); let demo = false;
    if ((TEST || RELECTURE) && !p?.city && !p?.department && !(p?.interests || []).length) {
      p = { ...p, city: "Paris", department: "75", interests: ["economie", "securite", "sante"], perimetre: "departement" }; demo = true;
    }
    const loc = await resolveLocation(p?.city || null, p?.department || null);
    const interets = withImplied(p?.interests || [], p?.profession || null, p?.age_range || null);
    const { data: notifs } = await supabase.from("user_notifications").select("id, type, categorie, title, detail, position, domain, url, importance, emailed_at, donnees, dedup_key")
      .eq("user_id", id).gte("created_at", debut.toISOString()).order("importance", { ascending: false }).limit(200);
    const cat = (n: any) => n.categorie || (n.position || n.type === "vote" ? "votes" : n.type === "local" ? "local" : n.type === "loi" ? "lois" : "suivis");
    const votes = (notifs || []).filter(n => cat(n) === "votes");
    // « Pas intéressant » (60 derniers jours) : deux clics sur une même source la font
    // taire (suivis : seuls ses faits majeurs passent encore).
    const { data: retours } = await supabase.from("retours_mails").select("categorie, entite").eq("user_id", id)
      .gte("cree_le", new Date(Date.now() - 60 * 864e5).toISOString());
    const refus = (c: string, e: string | null | undefined) => (retours || []).filter(r => r.categorie === c && norm(r.entite || "") === norm(e || "")).length >= 2;
    // Suivis : le plus important seulement — deux informations au plus par personnalité ou
    // organisation suivie, les plus importantes, sans doublon d'un même fait.
    const SIGNAL = /(annonce|programme|candidat|plainte|mis en examen|condamn|enqu[eê]te|d[ée]mission|propos|r[ée]v[ée]l|d[ée]bat|vote|loi|r[ée]forme|budget|sondage)/i;
    const parEntite = new Map<string, any[]>();
    // Hors suivis : les sondages (rubrique Présidentielle), les actes de routine
    // (nominations de sous-préfets, désignation d'un rapporteur en commission).
    const ROUTINE_SUIVI = /^(nomination|titularisation|d[ée]l[ée]gation|cessation|admission|promotion|d[ée]tachement|r[ée]int[ée]gration|d[ée]signation)\b|portant nomination/i;
    for (const n of (notifs || []).filter(n => cat(n) === "suivis" && n.type !== "sondage" && !ROUTINE_SUIVI.test(String(n.title || "").trim())
      && (n.importance ?? 3) >= (refus("suivis", n.domain) ? 5 : /^suivi_(parti|candidat)$/.test(n.type) ? 4 : 3))) {
      const k = n.domain || "?"; const l = parEntite.get(k) || [];
      if (l.some(x => norm(x.title).slice(0, 45) === norm(n.title).slice(0, 45))) continue;
      l.push(n); parEntite.set(k, l);
    }
    // Même fait raconté deux fois (titres différents, ou par deux suivis : un candidat et son parti) : un seul.
    const faits = await faitsDesAlertes(notifs || []);
    const dejaFait = new Set<string>();
    for (const [k, l] of parEntite) parEntite.set(k, l.filter(n => { const f = faits.get(String(n.id)); if (!f) return true; const c = norm(f); if (dejaFait.has(c)) return false; dejaFait.add(c); return true; }));
    const suivis = [...parEntite.values()].flatMap(l => l
      .sort((a, b) => (b.importance ?? 3) + Number(SIGNAL.test(b.title)) - ((a.importance ?? 3) + Number(SIGNAL.test(a.title))))
      .slice(0, 3)).slice(0, 7);
    const textesSemaine = (notifs || []).filter(n => cat(n) === "textes");

    // Passages télé et débats des candidats suivis, sur la semaine.
    // Accord explicite requis pour exploiter un suivi de candidat (RGPD, art. 9).
    const { data: sesCandidats } = p?.consentement_suivis
      ? await supabase.from("user_suivis").select("ref, label").eq("user_id", id).eq("kind", "candidat")
      : { data: [] as any[] };
    const refs = new Map((sesCandidats || []).map((c: any) => [String(c.ref), c.label]));
    const videos: Info[] = [
      ...debats.filter((d: any) => refs.has(String(d.candidate_id))).map((d: any): Info => ({
        titre: d.title, resume: d.resume_ia || null, url: d.url, date: d.date, source: "debat", importance: 4,
        etiquette: `${refs.get(String(d.candidate_id))} · ${d.broadcaster || d.kind || "débat"} · ${new Date(d.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}` })),
      ...videosSemaine.filter((v: any) => refs.has(String(v.candidate_id))).map((v: any): Info => ({
        titre: v.title, resume: v.resume_ia || resumeCourt(descriptionUtile(v.description), 150) || null, url: v.url, date: v.published_at, source: "video", importance: 3,
        etiquette: `${refs.get(String(v.candidate_id))} · ${new Date(v.published_at).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}` })),
    ].sort((a, b) => b.importance - a.importance || String(b.date).localeCompare(String(a.date)))
      // Même émission publiée deux fois (« EN DIRECT | … » puis la rediffusion) : une seule.
      .filter((v, i, l) => !l.slice(0, i).some(w => motsCommuns(w.titre, v.titre) >= 0.6))
      .filter(v => !refus("tele", String(v.etiquette || "").split(" · ")[0])).slice(0, 4);

    // Territoire : sa commune d'abord, puis son département (ou sa région), selon son périmètre.
    const perimetre = p?.perimetre || "departement";
    const local: Info[] = perimetre === "national" || refus("local", p?.city) ? [] : fil.filter((f: any) =>
      (f.entity_type === "commune" && String(f.entity_id) === loc.communeCode)
      || (perimetre !== "commune" && f.entity_type === "department" && String(f.entity_id) === loc.deptCode && f.place_scope !== "commune")
      || (perimetre === "region" && f.entity_type === "region" && String(f.entity_id) === loc.regionCode))
      .sort((a: any, b: any) => Number(b.entity_type === "commune") - Number(a.entity_type === "commune") || importanceOf(b.news_type) - importanceOf(a.news_type))
      .slice(0, 4).map((f: any) => ({ titre: f.title, resume: f.summary, url: f.url, date: f.published_at, source: "local", importance: 3, etiquette: f.place || null }));

    // Centres d'intérêt : ce que la semaine a produit sur ses sujets.
    const vus = new Set<string>();
    const sujets = commun.reservoir.map(i => ({ ...i, domaines: matchDomains(`${i.titre} ${i.resume || ""}`).filter(d => interets.includes(d) && !refus("sujets", d)) }))
      .filter(i => i.domaines.length && !vus.has(norm(i.titre)) && vus.add(norm(i.titre)))
      .sort((a, b) => b.importance - a.importance).slice(0, 4).map(i => ({ ...i, domaine: i.domaines[0] }));

    const { html, desabo, minutes } = composer(commun, ed, {
      prenom: prenom.get(id) || "", votes, suivis, local, sujets, lieu: p?.city || null, demo, jeton: p?.jeton_desabo || null,
      textes: textesSemaine, videos, faits, formule: formules.get(id) || "pro",
    }, debut, fin);

    if (APERCU) {
      const fs = await import("node:fs"); fs.writeFileSync(APERCU, html); console.log(`[Récap] Aperçu écrit : ${APERCU} (${minutes} min de lecture).`); return;
    }
    const adresse = adresses.get(id);
    if (!adresse) continue;
    const sujet = RELECTURE ? `[Relecture] Récap de samedi : retirez ce qui ne doit pas partir${ed?.accroche ? ` — ${ed.accroche}` : ""}`
      : formules.get(id) === "gratuit" ? `Mon brief politique : ${ed?.accroche || `la semaine du ${fmtJour(debut)} au ${fmtJour(fin)}`}`
      : ed?.accroche ? `La semaine politique en 5 min : ${ed.accroche}` : `La semaine politique en 5 minutes — ${fmtJour(fin)}`;
    if (await envoyerMail(adresse, sujet.slice(0, 140), html, { desabo })) {
      envoyes++;
      if (!TEST && !RELECTURE && !simulation) {
        await supabase.from("recaps_envoyes").upsert({ user_id: id, semaine: samedi, nb_items: votes.length + suivis.length + local.length + sujets.length }, { onConflict: "user_id,semaine" });
        // Les alertes au rythme « hebdo » sont servies par ce récap : elles ne repartiront pas seules.
        // Sauf les veilles par sujet, qui ont leur propre rythme (send-notification-emails).
        const enAttente = (notifs || []).filter(n => !n.emailed_at && n.categorie !== "veille").map(n => n.id);
        if (enAttente.length) await supabase.from("user_notifications").update({ emailed_at: new Date().toISOString() }).in("id", enAttente);
      }
    }
    await new Promise(r => setTimeout(r, 600));
  }
  console.log(`[Récap] ${envoyes} récap(s) envoyé(s)${simulation ? " — SIMULATION" : ""}.`);
}

main().catch(e => { console.error(e); process.exitCode = 1; });
