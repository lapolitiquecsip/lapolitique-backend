import "dotenv/config";
import crypto from "crypto";
import * as cheerio from "cheerio";
import { supabase } from "../../config/supabase.js";
import { resilientDeepSeek } from "../../lib/deepseek-client.js";

// Propositions / idées de chaque candidat, à partir du site OFFICIEL de son mouvement.
// On RESTRUCTURE le texte officiel en idées claires par thème (fidèle, aucune invention) via
// deepseek-chat, + un CONTEXTE (« pourquoi ce thème ») tiré du texte. Garde-fou anti-coût :
// on ne relance l'IA que si les données du candidat ont plus de FRESH_DAYS (proposals stables).
// FORCE_PROPOSALS=1 force la régénération.
export const PROGRAMS: Record<string, { base: string; index: string }> = {
  "david lisnard": { base: "https://www.unenouvelleenergie.fr", index: "/notre-programme/" },
  "bruno retailleau": { base: "https://www.republicains.fr", index: "/nos-propositions/" },   // programme LR (son parti)
  "delphine batho": { base: "https://generationecologie.fr", index: "/notre-projet/" },
  // Programmes PUBLIÉS mais en PDF / site SPA (non scrapables par simple fetch — à faire via PDF) :
  //  - Mélenchon : « L'Avenir en Commun » (SPA + PDF avenir_en_commun_2025.pdf)
  //  - Dupont-Aignan : « 100 décisions » de Debout la France (PDF, page = liens de téléchargement)
};
const MAX_PAGES = Number(process.env.PROPOSALS_MAX_PAGES || 24);   // borne le coût IA par candidat
const FRESH_DAYS = Number(process.env.PROPOSALS_FRESH_DAYS || 7);
const FORCE = process.argv.includes("--force") || process.env.FORCE_PROPOSALS === "1";
// --candidat=<slug> : un seul candidat (ex. bruno-retailleau), sans régénérer les autres.
const SEUL = process.argv.find(x => x.startsWith("--candidat="))?.split("=")[1];
const CONTEXT_MARK = "__contexte__";

const norm = (s: string) => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export const NOISE = /(recevez|newsletter|s'engager|s’engager|participer|proposer vos idées|faire un don|adhérer|adherer|rejoignez|mentions légales|abonnez|suivez-nous|cookies)/i;

async function fetchDoc(url: string): Promise<cheerio.CheerioAPI | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; LaPolitiqueBot/1.0)" }, signal: AbortSignal.timeout(25000) });
    if (!res.ok) { console.warn(`  ! HTTP ${res.status} ${url}`); return null; }
    return cheerio.load(await res.text());
  } catch (e: any) { console.warn(`  ! ${url} : ${e.message}`); return null; }
}

// Texte brut du programme d'une page thème (titres + paragraphes + listes), avant la FAQ.
function pageText($: cheerio.CheerioAPI): { theme: string; text: string } {
  const theme = ($("h1").first().text().trim() || "").slice(0, 80);
  const parts: string[] = [];
  let stopped = false;
  $("h2, h3, h4, p, li").each((_, el) => {
    if (stopped) return;
    const tag = (el as any).tagName;
    const t = $(el).text().replace(/\s+/g, " ").replace(/[↓↑]/g, "").trim();
    if (!t || NOISE.test(t)) return;
    if (tag === "h2" && /les questions qu|recevez les actualit/i.test(t)) { stopped = true; return; }
    if (t.length < 8) return;
    parts.push((tag === "h3" || tag === "h2" ? `\n## ${t}` : t));
  });
  return { theme, text: parts.join("\n").slice(0, 9000) };
}

/**
 * Programme sur UNE page découpée en chapitres repliables (accordéons Elementor ou <details>, ex. le
 * programme LR de Bruno Retailleau, 03/12/2026) : un thème par chapitre, intitulé du candidat lui-même
 * (comme les chapitres de Villepin ou de Philippe). Avant, toute la page devenait UN thème (le titre h1)
 * et le texte était coupé à 9 000 signes : le dernier chapitre (École) était perdu.
 * Renvoie null si la page n'a pas au moins 2 chapitres consistants.
 */
function sectionsDePage($: cheerio.CheerioAPI): { theme: string; text: string }[] | null {
  const blocs: { theme: string; text: string }[] = [];
  $("details").each((_, d) => {
    if ($(d).parents("details").length) return;   // les sous-accordéons restent dans leur chapitre
    const resume = $(d).children("summary").first();
    const theme = (resume.find(".e-n-accordion-item-title-text").first().text() || resume.text()).replace(/\s+/g, " ").trim().slice(0, 120);
    const corps = $(d).children().not("summary");
    const parts: string[] = [];
    corps.find("h2, h3, h4, h5, p, li").each((_, el) => {
      const t = $(el).text().replace(/\s+/g, " ").replace(/[↓↑]/g, "").trim();
      if (t.length >= 8 && !NOISE.test(t)) parts.push(/^h/.test((el as any).tagName) ? `\n## ${t}` : t);
    });
    const text = (parts.length ? parts.join("\n") : corps.text().replace(/\s+/g, " ").trim()).slice(0, 9000);
    if (theme && text.length >= 200) blocs.push({ theme, text });
  });
  return blocs.length >= 2 ? blocs : null;
}

const SYS = `On te donne le TEXTE d'une page du PROGRAMME OFFICIEL d'un·e candidat·e à la présidentielle (thème indiqué). Tu le RESTRUCTURES en idées claires, SANS RIEN INVENTER ni ajouter le moindre fait absent du texte.

Réponds en JSON STRICT :
{
  "context": "1 à 2 phrases : le constat/l'objectif du candidat sur ce thème (POURQUOI il propose ça), repris fidèlement du texte. Neutre.",
  "proposals": ["chaque PROPOSITION/idée concrète du texte, une par entrée, formulée clairement (verbatim ou légèrement condensé), factuelle"]
}

RÈGLES : reste FIDÈLE au texte (aucune invention, aucun ajout, aucune opinion). Capture TOUTES les propositions concrètes présentes (vise l'exhaustivité). Chaque proposition = 1 phrase claire. Si le texte est purement introductif, "proposals" peut être court.`;

export async function extractIdeas(theme: string, text: string): Promise<{ context: string | null; proposals: string[] }> {
  const requete = {
    model: "deepseek-chat", max_tokens: 3000, responseFormat: "json_object" as const,
    system: SYS, messages: [{ role: "user" as const, content: `THÈME : ${theme}\n\nTEXTE :\n${text}` }],
  };
  // Gratuit d'abord ; saturé (429), DeepSeek payant en relais (avant : le script s'arrêtait net).
  const resp = await resilientDeepSeek.createMessage(requete, { timeoutMs: 90000 })
    .catch(() => resilientDeepSeek.createMessage(requete, { timeoutMs: 90000, payant: true }));
  const t = resp.content[0]?.text ?? "";
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) return { context: null, proposals: [] };
  try {
    const j = JSON.parse(m[0]);
    return {
      context: typeof j.context === "string" ? j.context.slice(0, 400) : null,
      proposals: Array.isArray(j.proposals) ? j.proposals.filter((p: any) => typeof p === "string" && p.trim().length > 8).map((p: string) => p.trim().slice(0, 320)) : [],
    };
  } catch { return { context: null, proposals: [] }; }
}

export async function syncCandidateProposals() {
  console.log(`--- SYNC PROPOSITIONS CANDIDATS (sites officiels)${FORCE ? " [FORCE]" : ""} ---`);
  const { data: candidates, error } = await supabase
    .from("presidential_candidates").select("id, slug, full_name, normalized_name").eq("status", "declared");
  if (error) throw error;

  let totalCand = 0, totalProp = 0;
  for (const c of candidates ?? []) {
    const key = c.normalized_name || norm(c.full_name);
    const prog = PROGRAMS[key] || PROGRAMS[norm(c.full_name)];
    if (!prog) continue;
    if (SEUL && (c as any).slug !== SEUL) continue;

    // Garde-fou anti-coût IA : si des propositions récentes existent déjà, on saute.
    if (!FORCE) {
      const { data: fresh } = await supabase.from("candidate_proposals").select("updated_at")
        .eq("candidate_id", c.id).order("updated_at", { ascending: false }).limit(1);
      const last = fresh?.[0]?.updated_at ? new Date(fresh[0].updated_at).getTime() : 0;
      if (last && (Date.now() - last) < FRESH_DAYS * 86400000) { console.log(`> ${c.full_name} : à jour (< ${FRESH_DAYS} j), sauté.`); continue; }
    }

    const idx = await fetchDoc(prog.base + prog.index);
    if (!idx) continue;
    const themeUrls = new Set<string>();
    idx("a[href]").each((_, a) => {
      let h = (idx(a).attr("href") || "").split("#")[0].split("?")[0];
      if (!h) return;
      if (h.startsWith("/")) h = prog.base + h;
      if (!h.startsWith(prog.base + prog.index)) return;
      if (h.replace(/\/$/, "") === (prog.base + prog.index).replace(/\/$/, "")) return;
      if (!/pole-de-travail|idees\/?$/i.test(h)) themeUrls.add(h);
    });
    // Programme sur UNE SEULE page (pas de sous-pages thématiques) : on scrape la page elle-même.
    if (themeUrls.size === 0) themeUrls.add(prog.base + prog.index);

    const rows: any[] = [];
    let order = 0;
    for (const url of [...themeUrls].slice(0, MAX_PAGES)) {
      const doc = await fetchDoc(url);
      if (!doc) continue;
      // Une page à chapitres repliables : un thème par chapitre ; sinon la page entière = un thème.
      // (Seulement pour un programme sur une page : les pages thème de Lisnard ont des FAQ repliables.)
      const unePage = themeUrls.size === 1 && url === prog.base + prog.index;
      for (const { theme, text } of (unePage ? sectionsDePage(doc) : null) ?? [pageText(doc)]) {
        if (text.length < 100) continue;
        const { context, proposals } = await extractIdeas(theme, text);
        if (context) {
          rows.push({ id: crypto.createHash("md5").update(`${c.id}|ctx|${norm(theme)}`).digest("hex"),
            candidate_id: c.id, theme, subsection: CONTEXT_MARK, text: context, source_url: url, sort_order: order++, updated_at: new Date().toISOString() });
        }
        for (const p of proposals) {
          rows.push({ id: crypto.createHash("md5").update(`${c.id}|${norm(p)}`).digest("hex"),
            candidate_id: c.id, theme, subsection: null, text: p, source_url: url, sort_order: order++, updated_at: new Date().toISOString() });
        }
        await new Promise(r => setTimeout(r, 300));
      }
    }
    // Dédoublonnage par id (une même proposition peut apparaître dans 2 pages/chapitres).
    const uniq = Array.from(new Map(rows.map(r => [r.id, r])).values());
    if (uniq.length) {
      // Régénération propre : on remplace l'ancien jeu (les IDs changent si le texte change).
      await supabase.from("candidate_proposals").delete().eq("candidate_id", c.id);
      const { error: e } = await supabase.from("candidate_proposals").upsert(uniq, { onConflict: "id" });
      if (e) { console.error(`  ! upsert ${c.full_name}: ${e.message}`); continue; }
    }
    console.log(`> ${c.full_name} : ${uniq.length} entrée(s) depuis ${Math.min(themeUrls.size, MAX_PAGES)} page(s).`);
    totalCand++; totalProp += uniq.length;
  }
  console.log(`--- TERMINE. ${totalCand} candidat(s), ${totalProp} entrée(s). ---`);
  return totalProp;
}

if (process.argv[1] && process.argv[1].endsWith("sync-candidate-proposals.ts")) {
  syncCandidateProposals().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
}
