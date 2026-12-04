import "dotenv/config";
import { supabase } from "../../config/supabase.js";
import { ecrire } from "../../lib/basile.js";
import { instagram, igGet, lireJson } from "../../lib/instagram.js";
import { lireCompte } from "../../lib/social/lecteurs.js";
import { aExecuter, aRevoir, demander, echec, encoreValidee, executee, noter, passage } from "../../lib/qg.js";

/**
 * Manon, modératrice Instagram (04/12/2026, demande d'Hippolyte). Chaque heure (lancée par le co-CEO, crons
 * GitHub en secours), gratuitement (Gemini gratuit ; DeepSeek seulement en secours, budget « reseaux ») :
 *
 *  1. MODÈRE les commentaires de nos posts des 45 derniers jours : masque seule le spam et les insultes
 *     ÉVIDENTES (certitude haute) — réversible (le co-CEO peut réafficher). Une critique, même vive, d'un
 *     candidat ou d'un programme est un AVIS : jamais masquée (neutralité, même règle pour tous).
 *  2. RÉPOND aux vraies questions : propose une réponse tirée UNIQUEMENT des faits du site (programme du
 *     candidat, faits de l'actu), sans opinion ; ✅ sur WhatsApp → publiée sous le commentaire.
 *  3. SUGGÈRE un commentaire sous chaque nouveau post des comptes choisis par Hippolyte (qg_etat
 *     « manon_comptes », réglé par le co-CEO). L'API d'Instagram n'autorise PAS une application à commenter
 *     chez les autres (seulement sous nos propres posts) : Manon rédige, Hippolyte colle. Pas de robot.
 *
 * État dans qg_etat : manon_vus (commentaires déjà lus), manon_posts_vus (posts des comptes suivis),
 * manon_masques (commentaires masqués, pour les réafficher), manon_comptes (comptes suivis).
 */
const MANON = "tache:back:instagram-manon.yml";
const SITE = "https://lapolitiquecestsimple.fr";
const MAX_REPONSES = 4, MAX_SUGGESTIONS = 5;
const plat = (x: string) => x.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Gemini gratuit seulement (0 € : pas de clé DeepSeek dans le workflow) ; indisponible → null, on réessaie l'heure suivante. */
async function ia(system: string, user: string, schema: any, detail: string): Promise<any | null> {
  try { return (await ecrire(system, user, schema, detail)).json; } catch (e) { console.log(`::notice::${detail} : ${(e as Error).message.slice(0, 160)}`); return null; }
}
const court = (t: string, n: number) => (t.length <= n ? t : t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");

async function lireEtat<T>(cle: string, defaut: T): Promise<T> {
  const { data } = await supabase.from("qg_etat").select("valeur").eq("cle", cle).maybeSingle();
  return (data?.valeur as T) ?? defaut;
}
const ecrireEtat = (cle: string, valeur: unknown) => supabase.from("qg_etat").upsert({ cle, valeur, maj_le: new Date().toISOString() });

async function igPost(chemin: string, params: Record<string, string>) {
  const ig = await instagram();
  if (!ig) throw new Error("Aucun jeton Instagram");
  const corps = new URLSearchParams({ ...params, access_token: ig.jeton });
  return lireJson(await fetch(`${ig.base}/${chemin}`, { method: "POST", body: corps }), `Instagram ${chemin}`);
}

/* ─────────────────────────── Ce qu'on sait d'un post (pour répondre juste) ─────────────────────────── */

type Post = { id: string; permalink: string; caption: string; timestamp: string; miniature: string | null };

async function faitsDuPost(p: Post, question: string): Promise<{ faits: string; lien: string }> {
  const { data: rangee } = await supabase.from("instagram_posts").select("fiche").eq("media_id", p.id).maybeSingle();
  const fiche = (rangee?.fiche ?? {}) as Record<string, any>;
  // Le candidat : par la fiche, sinon par son nom dans la légende.
  let slug: string | null = fiche.gabarit === "programme" ? fiche.slug ?? null : null;
  if (!slug) {
    const { data: gens } = await supabase.from("presidential_candidates").select("slug, full_name").eq("status", "declared");
    slug = (gens ?? []).find((g: any) => plat(p.caption).includes(plat(g.full_name)))?.slug ?? null;
  }
  if (slug) {
    const { data: g } = await supabase.from("presidential_candidates").select("id, full_name, party").eq("slug", slug).maybeSingle();
    const { data: props } = await supabase.from("candidate_proposals").select("theme, subsection, text").eq("candidate_id", g?.id).limit(1500);
    const mots = plat(question).split(/[^a-z0-9]+/).filter(m => m.length > 3);
    const note = (t: string) => mots.filter(m => plat(t).includes(m)).length;
    const utiles = (props ?? []).filter((x: any) => x.subsection !== "__contexte__")
      .map((x: any) => ({ x, n: note(`${x.theme} ${x.text}`) })).sort((a, b) => b.n - a.n).slice(0, 18).map(({ x }) => `[${x.theme}] ${x.text}`);
    const themes = [...new Set((props ?? []).map((x: any) => x.theme))];
    return {
      lien: `${SITE}/presidentielles-2027/?candidat=${slug}`,
      faits: `PROGRAMME OFFICIEL de ${g?.full_name}${g?.party ? ` (${g.party})` : ""}, tel que présenté sur notre site. Thèmes : ${themes.join(" ; ")}.\nPropositions les plus proches de la question :\n${utiles.join("\n")}`,
    };
  }
  if (fiche.idee) {
    const { data: idee } = await supabase.from("veille_posts").select("titre, faits, source, url").eq("cle", fiche.idee).maybeSingle();
    if (idee) return { lien: idee.url ?? SITE, faits: `ACTU : ${idee.titre}\nFaits vérifiés : ${idee.faits}\nSource : ${idee.source}` };
  }
  return { lien: SITE, faits: `Seulement la légende du post : ${court(p.caption, 1500)}` };
}

/* ─────────────────────────── 1 et 2 : modération et réponses ─────────────────────────── */

const SCHEMA_TRI = { type: "object", properties: { resultats: { type: "array", items: { type: "object", properties: {
  id: { type: "string" }, categorie: { type: "string" }, certitude: { type: "string" }, raison: { type: "string" },
} } } } };

const TRI = `Tu es Manon, modératrice du compte Instagram de « La Politique, c'est simple », média politique NON PARTISAN.
Classe chaque commentaire dans UNE catégorie :
- "spam" : publicité, arnaque, crypto, « DM moi », promotion d'un autre compte, liens commerciaux, texte sans rapport répété.
- "insulte" : injure grossière ou haine visant une PERSONNE ou un GROUPE (traiter quelqu'un de « malade mental », insulte raciste, sexiste, homophobe), menace, harcèlement.
- "question" : vraie question sur le CONTENU (programme, loi, mesure, chiffre, calendrier) à laquelle le média peut répondre avec des faits.
- "avis" : opinion, soutien, critique, même vive ou vulgaire, d'un candidat, d'un parti ou d'un programme (« programme de merde » = avis, pas insulte ; « il ment » = avis).
- "autre" : émojis seuls, remerciements, mentions d'amis, etc.
Certitude "haute" UNIQUEMENT si c'est évident pour n'importe qui ; sinon "moyenne" ou "basse". En cas de doute entre insulte et avis : avis.
Règle d'égalité : le même commentaire visant n'importe quel candidat ou parti reçoit la même catégorie.`;

const SCHEMA_REPONSE = { type: "object", properties: { reponse: { type: "string" }, repond_vraiment: { type: "boolean" } } };

const REPONSE = `Tu es Manon, community manager de « La Politique, c'est simple » (lapolitiquecestsimple.fr), média politique NON PARTISAN pour les 18-34 ans.
Un abonné pose une question sous notre post. Réponds-lui :
- UNIQUEMENT avec les FAITS fournis ; aucun chiffre, aucune mesure, aucune date qui n'y figure pas ;
- sans aucune opinion ni jugement (ni sur le candidat, ni sur la question) ;
- si les faits ne répondent pas, dis-le simplement et renvoie vers la page complète (lien fourni) ; par exemple « Son programme ne détaille pas (encore) le financement de cette mesure » ;
- ne parle JAMAIS de « faits fournis », d'« éléments » ou de « données » : parle de ce que dit son programme, ou notre site ;
- 1 à 3 phrases, 280 signes au plus, tutoiement, ton chaleureux et direct, un émoji au plus, pas de hashtag ;
- commence par le pseudo de la personne avec @.
"repond_vraiment" = true si les faits répondent à la question, false si tu renvoies seulement vers le site.`;

async function moderer(ig: { compte: string; pseudo: string }) {
  const dejaLus = await lireEtat<string[] | null>("manon_vus", null);
  // Tout premier passage (83 anciens commentaires) : Manon montre ce qu'elle masquerait et attend le ✅.
  const premier = dejaLus === null;
  const aMasquer: { id: string; texte: string; pseudo: string; categorie: string; post: string }[] = [];
  const vus = new Set(dejaLus ?? []);
  const masques = await lireEtat<any[]>("manon_masques", []);
  const depuis = Date.now() - 45 * 86400e3;
  const r: any = await igGet(`${ig.compte}/media`, { fields: "id,permalink,caption,timestamp,media_type,media_url,thumbnail_url", limit: 25 });
  const posts: Post[] = (r?.data ?? []).filter((m: any) => Date.parse(m.timestamp) > depuis).map((m: any) => ({
    id: m.id, permalink: m.permalink, caption: m.caption ?? "", timestamp: m.timestamp, miniature: m.thumbnail_url ?? m.media_url ?? null,
  }));
  type Com = { id: string; texte: string; pseudo: string; quand: string; post: Post; repondu: boolean; reponseA: boolean };
  const nouveaux: Com[] = [];
  for (const p of posts) {
    const c: any = await igGet(`${p.id}/comments`, { fields: "id,text,username,timestamp,hidden,replies{id,text,username,timestamp,hidden}", limit: 50 }).catch(() => null);
    for (const k of c?.data ?? []) {
      const reponses: any[] = k.replies?.data ?? [];
      const repondu = reponses.some(x => x.username === ig.pseudo);
      for (const x of [{ ...k, reponseA: false }, ...reponses.map(x => ({ ...x, reponseA: true }))]) {
        if (vus.has(x.id) || x.hidden || x.username === ig.pseudo || !x.text) continue;
        nouveaux.push({ id: x.id, texte: x.text, pseudo: x.username ?? "", quand: x.timestamp, post: p, repondu, reponseA: x.reponseA });
      }
    }
  }
  console.log(`Manon : ${posts.length} posts relus, ${nouveaux.length} nouveau(x) commentaire(s).`);
  if (!nouveaux.length) return;

  let reponses = 0, masquesNb = 0;
  for (let i = 0; i < nouveaux.length; i += 40) {
    const lot = nouveaux.slice(i, i + 40);
    const tri = { json: await ia(TRI, JSON.stringify(lot.map(c => ({ id: c.id, texte: c.texte, sous_le_post: court(c.post.caption, 160) }))), SCHEMA_TRI, "Manon : tri des commentaires") };
    if (!tri.json) { console.log("::warning::Manon : tri impossible (modèles indisponibles), ces commentaires seront relus au prochain passage."); return; }
    const verdicts = new Map<string, any>((tri.json.resultats ?? []).map((v: any) => [String(v.id), v]));
    for (const c of lot) {
      const v = verdicts.get(c.id);
      if (!v) continue;   // pas classé : relu la prochaine fois
      vus.add(c.id);
      if ((v.categorie === "spam" || v.categorie === "insulte") && v.certitude === "haute") {
        if (premier) { aMasquer.push({ id: c.id, texte: court(c.texte, 200), pseudo: c.pseudo, categorie: v.categorie, post: c.post.permalink }); continue; }
        try {
          await igPost(c.id, { hide: "true" });
          masques.push({ id: c.id, texte: court(c.texte, 300), pseudo: c.pseudo, post: c.post.permalink, categorie: v.categorie, raison: v.raison, le: new Date().toISOString() });
          masquesNb++;
          await noter({ agent: MANON, equipe: "marketing", genre: "info", lien: c.post.permalink, message: `Masqué (${v.categorie}) : « ${court(c.texte, 160)} » de @${c.pseudo}. Réversible : demande au co-CEO de le réafficher.` });
        } catch (e) { console.log(`::notice::masquer ${c.id} : ${(e as Error).message}`); }
        continue;
      }
      // Une vraie question, récente, sans réponse de notre part, posée directement sous le post.
      if (v.categorie === "question" && v.certitude !== "basse" && !c.repondu && !c.reponseA
        && Date.now() - Date.parse(c.quand) < 10 * 86400e3 && reponses < MAX_REPONSES) {
        await proposerReponse(c.id, c.texte, c.pseudo, c.post).catch(e => console.log(`::warning::réponse ${c.id} : ${(e as Error).message}`));
        reponses++;
      }
    }
  }
  if (premier && aMasquer.length) {
    await demander({
      agent: MANON, equipe: "marketing", action: "valider_masquage", cle: "manon-premier-tri",
      titre: `Manon : ${aMasquer.length} commentaire(s) à masquer (premier tri)`,
      resume: "Premier passage de Manon sur les anciens commentaires. Ensuite, elle masquera seule le spam et les insultes évidentes (réversible), et te laissera les critiques, même vives.",
      apercu: {
        texte: aMasquer.map((x, i) => `${i + 1}. [${x.categorie}] @${x.pseudo} : « ${x.texte} »`).join("\n"),
        liste: aMasquer,
        effet: "✅ = Manon les masque tous (réversible)\n✏️ puis les numéros à GARDER (ex. « 2, 5 ») = elle masque les autres\n❌ = elle n'en masque aucun",
      },
      risque: "faible", expire_dans_heures: 72,
    });
  }
  await ecrireEtat("manon_vus", [...vus].slice(-3000));
  await ecrireEtat("manon_masques", masques.slice(-150));
  if (masquesNb || reponses) console.log(`Manon : ${masquesNb} masqué(s), ${reponses} réponse(s) proposée(s).`);
}

/** Rédige la réponse et la soumet à Hippolyte (✅ = publiée sous le commentaire). */
async function proposerReponse(id: string, texte: string, pseudo: string, post: Post, consigne?: string, version = 1) {
  const { faits, lien } = await faitsDuPost(post, texte);
  const r = { json: await ia(REPONSE, `PSEUDO : @${pseudo}\nQUESTION : ${texte}\nLIEN DE LA PAGE COMPLÈTE : ${lien}\n\nFAITS :\n${faits}${consigne ? `\n\nCONSIGNE D'HIPPOLYTE (prioritaire) : ${consigne}` : ""}`, SCHEMA_REPONSE, "Manon : réponse à un commentaire") };
  const reponse = String(r.json?.reponse ?? "").trim();
  if (!reponse) throw new Error("aucune réponse rédigée");
  // Garde-fou : aucun nombre absent des faits (même contrôle que Basile).
  // (Les liens sont ôtés avant : « presidentielles-2027 » n'est pas un chiffre avancé.)
  const inventes = (reponse.replace(/https?:\/\/\S+/g, "").match(/\d[\d\s,.]*/g) ?? []).map(n => n.replace(/[\s.,]/g, "")).filter(n => n.length && !faits.replace(/[\s.,]/g, "").includes(n));
  await demander({
    agent: MANON, equipe: "marketing", action: "repondre_commentaire", cle: `manon-rep-${id}${version > 1 ? `-v${version}` : ""}`,
    titre: `Réponse à @${pseudo} sous « ${court(post.caption.split("\n")[0] || "notre post", 60)} »`,
    resume: `@${pseudo} demande : « ${court(texte, 220)} »${r.json?.repond_vraiment === false ? " · Les faits du site ne répondent pas : Manon renvoie vers la page complète." : ""}${inventes.length ? ` · ⚠️ chiffre absent des faits : ${inventes.join(", ")}` : ""}`,
    apercu: {
      texte: `RÉPONSE PROPOSÉE\n${reponse}`, image: post.miniature ?? undefined, lien: post.permalink,
      reponse, comment_id: id, question: texte, pseudo, post, version,
      effet: "✅ = Manon publie cette réponse sous son commentaire\n✏️ puis une consigne = elle la réécrit\n❌ = pas de réponse",
    },
    risque: inventes.length ? "normal" : "faible", expire_dans_heures: 72,
  });
}

/* ─────────────────────────── 3 : commentaires suggérés chez les comptes suivis ─────────────────────────── */

const SCHEMA_COMMENTAIRE = { type: "object", properties: { commentaire: { type: "string" } } };
const COMMENTAIRE = `Tu écris, pour le compte Instagram de « La Politique, c'est simple » (média politique NON PARTISAN qui explique la politique aux 18-34 ans), UN commentaire sous le post d'un autre compte.
RÈGLES :
- AUCUN fait, chiffre, nom ou rôle qui ne figure pas dans la légende du post (ni contexte « pour rappel » ajouté de mémoire).
- Aucune opinion politique, aucun jugement sur une personne, un parti ou une décision ; pas de flatterie creuse (« super post »).
- Une seule phrase, 150 signes au plus, naturelle, comme un humain ; pas de lien, pas de hashtag, pas d'autopromotion ; un émoji au plus.
- De préférence : une question ouverte et neutre qui fait réagir la communauté sur l'enjeu concret (« Qu'est-ce que ça changerait pour vous au quotidien ? »), ou l'enjeu du post reformulé en une phrase claire.`;

async function suggerer() {
  const comptes = (await lireEtat<{ comptes?: string[] }>("manon_comptes", {})).comptes ?? [];
  if (!comptes.length) return;
  const vus = await lireEtat<Record<string, string[]>>("manon_posts_vus", {});
  let faites = 0;
  for (const pseudo of comptes) {
    const c = await lireCompte("instagram", pseudo);
    if (c.ok === false) { console.log(`::notice::${pseudo} : ${c.raison}`); continue; }
    const deja = new Set(vus[pseudo] ?? []);
    const premierPassage = !vus[pseudo];
    const nouveaux = c.publications.filter(p => !deja.has(p.post_id) && p.publie_le && Date.now() - Date.parse(p.publie_le) < 24 * 3600e3);
    // Premier passage sur un compte : on part de maintenant (pas de rattrapage de l'historique).
    for (const p of premierPassage ? [] : nouveaux.slice(0, 2)) {
      if (faites >= MAX_SUGGESTIONS) break;
      await proposerCommentaire(pseudo, p).catch(e => console.log(`::warning::commentaire ${pseudo} : ${(e as Error).message}`));
      faites++;
    }
    vus[pseudo] = [...new Set([...c.publications.map(p => p.post_id), ...deja])].slice(0, 60);
  }
  await ecrireEtat("manon_posts_vus", vus);
  if (faites) console.log(`Manon : ${faites} commentaire(s) suggéré(s).`);
}

async function proposerCommentaire(pseudo: string, p: { post_id: string; url: string | null; legende: string; miniature: string | null }, consigne?: string, version = 1) {
  const r = { json: await ia(COMMENTAIRE, `COMPTE : @${pseudo}\nLÉGENDE DU POST :\n${court(p.legende, 2000)}${consigne ? `\n\nCONSIGNE D'HIPPOLYTE (prioritaire) : ${consigne}` : ""}`, SCHEMA_COMMENTAIRE, "Manon : commentaire suggéré") };
  let commentaire = String(r.json?.commentaire ?? "").trim();
  if (!commentaire) throw new Error("aucun commentaire rédigé");
  // Trop long : une seconde rédaction, plus courte ; sinon la première phrase seulement.
  if (commentaire.length > 170) {
    const r2 = { json: await ia(COMMENTAIRE, `Raccourcis en UNE phrase de 150 signes au plus, sans rien ajouter : ${commentaire}`, SCHEMA_COMMENTAIRE, "Manon : commentaire raccourci") };
    const c2 = String(r2.json?.commentaire ?? "").trim();
    commentaire = c2 && c2.length <= 170 ? c2 : (commentaire.split(/(?<=[.!?])\s/)[0] ?? commentaire).slice(0, 170);
  }
  await demander({
    agent: MANON, equipe: "marketing", action: "commenter_post", cle: `manon-com-${p.post_id}${version > 1 ? `-v${version}` : ""}`,
    titre: `Nouveau post de @${pseudo} : commentaire proposé`,
    resume: `« ${court(p.legende.split("\n")[0] || "(sans légende)", 160)} »`,
    apercu: {
      texte: `COMMENTAIRE PROPOSÉ\n${commentaire}`, a_copier: commentaire, image: p.miniature ?? undefined, lien: p.url ?? undefined,
      pseudo, post: p, version,
      effet: "Instagram interdit aux applications de commenter chez les autres : ouvre le lien et colle le commentaire (le message juste au-dessus : appui long → Copier).\n✅ = je l'ai posté\n✏️ puis une consigne = Manon le réécrit\n❌ = je laisse tomber",
    },
    risque: "faible", expire_dans_heures: 24,
  });
}

/* ─────────────────────────── Les décisions d'Hippolyte ─────────────────────────── */

async function masquerListe(liste: { id: string; texte: string; pseudo: string; categorie: string; post: string }[]): Promise<number> {
  const masques = await lireEtat<any[]>("manon_masques", []);
  let n = 0;
  for (const x of liste) {
    try { await igPost(x.id, { hide: "true" }); masques.push({ ...x, le: new Date().toISOString() }); n++; }
    catch (e) { console.log(`::notice::masquer ${x.id} : ${(e as Error).message}`); }
  }
  await ecrireEtat("manon_masques", masques.slice(-150));
  await noter({ agent: MANON, equipe: "marketing", genre: "succes", message: `Manon : ${n} commentaire(s) masqué(s) après ton feu vert (réversible : demande au co-CEO).` });
  return n;
}

async function decisions() {
  for (const d of await aExecuter(MANON)) {
    const a = d.apercu as any;
    if (!(await encoreValidee(d.id))) continue;
    try {
      if (d.action === "repondre_commentaire") {
        const r: any = await igPost(`${a.comment_id}/replies`, { message: a.reponse });
        await executee(d, { reponse_id: r?.id, lien: a.post?.permalink });
      } else if (d.action === "valider_masquage") {
        await executee(d, { masques: await masquerListe(a.liste ?? []) });
      } else await executee(d, { poste_par: "hippolyte" });   // commenter_post : il l'a collé lui-même
    } catch (e) { await echec(d, (e as Error).message); }
  }
  for (const d of await aRevoir(MANON)) {
    const a = d.apercu as any;
    const consigne = (d.commentaire ?? "").replace(/📎\s*\S+/g, "").trim();
    if (!consigne) continue;
    // Premier tri : ✏️ « 2, 5 » = les numéros à garder visibles ; les autres sont masqués.
    if (d.action === "valider_masquage") {
      const garder = new Set((consigne.match(/\d+/g) ?? []).map(Number));
      const liste = (a.liste ?? []).filter((_: unknown, i: number) => !garder.has(i + 1));
      await executee(d, { masques: await masquerListe(liste), gardes: [...garder] });
      continue;
    }
    await supabase.from("qg_demandes").update({ statut: "annulee", resultat: { refait: true } }).eq("id", d.id);
    try {
      if (d.action === "repondre_commentaire") await proposerReponse(a.comment_id, a.question, a.pseudo, a.post, consigne, (a.version ?? 1) + 1);
      else if (d.action === "commenter_post") await proposerCommentaire(a.pseudo, a.post, consigne, (a.version ?? 1) + 1);
    } catch (e) {
      await noter({ agent: MANON, equipe: "marketing", genre: "panne", demande: d.id, message: `Manon n'a pas pu refaire « ${d.titre} » : ${(e as Error).message}` });
    }
  }
}

async function main() {
  const ig = await instagram();
  if (!ig) throw new Error("Aucun jeton Instagram");
  await decisions();
  await moderer(ig);
  await suggerer();
  await passage(MANON, "ok");
}

main().then(() => process.exit(0)).catch(async e => {
  const m = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 400);
  console.log(`::error::${m}`);
  await passage(MANON, "panne", m).catch(() => null);
  process.exit(1);
});
