import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

/**
 * Rose dessine avec l'« Atelier des templates LPCS » d'Hippolyte (30/11/2026) : une page HTML
 * autonome (polices, palettes, 198 objets, portraits et captures d'exemple intégrés) dont les
 * fonctions de dessin produisent chaque slide sur un canvas. L'atelier est LA référence du design :
 * quand Hippolyte le modifie, on le réimporte (scripts/visuels/importer-atelier.py, qui remplace le
 * logo par le temple sans flèche) et Rose suit, sans gabarit à réécrire.
 *
 * Ici, rien n'est retapé à la main : le projet (même format que « Enregistrer le projet » de
 * l'atelier) est rempli avec les textes de Basile, contrôlé par `validProject` de l'atelier, puis
 * chaque slide est exportée en JPEG (seul format accepté par l'API de publication d'Instagram).
 */
const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const ATELIER = join(RACINE, "assets/visuels/atelier/atelier-lpcs.html");

export type ThemeAtelier = { titre: string; source: string; mesures: { titre: string; detail: string }[] };
export type DonneesProgrammeAtelier = {
  prenom: string; nom: string;
  themes: ThemeAtelier[];
  palette: number;                       // index dans les 18 palettes de l'atelier
  famille?: "lisnard" | "villepin";      // composition (portrait et écrans inclinés, ou mosaïque)
  portrait?: string | null;              // URL ou data: du PNG détouré
  captures?: { fiche?: string | null; programme?: string | null; parcours?: string | null };   // URL ou data:
  edition?: string; intro?: string; accroche?: string; cloture?: string;
};
export type RenduAtelier = { slides: string[]; story: string | null; textesCoupes: number; objets: string[] };

/** Une image (URL http, fichier ou déjà data:) en data URI, comme l'atelier les attend. */
async function enDataUri(src?: string | null): Promise<string> {
  if (!src) return "";
  if (src.startsWith("data:")) return src;
  if (!/^https?:/i.test(src)) {   // fichier local (chemin ou file:)
    const chemin = src.startsWith("file:") ? fileURLToPath(src) : src;
    const type = /\.png$/i.test(chemin) ? "image/png" : /\.webp$/i.test(chemin) ? "image/webp" : "image/jpeg";
    return `data:${type};base64,${readFileSync(chemin).toString("base64")}`;
  }
  const r = await fetch(src);
  if (!r.ok) throw new Error(`image illisible (${r.status}) : ${src.slice(0, 80)}`);
  const type = (r.headers.get("content-type") || "image/png").split(";")[0];
  const sur = /png|webp|jpeg|avif/.test(type) ? type : "image/png";
  return `data:${sur};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`;
}

/** Ouvre l'atelier dans Chromium (une fois par lot de rendus). */
export async function ouvrirAtelier(options: { channel?: string } = {}) {
  const nav = await chromium.launch(options.channel ? { channel: options.channel } : {});
  const page = await nav.newPage({ viewport: { width: 1600, height: 1000 } });
  const erreurs: string[] = [];
  page.on("pageerror", e => erreurs.push(String(e).slice(0, 200)));
  await page.goto(pathToFileURL(ATELIER).href, { waitUntil: "load", timeout: 120_000 });
  await page.evaluate("document.fonts.ready");
  if (erreurs.length) throw new Error(`Atelier : ${erreurs[0]}`);
  return { page, fermer: () => nav.close() };
}

/** Les 18 palettes de l'atelier (pour proposer des couleurs pas encore publiées). */
export async function palettesAtelier(page: import("playwright").Page): Promise<{ id: number; nom: string; haut: string; bas: string; accent: string }[]> {
  return page.evaluate(`palettes.map(function(p){ return { id: p.id, nom: p.name, haut: p.hi, bas: p.lo, accent: p.accent }; })`) as any;
}

/**
 * Carrousel « Programme » dessiné par l'atelier : couverture, une slide par thème (2 ou 3 mesures ;
 * un thème plus long est coupé en deux slides), slide finale avec les captures du site ; et la
 * couverture au format 9:16 pour la story. L'objet de chaque slide est choisi dans la bibliothèque
 * de l'atelier d'après les mots-clés de son catalogue.
 */
export async function rendreProgrammeAtelier(d: DonneesProgrammeAtelier, sortie: string, options: { channel?: string } = {}): Promise<RenduAtelier> {
  mkdirSync(sortie, { recursive: true });
  const entree = {
    prenom: d.prenom, nom: d.nom, palette: d.palette, famille: d.famille ?? "lisnard",
    edition: d.edition, intro: d.intro, accroche: d.accroche, cloture: d.cloture,
    portrait: await enDataUri(d.portrait),
    fiche: "", programme: "", parcours: "",
    themes: d.themes,
  };
  // Jamais de cadre vide « Capture du programme » : une capture manquante est remplacée par une autre.
  const [f, pr, pa] = [await enDataUri(d.captures?.fiche), await enDataUri(d.captures?.programme), await enDataUri(d.captures?.parcours)];
  entree.fiche = f || pr || pa; entree.programme = pr || f || pa; entree.parcours = pa || pr || f;
  if (!entree.programme) throw new Error("aucune capture du site : la dernière slide serait vide");
  const { page, fermer } = await ouvrirAtelier(options);
  try {
    const r: any = await page.evaluate(`(async function(e){
      var p = structuredClone(project);
      function plat(t){ return String(t||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase(); }
      // Objet de la bibliothèque : le plus de mots-clés du catalogue présents dans le thème. Les objets
      // thématiques d'abord ; une institution (Bercy, Matignon…) seulement si son NOM est dans le texte.
      var items = (assets.catalogue.items||[]).filter(function(i){ return Object.prototype.hasOwnProperty.call(assets.objects, i.id); });
      function mot(m){ return plat(m).replace(/[^a-z0-9]+/g,' ').trim(); }
      function objetPour(texte){
        var t = ' ' + mot(texte) + ' ', best = '', score = 0;
        items.forEach(function(i){
          var s = 0, theme = i.category === 'themes';
          if (!theme && t.indexOf(' ' + mot(i.label)) < 0) return;
          [i.label].concat(i.tags||[]).forEach(function(m){ var w = mot(m); if (w.length > 2 && t.indexOf(' ' + w) >= 0) s += w.split(' ').length; });
          s = s * (theme ? 1.5 : 1);
          if (s > score) { score = s; best = i.id; }
        });
        return best || '01';
      }
      p.family = e.famille; p.format = 'instagram'; p.palette = e.palette;
      p.first = e.prenom; p.last = e.nom;
      if (e.edition) p.edition = e.edition; if (e.intro) p.intro = e.intro; if (e.accroche) p.coverCTA = e.accroche; if (e.cloture) p.closing = e.cloture;
      p.portrait = e.portrait || ''; p.pX = 0; p.pY = 0; p.pScale = 100; p.mono = true;
      // Portrait plus large que ceux des exemples : on le réduit pour qu'il ne passe pas sous le titre
      // (l'atelier le pose en bas à droite sur 1 010 px de haut ; 640 px de large au plus).
      if (p.portrait) {
        var im = new Image(); im.src = p.portrait; await im.decode();
        var large = im.width * 1010 / im.height;
        if (large > 640) p.pScale = Math.max(20, Math.round(640 / large * 100));
      }
      p.fiche = e.fiche || ''; p.programme = e.programme || ''; p.parcours = e.parcours || '';
      var slides = [];
      e.themes.forEach(function(th){
        var m = th.mesures.map(function(x){ return [x.titre, x.detail]; });
        var lots = m.length <= 3 ? [m] : m.length === 4 ? [m.slice(0,2), m.slice(2)] : [m.slice(0,3), m.slice(3,6)];
        lots.forEach(function(lot){ if (lot.length >= 2) slides.push({ title: th.titre.toUpperCase(), source: th.source.toUpperCase(), object: objetPour(th.titre + ' ' + lot.map(function(x){return x[0];}).join(' ')), custom: '', measures: lot }); });
      });
      p.slides = slides.slice(0, 24);
      if (!validProject(p)) return { erreur: 'projet refusé par l’atelier (validProject)' };
      var c = document.createElement('canvas'), out = [], coupes = 0;
      for (var n = 0; n < p.slides.length + 2; n++) { if (await paint(c, p, n)) coupes++; out.push(c.toDataURL('image/jpeg', 0.93)); }
      var s = structuredClone(p); s.format = 'tiktok';
      await paint(c, s, 0);
      return { slides: out, story: c.toDataURL('image/jpeg', 0.93), coupes: coupes, objets: p.slides.map(function(x){ return x.object; }) };
    })(${JSON.stringify(entree)})`);
    if (r.erreur) throw new Error(`Atelier : ${r.erreur}`);
    const ecrire = (data: string, nom: string) => { const f = join(sortie, nom); writeFileSync(f, Buffer.from(data.split(",")[1], "base64")); return f; };
    return {
      slides: (r.slides as string[]).map((s, i) => ecrire(s, `${String(i + 1).padStart(2, "0")}.jpg`)),
      story: r.story ? ecrire(r.story, "story.jpg") : null,
      textesCoupes: r.coupes, objets: r.objets,
    };
  } finally {
    await fermer();
  }
}
