import "dotenv/config";
import { supabase } from "../../config/supabase.js";
import { adressesDesMembres } from "../../lib/mail.js";

/**
 * Relecture des e-mails envoyés aux membres Pro (08/12/2026, demande d'Hippolyte : « un agent qui surveille les
 * e-mails envoyés au Pro, vérifie leur véracité et surtout prend du recul : est-ce vraiment intéressant, est-ce que
 * ça apporte assez de valeur ajoutée par rapport à ce que veut l'utilisateur ? »).
 *
 * Chaque matin : relit chez Resend les e-mails partis ces dernières 24 h, garde ceux envoyés à un membre Pro, et
 * confie le dossier à Edgar (rédacteur en chef, `claude:redacteur`) : véracité fait par fait, intérêt pour CE membre
 * (son profil et ce qu'il a coché), valeur ajoutée, et propositions concrètes d'amélioration. 0 € (Claude d'Hippolyte).
 *
 * Vie privée : aucune adresse e-mail ne sort de ce script ; chaque membre devient « Membre A, B… » avec son profil
 * (profession, secteur, territoire, centres d'intérêt, rubriques et rythmes choisis).
 *
 *   npx tsx src/scripts/agents/relecture-emails-pro.ts [--heures=24] [--sec]
 */
const SEC = process.argv.includes("--sec");
// Vendredi 17 h 30 (02/01/2027) : passage de plus, sur le seul récap de samedi, pour corriger AVANT l'envoi de 8 h.
const VENDREDI_SOIR = new Date().getUTCDay() === 5 && new Date().getUTCHours() >= 15;
const HEURES = Number(process.argv.find(a => a.startsWith("--heures="))?.split("=")[1] ?? (VENDREDI_SOIR ? 3 : 24));
const RESEND = process.env.RESEND_API_KEY;
const EDGAR = "claude:redacteur";
const MAX_MAILS = 25, MAX_CARACTERES = 6000;

type MailListe = { id: string; to: string[] | string; subject: string; created_at: string; last_event?: string };

async function resend<T>(chemin: string): Promise<T> {
  for (let essai = 1; essai <= 3; essai++) {
    const r = await fetch(`https://api.resend.com${chemin}`, { headers: { Authorization: `Bearer ${RESEND}` }, signal: AbortSignal.timeout(20000) });
    if (r.ok) return r.json() as Promise<T>;
    if (r.status !== 429 && r.status < 500) throw new Error(`Resend ${chemin} : HTTP ${r.status}`);
    await new Promise(res => setTimeout(res, 1500 * essai));
  }
  throw new Error(`Resend ${chemin} : échec après 3 essais`);
}

/** Texte lisible d'un e-mail HTML (on garde les liens, ils servent à vérifier les sources). */
const texteDe = (html: string) => html
  .replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<head[\s\S]*?<\/head>/gi, "")
  .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, h, t) => `${t.replace(/<[^>]+>/g, "").trim()} [${h}]`)
  .replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)[^>]*>/gi, "\n").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "’").replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

async function main() {
  if (!RESEND) throw new Error("RESEND_API_KEY absente");
  const depuis = Date.now() - HEURES * 3600e3;

  // 1) Les membres Pro et leur adresse (qui ne quitte jamais ce script).
  const { data: pros, error } = await supabase.from("profiles").select("id").eq("subscription_tier", "pro");
  if (error) throw error;
  const adresses = await adressesDesMembres((pros ?? []).map(p => p.id));
  const parAdresse = new Map([...adresses].map(([id, mail]) => [mail.toLowerCase(), id]));

  // 2) Les e-mails partis ces dernières heures (liste paginée, du plus récent au plus ancien).
  const recents: MailListe[] = [];
  for (let apres = "", page = 0; page < 20; page++) {
    const r = await resend<{ data: MailListe[]; has_more?: boolean }>(`/emails?limit=100${apres ? `&after=${apres}` : ""}`);
    const lot = r.data ?? [];
    for (const m of lot) if (Date.parse(m.created_at) >= depuis) recents.push(m);
    if (!r.has_more || !lot.length || Date.parse(lot[lot.length - 1].created_at) < depuis) break;
    apres = lot[lot.length - 1].id;
  }
  // Seulement le CONTENU envoyé aux membres : ni les e-mails internes (contact, revue des élus, idées de post,
  // QG), ni les e-mails de service (connexion, essai, paiement, confirmation, rappels d'abonnement).
  const HORS_CONTENU = /^\[contact|revue des élus|idées? de post|bilan du matin|qg|lien de connexion|connectez-vous|essai .*(activé|se termine|fin)|bienvenue|confirm|réinitialis|mot de passe|abonnement|paiement|facture|reçu|parrainage|résili/i;
  const versPro = recents.filter(m => !HORS_CONTENU.test(m.subject ?? "") && (Array.isArray(m.to) ? m.to : [m.to]).some(t => parAdresse.has(String(t).toLowerCase())));
  console.log(`${recents.length} e-mail(s) en ${HEURES} h, dont ${versPro.length} vers un membre Pro.`);
  if (!versPro.length) return;

  // 3) Profil de chaque destinataire (sans adresse) : ce qu'il a demandé à recevoir.
  const ids = [...new Set(versPro.flatMap(m => (Array.isArray(m.to) ? m.to : [m.to]).map(t => parAdresse.get(String(t).toLowerCase())).filter(Boolean) as string[]))];
  const { data: prefs } = await supabase.from("user_preferences")
    .select("user_id, profession, secteur, age_range, city, department, region, perimetre, interests, abonnements_pro, rythmes, logement, enfants")
    .in("user_id", ids);
  const alias = new Map(ids.map((id, i) => [id, `Membre ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? i : ""}`]));
  const profils = ids.map(id => {
    const { user_id, ...p } = (prefs ?? []).find(x => x.user_id === id) ?? ({ user_id: id } as any);
    return { membre: alias.get(id), ...p };
  });

  // 4) Contenu de chaque e-mail (25 au plus, les plus récents).
  const dossier = [];
  for (const m of versPro.slice(0, MAX_MAILS)) {
    const detail = await resend<{ html?: string; text?: string; subject: string; created_at: string; last_event?: string }>(`/emails/${m.id}`);
    const texte = (detail.text?.trim() || texteDe(detail.html ?? "")).slice(0, MAX_CARACTERES);
    const pour = (Array.isArray(m.to) ? m.to : [m.to]).map(t => alias.get(parAdresse.get(String(t).toLowerCase()) ?? "")).filter(Boolean);
    dossier.push({ envoye_le: m.created_at, pour, objet: detail.subject, statut: detail.last_event ?? m.last_event ?? null, texte });
    await new Promise(res => setTimeout(res, 600));   // Resend : 2 requêtes/s
  }
  if (SEC) { console.log(JSON.stringify({ profils, dossier: dossier.map(d => ({ ...d, texte: d.texte.slice(0, 300) + "…" })) }, null, 1)); return; }

  const consigne = `Relecture critique des ${dossier.length} e-mail(s) envoyés aux membres Pro ces dernières ${HEURES} h (dossier et profils dans parametres : aucune adresse, chaque membre est « Membre A, B… »). Tu es le rédacteur en chef exigeant d'un service PAYANT (24,99 €/mois) : prends du recul.
Pour CHAQUE e-mail :
1. VÉRACITÉ : vérifie chaque fait, chiffre, date, nom, vote et statut de texte contre la source officielle (lien de l'e-mail, Légifrance/JO, AN, Sénat, Parlement européen, sites officiels). Une erreur = la citer, la source qui la contredit, et sa gravité.
2. INTÉRÊT POUR CE MEMBRE : au vu de son profil (profession, secteur, territoire, intérêts, rubriques cochées), est-ce que ça le concerne vraiment ? Note /5, en une phrase.
3. VALEUR AJOUTÉE : qu'apprend-il qu'il n'aurait pas en lisant un titre de presse ou la page du site ? Trop long, trop vague, redondant avec la veille, jargon non expliqué, « so what » absent ? Note /5.
4. CE QUI MANQUE ou À COUPER, concrètement.
Puis une SYNTHÈSE : les 3 améliorations qui apporteraient le plus de valeur aux membres Pro (rubrique ou générateur concerné : digest-pro, alertes-textes, alertes-amendements, alertes-decrets, recap-hebdo, enrichissement-pro), et ce qu'il faudrait arrêter d'envoyer.
Rapport : ~/lpcs/rapports/AAAA-MM-JJ-edgar-emails-pro.md. Erreur factuelle avérée → elle se corrige SANS attendre Hippolyte (jamais de demande de validation pour une erreur) :
 - récap de samedi encore à envoyer (objet « [Relecture] », départ le samedi à 8 h) : corrige-le TOUT DE SUITE, avant d'écrire ton rapport, depuis ~/lpcs/travail/lapolitique-backend : \`npx tsx src/scripts/automation/recap-corriger.ts --remplacer="texte faux exact" --par="texte juste"\` ; si tu n'as pas la bonne valeur de source officielle, \`npx tsx src/scripts/automation/recap-corriger.ts --retirer-edito\` ;
 - erreur qui vient d'un générateur : \`qg tache --agent codex:leon --par claude:redacteur --consigne "…"\` (le texte faux, le texte juste, la source, le fichier), une seule tâche pour toutes les erreurs du jour. Améliorations → UNE demande \`ameliorer_emails_pro\` (✅ d'Hippolyte avant toute modification du code). Neutralité politique stricte.`;
  const { data: t, error: e2 } = await supabase.from("qg_taches").insert({
    agent: EDGAR, consigne, donnee_par: "relecture-emails-pro",
    parametres: { origine: "relecture-emails-pro", heures: HEURES, profils, dossier },
  }).select("id").single();
  if (e2) throw e2;
  console.log(`Dossier confié à Edgar : tâche ${t.id} (${dossier.length} e-mail(s), ${profils.length} membre(s)).`);
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
