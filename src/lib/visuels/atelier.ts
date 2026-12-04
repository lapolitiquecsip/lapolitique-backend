import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import type { ActuAtelier } from "../basile.js";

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
/** Un texte qui ne tient pas à pleine taille dans l'atelier (mesuré pendant le dessin). */
export type TropLong = { theme: number; mesure: number; champ: "titre" | "detail"; texte: string; taille: number; attendue: number };
export type RenduAtelier = { slides: string[]; story: string | null; textesCoupes: number; objets: string[]; tropLongs: TropLong[] };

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

/**
 * Objet de la bibliothèque de l'atelier pour un texte : le plus de mots-clés du catalogue présents.
 * Les objets thématiques d'abord ; une institution (Bercy, Matignon…) seulement si son NOM est dans le
 * texte. `objetPour(texte, exclus, defaut)` : `exclus` = objets déjà pris dans ce post.
 */
export const OBJET_POUR = `
      function plat(t){ return String(t||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase(); }
      var items = (assets.catalogue.items||[]).filter(function(i){ return Object.prototype.hasOwnProperty.call(assets.objects, i.id); });
      function mot(m){ return plat(m).replace(/[^a-z0-9]+/g,' ').trim(); }
      function objetPour(texte, exclus, defaut){
        var t = ' ' + mot(texte) + ' ', best = '', score = 0;
        items.forEach(function(i){
          if (exclus && exclus.indexOf(i.id) >= 0) return;
          var s = 0, theme = i.category === 'themes';
          if (!theme && t.indexOf(' ' + mot(i.label)) < 0) return;
          [i.label].concat(i.tags||[]).forEach(function(m){ var w = mot(m); if (w.length > 2 && t.indexOf(' ' + w) >= 0) s += w.split(' ').length; });
          s = s * (theme ? 1.5 : 1);
          if (s > score) { score = s; best = i.id; }
        });
        return best || (defaut === undefined ? '01' : defaut);
      }`;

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

export type CouleurAtelier = { id: string; nom: string; rvb: [number, number, number] };

/**
 * Les palettes PROFONDES de l'atelier (fond foncé, texte clair : consigne d'Hippolyte du 27/11, « fond
 * profond + surlignage clair »), avec la couleur moyenne de leur fond pour les comparer aux posts déjà
 * publiés. `programme` : index dans les 18 palettes (carrousels programme) ; `post` : identifiant des
 * palettes de l'onglet « Posts Instagram » (mêmes couleurs, adoucies en papier).
 */
export async function couleursAtelier(options: { channel?: string } = {}): Promise<{ programme: CouleurAtelier[]; post: CouleurAtelier[] }> {
  const { page, fermer } = await ouvrirAtelier(options);
  try {
    const r: any = await page.evaluate(`({
      programme: palettes.map(function(p, i){ return { id: String(i), nom: p.name, hi: p.hi, lo: p.lo, sombre: parseInt(p.ink.slice(1,3),16) > 150 }; }),
      post: postPalettes.map(function(p){ return { id: p.id, nom: p.name, hi: p.hi, lo: p.lo || p.hi, sombre: !!p.dark }; })
    })`);
    const rvb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const moyenne = (a: string, b: string) => rvb(a).map((v, k) => Math.round((v + rvb(b)[k]) / 2)) as [number, number, number];
    const garder = (l: any[]) => l.filter(p => p.sombre).map(p => ({ id: p.id, nom: p.nom, rvb: moyenne(p.hi, p.lo) }));
    return { programme: garder(r.programme), post: garder(r.post) };
  } finally {
    await fermer();
  }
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
      ${OBJET_POUR}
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
      var slides = [], carte = [];
      e.themes.forEach(function(th, ti){
        var m = th.mesures.map(function(x){ return [x.titre, x.detail]; });
        var lots = m.length <= 3 ? [m] : m.length === 4 ? [m.slice(0,2), m.slice(2)] : [m.slice(0,3), m.slice(3,6)];
        var debut = 0;
        lots.forEach(function(lot){ var o = debut; debut += lot.length; if (lot.length >= 2) { carte.push({ theme: ti, debut: o }); slides.push({ title: th.titre.toUpperCase(), source: th.source.toUpperCase(), object: objetPour(th.titre + ' ' + lot.map(function(x){return x[0];}).join(' ')), custom: '', measures: lot }); } });
      });
      p.slides = slides.slice(0, 24);
      if (!validProject(p)) return { erreur: 'projet refusé par l’atelier (validProject)' };
      // Mesure : l'atelier rétrécit seul un titre (fonction title) ou un détail (body → title en x = 152)
      // qui ne tient pas. On relève la taille obtenue pour chaque mesure des slides de thème.
      var origine = title, cur = -1, mesure = -1, releve = [];
      window.title = function(ctx, s, x, y, size, max){
        var r = origine.apply(this, arguments);
        if (cur > 0 && x === 151) { mesure++; releve.push({ n: cur, m: mesure, champ: 'titre', texte: s, taille: r && r.size || size, attendue: size }); }
        else if (cur > 0 && x === 152 && mesure >= 0) releve.push({ n: cur, m: mesure, champ: 'detail', texte: s, taille: size, attendue: p.family === 'villepin' ? 39 : 37 });
        return r;
      };
      var c = document.createElement('canvas'), out = [], coupes = 0;
      for (var n = 0; n < p.slides.length + 2; n++) {
        cur = n <= p.slides.length ? n : -1; mesure = -1;
        if (await paint(c, p, n)) coupes++; out.push(c.toDataURL('image/jpeg', 0.93));
      }
      cur = -1; window.title = origine;
      var trop = [], vu = {};
      releve.forEach(function(r){
        var ok = r.champ === 'titre' ? r.taille >= 0.88 * r.attendue : r.taille >= 0.86 * r.attendue;
        var cle = r.n + '-' + r.m + '-' + r.champ;
        if (!ok && !vu[cle]) { vu[cle] = 1; var k = carte[r.n - 1]; trop.push({ theme: k.theme, mesure: k.debut + r.m, champ: r.champ, texte: r.texte, taille: Math.round(r.taille), attendue: r.attendue }); }
      });
      // Story 9:16 : le portrait, calé en bas à droite, montait sur la phrase d'accroche (02/12) : un peu plus petit.
      var s = structuredClone(p); s.format = 'tiktok'; s.pScale = Math.max(20, Math.round(p.pScale * 0.82));
      await paint(c, s, 0);
      return { slides: out, story: c.toDataURL('image/jpeg', 0.93), coupes: coupes, objets: p.slides.map(function(x){ return x.object; }), trop: trop };
    })(${JSON.stringify(entree)})`);
    if (r.erreur) throw new Error(`Atelier : ${r.erreur}`);
    const ecrire = (data: string, nom: string) => { const f = join(sortie, nom); writeFileSync(f, Buffer.from(data.split(",")[1], "base64")); return f; };
    return {
      slides: (r.slides as string[]).map((s, i) => ecrire(s, `${String(i + 1).padStart(2, "0")}.jpg`)),
      story: r.story ? ecrire(r.story, "story.jpg") : null,
      textesCoupes: r.coupes, objets: r.objets, tropLongs: r.trop ?? [],
    };
  } finally {
    await fermer();
  }
}

/**
 * Carrousel programme AJUSTÉ : si un texte ne tient pas à pleine taille, Basile le raccourcit (sans
 * toucher aux faits) et Rose redessine ; deux tours au plus. Ce qui reste trop long est signalé.
 */
export async function rendreProgrammeAjuste(d: DonneesProgrammeAtelier, sortie: string, options: { channel?: string } = {}) {
  const { raccourcir } = await import("../basile.js");
  let themes = d.themes.map(t => ({ ...t, mesures: t.mesures.map(m => ({ ...m })) }));
  let rendu = await rendreProgrammeAtelier({ ...d, themes }, sortie, options);
  for (let tour = 0; tour < 2 && rendu.tropLongs.length; tour++) {
    const items = rendu.tropLongs.map((t, i) => {
      const m = themes[t.theme]?.mesures[t.mesure];
      const texte = t.champ === "titre" ? m?.titre ?? "" : m?.detail ?? "";
      return { id: `${t.theme}.${t.mesure}.${t.champ}`, texte, max: Math.max(10, Math.floor(texte.length * Math.min(0.85, (t.taille / t.attendue) * 0.95))), nature: t.champ === "titre" ? "titre de mesure" : "explication" };
    }).filter(i => i.texte);
    // Le modèle gratuit répond parfois à côté (réponse rejetée par les contrôles) : un second essai.
    let courts = await raccourcir(items);
    if (!Object.keys(courts).length) courts = await raccourcir(items);
    if (!Object.keys(courts).length) break;
    for (const [id, texte] of Object.entries(courts)) {
      const [ti, mi, champ] = id.split(".");
      const m = themes[Number(ti)]?.mesures[Number(mi)];
      if (m) champ === "titre" ? (m.titre = texte) : (m.detail = texte);
    }
    rendu = await rendreProgrammeAtelier({ ...d, themes }, sortie, options);
  }
  return { ...rendu, themes, aVerifier: rendu.tropLongs.map(t => `Texte rétréci dans l'atelier (${t.taille}/${t.attendue} px) : « ${t.texte.slice(0, 60)} »`) };
}

/* ───────────────────────── Actu : onglet « Posts Instagram › Post explicatif » ───────────────────────── */

export type RenduActuAtelier = { slides: string[]; objets: string[]; erreur: string | null };

/**
 * Carrousel d'actu dessiné par l'atelier, modèle « Post explicatif » : le projet est ouvert comme avec
 * « Ouvrir un projet », exporté comme avec « Exporter le carrousel ZIP » (les fonctions de cet onglet ne
 * sont pas globales), puis chaque PNG est converti en JPEG. Images : UNIQUEMENT la bibliothèque de
 * l'atelier (décision d'Hippolyte du 30/11), choisies par les mots-clés de son catalogue — un objet sur
 * la couverture (en bas à droite), et sur les slides « points clés » / « chiffres clés » qui en trouvent
 * un. La slide finale Premium de son exemple est gardée telle quelle. `erreur` : texte trop long pour
 * l'atelier (« Raccourcis le texte « … » ») ou projet refusé ; rien n'est alors dessiné.
 */
export async function rendreActuAtelier(a: ActuAtelier, palette: string, sortie: string, options: { channel?: string; sourceUrl?: string | null } = {}): Promise<RenduActuAtelier> {
  mkdirSync(sortie, { recursive: true });
  const { page, fermer } = await ouvrirAtelier(options);
  try {
    const donnees = { slides: a.slides, palette, sourceUrl: /^https?:\/\//.test(options.sourceUrl ?? "") ? options.sourceUrl : "" };
    // Le projet est complété dans la page (objets, slide Premium de l'exemple), puis ouvert par le bouton.
    const projet: any = await page.evaluate(`(function(a){
      ${OBJET_POUR}
      var ex = JSON.parse(document.getElementById('explain-example-data').textContent);
      var pris = [];
      var slides = a.slides.map(function(s, n){
        var texte = [s.kicker, s.title, s.accent, s.intro].concat((s.rows||[]).map(function(r){ return r.title + ' ' + (r.body||''); })).join(' ');
        var art = '';
        if (n === 0 || s.layout === 'list' || s.layout === 'facts') art = objetPour(texte, pris, '');
        if (n === 0 && !art) art = objetPour(texte, [], '01');
        if (art) pris.push(art);
        var o = { layout: s.layout, label: String(s.kicker || s.title).slice(0, 55), kicker: s.kicker, title: s.title, intro: s.intro || '',
          note: s.note || '', source: s.source || '', sourceUrl: a.sourceUrl || '', art: art };
        if (n === 0) o.accent = s.accent || '';
        else { o.noteTitle = s.noteTitle || ''; o.rows = (s.rows||[]).map(function(r){ return { value: r.value || '', title: r.title, body: r.body || '' }; }); }
        return o;
      });
      return { kind: ex.kind, palette: a.palette, series: ex.series, url: ex.url, slides: slides, premium: ex.premium };
    })(${JSON.stringify(donnees)})`);
    await page.locator("#explain-file").setInputFiles({ name: "projet.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(projet)) });
    const r: any = await page.evaluate(`(async function(){
      var notice = document.getElementById('explain-notice');
      await new Promise(function(ok){ setTimeout(ok, 400); });
      if (notice.classList.contains('warning')) return { erreur: notice.textContent };
      var zip = null;
      window.saveBlob = function(data){ zip = data; };
      document.getElementById('explain-export-all').click();
      for (var t = 0; t < 900 && !zip; t++) {
        await new Promise(function(ok){ setTimeout(ok, 100); });
        if (notice.classList.contains('warning')) return { erreur: notice.textContent };
      }
      if (!zip) return { erreur: 'export de l’atelier sans réponse' };
      var z = await JSZip.loadAsync(zip);
      var noms = Object.keys(z.files).filter(function(n){ return /\.png$/.test(n); }).sort();
      var c = document.createElement('canvas'), out = [];
      for (var i = 0; i < noms.length; i++) {
        var im = await createImageBitmap(await z.file(noms[i]).async('blob'));
        c.width = im.width; c.height = im.height;
        c.getContext('2d').drawImage(im, 0, 0);
        out.push(c.toDataURL('image/jpeg', 0.93));
      }
      return { slides: out };
    })()`);
    const objets = projet.slides.map((x: any) => x.art).filter(Boolean);
    if (r.erreur) return { slides: [], objets, erreur: String(r.erreur) };
    const slides = (r.slides as string[]).map((d, i) => { const f = join(sortie, `${String(i + 1).padStart(2, "0")}.jpg`); writeFileSync(f, Buffer.from(d.split(",")[1], "base64")); return f; });
    return { slides, objets, erreur: null };
  } finally {
    await fermer();
  }
}

/**
 * Actu AJUSTÉE : quand l'atelier refuse un texte trop long (« Raccourcis le texte « … » »), Basile le
 * raccourcit sans toucher aux faits et Rose redessine ; quatre essais au plus. Renvoie le texte final.
 */
export async function rendreActuAjuste(a: ActuAtelier, palette: string, sortie: string, options: { channel?: string; sourceUrl?: string | null } = {}) {
  const { raccourcir } = await import("../basile.js");
  const texte: ActuAtelier = structuredClone(a);
  const champs = () => texte.slides.flatMap((s: any, i) => [
    ...["intro", "note"].filter(k => s[k]).map(k => ({ id: `${i}.${k}`, get: (): string => s[k], set: (v: string) => { s[k] = v; } })),
    ...(s.rows ?? []).filter((r: any) => r.body).map((r: any, j: number) => ({ id: `${i}.${j}.body`, get: (): string => r.body, set: (v: string) => { r.body = v; } })),
  ]);
  for (let essai = 0; essai < 4; essai++) {
    const r = await rendreActuAtelier(texte, palette, sortie, options);
    const m = /Raccourcis le texte « (.+?)… »/.exec(r.erreur ?? "");
    if (!m || essai === 3) return { ...r, texte };
    const c = champs().find(x => x.get().startsWith(m[1]));
    if (!c) return { ...r, texte };
    const actuel = c.get(), max = Math.floor(actuel.length * 0.8);
    const court = (await raccourcir([{ id: c.id, texte: actuel, max, nature: "explication" }]))[c.id];
    // Le modèle n'a pas su : on garde les phrases entières qui tiennent (jamais un mot coupé).
    c.set(court ?? (actuel.slice(0, max).replace(/[^.!?]*$/, "").trim() || `${actuel.slice(0, max).replace(/\s+\S*$/, "")}.`));
    texte.a_verifier = [...texte.a_verifier, `Texte raccourci pour tenir dans l'atelier : « ${c.get().slice(0, 60)} »`];
  }
  return { slides: [] as string[], objets: [] as string[], erreur: "texte trop long", texte };
}
