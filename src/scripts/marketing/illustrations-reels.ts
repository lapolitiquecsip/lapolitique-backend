/**
 * Illustrations des reels de Rose (06/12/2026) : logos des partis et photos de lieux, SOUS LICENCE LIBRE.
 *
 *   npx tsx src/scripts/marketing/illustrations-reels.ts --partis
 *       → motion-lpcs/public/illus/partis/<slug>.png + partis.json (logos de political_parties.logo_url, ceux du site)
 *   npx tsx src/scripts/marketing/illustrations-reels.ts --photos "<recherche Commons>" <dossier> [n=4]
 *       → motion-lpcs/public/illus/lieux/<dossier>/<k>.jpg + credits.json (auteur, licence, lien)
 *   npx tsx src/scripts/marketing/illustrations-reels.ts --wiki "<Titre fr.wikipedia>" <dossier>
 *       → l'image principale de l'article (même dossier, même crédits)
 *
 * Règles : seulement CC0, domaine public, CC BY, CC BY-SA (jamais NC/ND, jamais une banque d'images) ; le crédit
 * (auteur · licence · Wikimedia Commons) est affiché sur l'image et repris dans la légende du post.
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { supabase } from "../../config/supabase";

const MOTION = process.env.MOTION_LPCS ?? "C:/Users/hippo/Desktop/motion-lpcs";
const UA = { "User-Agent": "reels-illustrations/1.0 (outil interne de montage)" };
const LICENCES_OK = /^(cc0|cc[- ]by(-sa)?( \d(\.\d)?)?|public domain|pd|domaine public)/i;

const texte = (html?: string) => {
  const t = String(html ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  return t.length % 2 === 0 && t.slice(0, t.length / 2) === t.slice(t.length / 2) ? t.slice(0, t.length / 2) : t; // « Unknown authorUnknown author »
};

/** Index de TOUS les crédits photo (src/oscar/atelier/illus-credits.json) : le kit l'affiche tout seul sur chaque photo. */
function indexer() {
  const index: Record<string, string> = {};
  for (const genre of ["lieux", "personnes", "videos"]) {
    const racine = join(MOTION, "public/illus", genre);
    if (existsSync(racine)) for (const d of readdirSync(racine)) {
      const f = join(racine, d, "credits.json");
      if (existsSync(f)) for (const c of JSON.parse(readFileSync(f, "utf8"))) index[c.fichier] = String(c.credit).replace(/^(.{70}).+?( · [^·]+ · Wikimedia Commons)$/, "$1…$2");
    }
  }
  // Kit v3 (07/12/2026) : logos officiels (écoles, institutions, collectivités, groupes…), crédits tenus à la main
  // dans public/illus/logos/credits.json ({ "illus/logos/…png": "Auteur · Licence · Source" }).
  const logos = join(MOTION, "public/illus/logos/credits.json");
  if (existsSync(logos)) Object.assign(index, JSON.parse(readFileSync(logos, "utf8")));
  writeFileSync(join(MOTION, "src/oscar/atelier/illus-credits.json"), JSON.stringify(index, null, 1));
  console.log(Object.keys(index).length, "crédits indexés");
}

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Téléchargement poli : 0,6 s entre deux images, et jusqu'à 4 essais espacés si Wikimedia limite le débit (429). */
async function telecharger(url: string, fichier: string) {
  let r: Response | null = null;
  for (let essai = 0; essai < 4; essai++) {
    await pause(essai ? 4000 * essai : 600);
    r = await fetch(url, { headers: UA });
    if (r.status !== 429 && r.status < 500) break;
  }
  if (!r || !r.ok) throw new Error(`${r?.status} ${url}`);
  const type = r.headers.get("content-type") ?? "";
  if (!/image\/(png|jpeg|webp|gif)/.test(type)) throw new Error(`pas une image matricielle (${type})`);
  writeFileSync(fichier, Buffer.from(await r.arrayBuffer()));
  return type;
}

async function partis() {
  const dossier = join(MOTION, "public/illus/partis");
  mkdirSync(dossier, { recursive: true });
  const { data, error } = await supabase.from("political_parties").select("slug, name, abbrev, logo_url").not("logo_url", "is", null).order("slug");
  if (error) throw error;
  const liste: any[] = [];
  for (const p of data ?? []) {
    let url = String(p.logo_url).replace(/[?&]utm_[^&]*/g, "");
    if (url.includes("Special:FilePath")) url = url.replace(/([?&])width=\d+/, "$1width=800");
    try {
      if (!existsSync(join(dossier, `${p.slug}.png`)) || process.argv.includes("--force")) await telecharger(url, join(dossier, `${p.slug}.png`));
      liste.push({ slug: p.slug, nom: p.name, sigle: p.abbrev, fichier: `illus/partis/${p.slug}.png`, source: p.logo_url });
      console.log("ok", p.slug);
    } catch (e) { console.log("ÉCHEC", p.slug, (e as Error).message); }
  }
  writeFileSync(join(dossier, "partis.json"), JSON.stringify(liste, null, 1));
  console.log(liste.length, "logos →", dossier);
}

type Image = { titre: string; url: string; largeur: number; hauteur: number; auteur: string; licence: string; page: string; qualite: boolean };

async function chercherCommons(q: string, n = 20, categorie = false, largeurMin = 1200): Promise<Image[]> {
  const u = new URL("https://commons.wikimedia.org/w/api.php");
  const gen = categorie
    ? { generator: "categorymembers", gcmtitle: `Category:${q}`, gcmtype: "file", gcmlimit: String(n) }
    : { generator: "search", gsrnamespace: "6", gsrsearch: `${q} filetype:bitmap`, gsrlimit: String(n) };
  Object.entries({ action: "query", format: "json", ...gen, prop: "imageinfo", iiprop: "url|extmetadata|size|mime", iiurlwidth: "1400" }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u, { headers: UA });
  const j: any = await r.json();
  if (categorie) for (const p of Object.values(j.query?.pages ?? {}) as any[]) if (!/^image\/(jpeg|png|webp)/.test(p.imageinfo?.[0]?.mime ?? "")) p.imageinfo = [{}];
  return Object.values(j.query?.pages ?? {}).map((p: any) => {
    const ii = p.imageinfo?.[0] ?? {}, m = ii.extmetadata ?? {};
    return {
      titre: p.title, url: ii.thumburl ?? ii.url, largeur: ii.width, hauteur: ii.height,
      auteur: texte(m.Artist?.value) || "auteur inconnu", licence: texte(m.LicenseShortName?.value), page: ii.descriptionurl,
      qualite: /quality images|featured pictures|valued images/i.test(m.Categories?.value ?? ""),
      index: p.index ?? 99,
    } as Image & { index: number };
  }).filter(i => i.url && LICENCES_OK.test(i.licence) && i.largeur >= largeurMin)
    .sort((a: any, b: any) => (Number(b.qualite) - Number(a.qualite)) || (a.index - b.index));
}

function enregistrer(dossierNom: string, _images: Image[], genre: "lieux" | "personnes" | "videos" = "lieux") {
  const dossier = join(MOTION, "public/illus", genre, dossierNom);
  mkdirSync(dossier, { recursive: true });
  const fichierCredits = join(dossier, "credits.json");
  const credits: any[] = existsSync(fichierCredits) ? JSON.parse(readFileSync(fichierCredits, "utf8")) : [];
  return { dossier, credits, fichierCredits };
}

async function photos(q: string, dossierNom: string, n: number) {
  const images = (await chercherCommons(q)).slice(0, n);
  const { dossier, credits, fichierCredits } = enregistrer(dossierNom, images);
  for (const im of images) {
    const k = credits.length + 1;
    try {
      await telecharger(im.url, join(dossier, `${k}.jpg`));
      credits.push({ fichier: `illus/lieux/${dossierNom}/${k}.jpg`, credit: `${im.auteur} · ${im.licence} · Wikimedia Commons`, page: im.page, titre: im.titre, qualite: im.qualite });
      console.log(`${k}.jpg  ${im.qualite ? "★" : " "} ${im.titre}  (${im.auteur}, ${im.licence})`);
    } catch (e) { console.log("ÉCHEC", im.titre, (e as Error).message); }
  }
  writeFileSync(fichierCredits, JSON.stringify(credits, null, 1));
  indexer();
  console.log("→", dossier, "(regarder les images avant de les utiliser : une photo hors sujet ne s'utilise pas)");
}

/** Les photos d'une PERSONNE (la catégorie Commons à son nom : discours, cérémonies, meetings…), pour l'illustrer en situation. */
async function personne(nom: string, dossierNom: string, n: number) {
  const images = (await chercherCommons(nom, 50, true, 900)).slice(0, n);
  const { dossier, credits, fichierCredits } = enregistrer(dossierNom, images, "personnes");
  for (const im of images) {
    const k = credits.length + 1;
    try {
      await telecharger(im.url, join(dossier, `${k}.jpg`));
      credits.push({ fichier: `illus/personnes/${dossierNom}/${k}.jpg`, credit: `${im.auteur} · ${im.licence} · Wikimedia Commons`, page: im.page, titre: im.titre });
      console.log(`${k}.jpg  ${im.titre}  (${im.auteur}, ${im.licence})`);
    } catch (e) { console.log("ÉCHEC", im.titre, (e as Error).message); }
  }
  writeFileSync(fichierCredits, JSON.stringify(credits, null, 1));
  indexer();
  console.log("→", dossier, "(REGARDER chaque photo : la personne doit y être, dans le contexte dont parle le plan)");
}

/** Des VIDÉOS libres (Commons, version WebM ≤ 1080p) pour les fonds animés des reels. */
async function videos(q: string, dossierNom: string, n: number) {
  const u = new URL("https://commons.wikimedia.org/w/api.php");
  Object.entries({ action: "query", format: "json", generator: "search", gsrnamespace: "6", gsrsearch: `${q} filetype:video`, gsrlimit: "20",
    prop: "videoinfo", viprop: "url|extmetadata|size|derivatives" }).forEach(([k, v]) => u.searchParams.set(k, v));
  const j: any = await (await fetch(u, { headers: UA })).json();
  const liste = Object.values(j.query?.pages ?? {}).map((p: any) => {
    const vi = p.videoinfo?.[0] ?? {}, m = vi.extmetadata ?? {};
    const derive = (vi.derivatives ?? []).filter((d: any) => /webm/.test(d.type ?? d.src) && (d.height ?? 0) <= 1080 && (d.height ?? 0) >= 480)
      .sort((a: any, b: any) => (b.height ?? 0) - (a.height ?? 0))[0];
    return { titre: p.title, url: derive?.src, auteur: texte(m.Artist?.value) || "auteur inconnu", licence: texte(m.LicenseShortName?.value), page: vi.descriptionurl, duree: Number(vi.duration ?? 0) };
  }).filter(v => v.url && LICENCES_OK.test(v.licence)).slice(0, n);
  const { dossier, credits, fichierCredits } = enregistrer(dossierNom, [], "videos");
  for (const v of liste) {
    const k = credits.length + 1;
    try {
      let r: Response | null = null;
      for (let essai = 0; essai < 4; essai++) {
        await pause(essai ? 5000 * essai : 800);
        r = await fetch(v.url, { headers: UA });
        if (r.status !== 429 && r.status < 500) break;
      }
      if (!r || !r.ok) throw new Error(String(r?.status));
      writeFileSync(join(dossier, `${k}.webm`), Buffer.from(await r.arrayBuffer()));
      credits.push({ fichier: `illus/videos/${dossierNom}/${k}.webm`, credit: `${v.auteur} · ${v.licence} · Wikimedia Commons`, page: v.page, titre: v.titre, duree: v.duree });
      console.log(`${k}.webm  ${Math.round(v.duree)} s  ${v.titre}  (${v.auteur}, ${v.licence})`);
    } catch (e) { console.log("ÉCHEC", v.titre, (e as Error).message); }
    await pause(800);
  }
  writeFileSync(fichierCredits, JSON.stringify(credits, null, 1));
  indexer();
  console.log(liste.length ? `→ ${dossier}` : "Aucune vidéo sous licence libre pour cette recherche.");
}

/**
 * Enregistre une image ou une vidéo AUTORISÉE reçue hors de Commons (espace presse d'un parti, équipe de campagne,
 * Parlement européen…) : --ajouter <fichier> <lieux|personnes|videos> <dossier> "<crédit>" "<autorisation : qui, quand, comment>"
 */
function ajouter(source: string, genre: string, dossierNom: string, credit: string, autorisation: string) {
  if (!["lieux", "personnes", "videos"].includes(genre)) throw new Error("genre : lieux | personnes | videos");
  if (!existsSync(source)) throw new Error(`fichier introuvable : ${source}`);
  if (!credit || !autorisation) throw new Error("le crédit ET l'autorisation (qui, quand, comment) sont obligatoires");
  const { dossier, credits, fichierCredits } = enregistrer(dossierNom, [], genre as "lieux" | "personnes" | "videos");
  const ext = (source.match(/\.([a-z0-9]+)$/i)?.[1] ?? "bin").toLowerCase();
  const k = credits.length + 1;
  writeFileSync(join(dossier, `${k}.${ext}`), readFileSync(source));
  credits.push({ fichier: `illus/${genre}/${dossierNom}/${k}.${ext}`, credit, autorisation, ajoute_le: new Date().toISOString().slice(0, 10) });
  writeFileSync(fichierCredits, JSON.stringify(credits, null, 1));
  indexer();
  console.log(`→ illus/${genre}/${dossierNom}/${k}.${ext} (crédit : ${credit})`);
}

async function wiki(titre: string, dossierNom: string) {
  const r = await fetch(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(titre)}`, { headers: UA });
  const j: any = await r.json();
  const src: string | undefined = j.originalimage?.source;
  if (!src) { console.log("Pas d'image principale pour", titre); return; }
  const nom = decodeURIComponent(src.split("/").pop()!);
  const im = (await chercherCommons(`"${nom.replace(/\.[a-z]+$/i, "")}"`, 5)).find(i => i.titre.replace(/^File:|^Fichier:/, "") === nom);
  if (!im) { console.log("Image principale sans licence libre vérifiable :", nom); return; }
  const { dossier, credits, fichierCredits } = enregistrer(dossierNom, [im]);
  const k = credits.length + 1;
  await telecharger(im.url, join(dossier, `${k}.jpg`));
  credits.push({ fichier: `illus/lieux/${dossierNom}/${k}.jpg`, credit: `${im.auteur} · ${im.licence} · Wikimedia Commons`, page: im.page, titre: im.titre, qualite: im.qualite });
  writeFileSync(fichierCredits, JSON.stringify(credits, null, 1));
  indexer();
  console.log(`${k}.jpg  ${im.titre}  (${im.auteur}, ${im.licence}) → ${dossier}`);
}

async function main() {
  const [cmd, a, b, c, d, e] = process.argv.slice(2);
  if (cmd === "--ajouter" && a && b && c) return ajouter(a, b, c, d ?? "", e ?? "");
  if (cmd === "--partis") return partis();
  if (cmd === "--photos" && a && b) return photos(a, b, Number(c ?? 4));
  if (cmd === "--wiki" && a && b) return wiki(a, b);
  if (cmd === "--personne" && a && b) return personne(a, b, Number(c ?? 12));
  if (cmd === "--videos" && a && b) return videos(a, b, Number(c ?? 3));
  if (cmd === "--index") return indexer();
  console.log("Usage : --partis | --photos \"<recherche>\" <dossier> [n] | --wiki \"<Titre>\" <dossier> | --personne \"<Nom>\" <dossier> [n] | --videos \"<recherche>\" <dossier> [n]");
}
main().catch(e => { console.error(e); process.exitCode = 1; });
