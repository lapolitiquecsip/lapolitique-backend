import { echapper, logo, type Page } from "./charte.js";

/**
 * Carrousels d'ACTUALITÉ de Rose, v4 (28/11/2026), d'après les posts d'Hippolyte et sa consigne
 * ChatGPT adaptée (docs/consigne-instagram-hors-programmes.md) :
 *   A « Rubrique » (posts LOCAL, EUROPE, SÉNAT) : grand titre, 2e ligne surlignée, sous-titre ;
 *   B « Chiffre »  (post Chômage) : titre, grand chiffre surligné, précision ;
 *   C « Papier déchiré » (post Sécu, CNEWS) : bandes noires déchirées, étiquettes menthe.
 * Sur la couverture, l'ILLUSTRATION envoyée par Hippolyte sur WhatsApp (bâtiment, lieu, objet) part
 * du coin bas-droit : 45-60 % de la largeur, 28-42 % de la hauteur, bas collé au bord, peut sortir à
 * droite ; le texte reste en colonne à gauche ; source et site en bas à gauche, hors de l'image.
 * Les slides intérieures gardent la grille et les couleurs, sans image (« la slide de vote peut
 * consacrer toute sa surface aux résultats »). Textes échappés ; un bloc absent n'est pas dessiné.
 */
const NAVY = "#0A1628";
const NOIR = "#0B0B12";

export type PaletteActu = {
  libelle: string; fond: string; titre: string; ligne2: string; surligne: string; surTexte: string; accent: string; sous: string;
  logoFond: string; logoTemple: string; etiquette: string; etiqTexte: string; site: string; siteTexte: string; traits: string;
};
const p = (libelle: string, fond: string, o: Partial<PaletteActu>): PaletteActu => ({
  libelle, fond, titre: "#fff", ligne2: NAVY, surligne: "#8FF0CF", surTexte: NAVY, accent: "#8FF0CF", sous: "#fff",
  logoFond: NAVY, logoTemple: fond, etiquette: NAVY, etiqTexte: "#fff", site: "#8FF0CF", siteTexte: NAVY, traits: "#fff", ...o,
});
/** Couleurs de rubrique et associations de la consigne (§ 2). */
export const PALETTES_ACTU = {
  senat: p("Rose Sénat", "#F0185F", { titre: "#FFF6E8", logoFond: "#C20F4B", logoTemple: "#fff", site: "#FFF6E8" }),
  assemblee: p("Bleu Assemblée", "#2449D8", { ligne2: "#D8F36A", surligne: "#D8F36A", accent: "#D8F36A", logoTemple: "#D8F36A", site: "#D8F36A", traits: "#D8F36A" }),
  magenta: p("Magenta", "#ED0078", { surligne: "#A8F0B0", accent: "#A8F0B0", logoFond: "#B5005C", logoTemple: "#fff", site: "#A8F0B0" }),
  cyan: p("Cyan Europe", "#00C2FA", { surligne: NAVY, surTexte: "#fff", sous: NAVY, logoTemple: "#00C2FA" }),
  menthe: p("Menthe", "#B4E9D0", { titre: NAVY, surligne: "#2FCB8B", accent: "#2BD49E", sous: NAVY, logoTemple: "#B4E9D0" }),
  executif: p("Jaune Exécutif", "#FFD23F", { titre: NAVY, surligne: NAVY, surTexte: "#FFD23F", accent: NAVY, sous: NAVY, logoTemple: "#FFD23F", site: NAVY, siteTexte: "#FFD23F", traits: NAVY }),
  corail: p("Corail", "#FC5B3B", { logoFond: "#B83A22", logoTemple: "#fff" }),
  electrique: p("Bleu électrique", "#0033FD", { logoFond: "#001A99", logoTemple: "#fff" }),
  violet: p("Violet", "#6636BE", { ligne2: "#EACDFF", surligne: "#EACDFF", surTexte: "#2A0F5C", accent: "#EACDFF", logoFond: "#2A0F5C", logoTemple: "#EACDFF", site: "#EACDFF", traits: "#EACDFF" }),
  sapin: p("Vert sapin", "#075E50", { ligne2: "#D4F294", surligne: "#D4F294", surTexte: "#053D34", accent: "#D4F294", logoFond: "#053D34", logoTemple: "#D4F294", site: "#D4F294", traits: "#D4F294" }),
  terracotta: p("Terracotta", "#AA412F", { titre: "#FFF4E2", ligne2: "#FFDEA8", surligne: "#FFDEA8", surTexte: "#4A1A10", accent: "#FFDEA8", logoFond: "#4A1A10", logoTemple: "#FFDEA8", site: "#FFDEA8", traits: "#FFDEA8" }),
  petrole: p("Pétrole", "#07576B", { ligne2: "#9CEAD9", surligne: "#9CEAD9", surTexte: "#03323E", accent: "#9CEAD9", logoFond: "#03323E", logoTemple: "#9CEAD9", site: "#9CEAD9", traits: "#9CEAD9" }),
  brun: p("Brun", "#3A180F", { titre: "#F7B6C8", ligne2: "#fff", surligne: "#FF8A3D", surTexte: "#3A180F", accent: "#FF8A3D", logoFond: "#1E0B06", logoTemple: "#F7B6C8", site: "#FF8A3D", traits: "#FF8A3D" }),
} as const;
export type NomPaletteActu = keyof typeof PALETTES_ACTU;
export type Pattern = "A" | "B" | "C";

export type BlocActu =
  | { genre: "etiquette"; texte: string } | { genre: "titre"; lignes: string[]; suite?: string } | { genre: "chiffre"; valeur: string; texte: string }
  | { genre: "paragraphe"; texte: string } | { genre: "conclusion"; texte: string };
export type SlideActu = { blocs: BlocActu[]; source?: string };
/** L'illustration d'Hippolyte : URL (PNG à fond transparent après détourage) et rapport largeur/hauteur. */
export type Illustration = { src: string; ratio: number; credit?: string };

const FILTRE = `<svg width="0" height="0" style="position:absolute"><defs><filter id="dch" x="-5%" y="-20%" width="110%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.055 0.09" numOctaves="3" seed="7"/><feDisplacementMap in="SourceGraphic" scale="14"/></filter><filter id="dch2" x="-5%" y="-20%" width="110%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.07 0.05" numOctaves="3" seed="3"/><feDisplacementMap in="SourceGraphic" scale="12"/></filter></defs></svg>`;
const LOGO_ORIGINE = `<svg viewBox="0 0 512 512" style="width:84px;height:84px;flex:none"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F2215E"/><stop offset=".5" stop-color="#DD239F"/><stop offset="1" stop-color="#BA14D0"/></linearGradient></defs><rect width="512" height="512" rx="115" fill="url(#lg)"/><path d="M 256 150 L 372 232 L 140 232 Z" fill="none" stroke="#fff" stroke-width="26" stroke-linejoin="round"/><g fill="#fff"><rect x="165" y="262" width="26" height="118" rx="13"/><rect x="217" y="262" width="26" height="118" rx="13"/><rect x="269" y="262" width="26" height="118" rx="13"/><rect x="321" y="262" width="26" height="118" rx="13"/></g><rect x="120" y="392" width="272" height="28" rx="14" fill="#fff"/></svg>`;
const pagination = (i: number, n: number) => `${String(i).padStart(2, "0")} / ${String(n).padStart(2, "0")}`;

/** Taille et position de l'illustration (consigne § 3.4). */
function placer(img: Illustration) {
  const r = Math.max(0.4, img.ratio || 1.4);
  let h = Math.min(560, Math.round(650 / r)), sortie = 0;
  if (r > 2.2) { h = 430; sortie = Math.round(h * r) - 650; }
  h = Math.max(300, h);
  const l = Math.round(h * r);
  return { h, l, sortie, gauche: 1080 + sortie - l };
}
const traits = (c: string, g: number, h: number, l: number) =>
  `<svg viewBox="0 0 60 44" style="position:absolute;z-index:3;width:56px;left:${Math.round(g + Math.min(l, 650) * 0.62)}px;top:${1350 - h - 60}px" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round"><path d="M10 36 L4 22"/><path d="M30 30 L30 8"/><path d="M50 36 L57 22"/></svg>`;
const illustration = (img: Illustration, contour = false) => {
  const { h, l, sortie } = placer(img);
  return `<img class="illustration" src="${img.src}" style="position:absolute;z-index:1;bottom:0;right:${-sortie}px;height:${h}px;width:${l}px;object-fit:contain;object-position:right bottom${contour ? ";filter:drop-shadow(3px 0 0 #FFF8EC) drop-shadow(-3px 0 0 #FFF8EC) drop-shadow(0 -3px 0 #FFF8EC)" : ""}">`;
};
const credit = (t?: string) => t ? `<div style="position:absolute;right:14px;bottom:8px;z-index:6;font-size:14px;font-weight:500;color:#fff;background:rgba(0,0,0,.45);padding:3px 8px 1px">${echapper(t)}</div>` : "";

function blocsDe(s: SlideActu) {
  const b = (g: string) => s.blocs.find(x => x.genre === g) as any;
  return { etiquette: b("etiquette")?.texte as string | undefined, titre: (b("titre")?.lignes ?? []) as string[], suite: b("titre")?.suite as string | undefined,
    chiffre: b("chiffre") as { valeur: string; texte: string } | undefined, paragraphes: s.blocs.filter(x => x.genre === "paragraphe").map((x: any) => x.texte as string),
    conclusion: b("conclusion")?.texte as string | undefined };
}

/** Pied commun A/B : étiquette de source sombre + site, en bas à gauche (largeur bornée par l'image). */
const pied = (c: PaletteActu, source: string | undefined, largeur: number) => `
<div style="position:absolute;left:62px;bottom:108px;z-index:5;max-width:${largeur}px;background:${c.etiquette};color:${c.etiqTexte};font-weight:800;font-size:23px;line-height:1.15;text-transform:uppercase;padding:10px 14px 6px">${echapper(source ? `Source : ${source}` : "")}</div>
<div style="position:absolute;left:62px;bottom:46px;z-index:5;background:${c.site};color:${c.siteTexte};font-weight:800;font-size:36px;padding:8px 14px 2px">lapolitiquecestsimple.fr</div>`;
const entete = (c: PaletteActu, rubrique: string, page: string) =>
  `<div style="display:flex;align-items:center;gap:22px">${logo(c.logoFond, c.logoTemple, "logo")}<div class="A" style="font-size:52px;color:${c.titre}">${echapper(rubrique)}</div><div style="margin-left:auto;font-weight:800;font-size:26px;color:${c.titre}">${page}</div></div>`;
const section = (c: PaletteActu, contenu: string) =>
  `${FILTRE}<section class="slide carre" style="--fond:${c.fond};padding:0;color:${c.titre}">${contenu}</section>`;

/** Couverture A « Rubrique ». */
function couvertureA(c: PaletteActu, s: SlideActu, rubrique: string, img: Illustration | null, page: string) {
  const b = blocsDe(s);
  const pl = img ? placer(img) : null;
  const colonne = pl ? Math.max(520, pl.gauche - 62 - 40) : 950;
  const [l1, ...reste] = b.titre.length ? b.titre : [b.etiquette ?? ""];
  return section(c, `${img ? illustration(img) + traits(c.traits, pl!.gauche, pl!.h, pl!.l) : ""}
<div class="corps" style="position:relative;z-index:3;padding:56px 62px 0;flex:none">
  ${entete(c, b.etiquette ?? rubrique, page)}
  <div style="margin-top:26px"><div class="A" data-remplir="190" style="line-height:.98;color:${c.titre}">${echapper(l1)}</div>
  ${reste.length ? `<div style="margin-top:6px"><div class="A" data-remplir="150" data-marge="30" style="line-height:1.02;color:${c.surTexte};background:${c.surligne};padding:4px 18px 0;margin-left:-6px">${echapper(reste.join(" "))}</div></div>` : ""}</div>
  ${b.suite ? `<div style="font-weight:800;font-size:44px;margin-top:14px;color:${c.titre}">${echapper(b.suite)}</div>` : ""}
  <div style="width:130px;height:16px;background:${c.accent};margin:30px 0 22px"></div>
  ${b.paragraphes.map(t => `<div data-ajuster style="font-weight:700;font-size:38px;line-height:1.2;max-width:${colonne}px;color:${c.sous};margin-bottom:12px">${echapper(t)}</div>`).join("")}
</div>
${pied(c, s.source, pl ? pl.gauche - 62 - 30 : 900)}${credit(img?.credit)}`);
}

/** Couverture B « Chiffre ». */
function couvertureB(c: PaletteActu, s: SlideActu, rubrique: string, img: Illustration | null, page: string) {
  const b = blocsDe(s);
  const pl = img ? placer(img) : null;
  const colonne = pl ? Math.max(520, pl.gauche - 62 - 40) : 950;
  const ch = b.chiffre;
  const fort = ch ? (ch.texte && ch.texte.length <= 10 ? `${ch.valeur} ${ch.texte}` : ch.valeur) : "";
  const precision = ch && fort === ch.valeur ? ch.texte : "";
  return section(c, `${img ? illustration(img) + traits(c.traits, pl!.gauche, pl!.h, pl!.l) : ""}
<div class="corps" style="position:relative;z-index:3;padding:56px 62px 0;flex:none">
  ${entete(c, b.etiquette ?? rubrique, page)}
  <div style="margin-top:28px"><div class="A" data-remplir="175" style="line-height:1;color:${c.titre}">${echapper(b.titre.join(" "))}</div></div>
  ${fort ? `<div style="margin-top:14px"><div class="A" data-remplir="210" data-marge="60" style="line-height:1.02;background:${c.surligne};color:${c.surTexte};padding:8px 26px 0;margin-left:-4px">${echapper(fort)}</div></div>` : ""}
  <div style="width:130px;height:16px;background:${c.accent};margin:30px 0 20px"></div>
  ${precision ? `<div data-ajuster style="font-weight:800;font-size:44px;line-height:1.15;color:${c.sous};max-width:${colonne}px">${echapper(precision)}</div>` : ""}
  ${b.paragraphes.map(t => `<div data-ajuster style="font-weight:600;font-size:34px;line-height:1.25;margin-top:8px;max-width:${colonne}px;color:${c.sous}">${echapper(t)}</div>`).join("")}
</div>
${pied(c, s.source, pl ? pl.gauche - 62 - 30 : 900)}${credit(img?.credit)}`);
}

const bande = (t: string, fond: string, texte: string, taille: number, variante = 1, data = true) =>
  `<div style="position:relative;display:inline-block;align-self:flex-start;padding:6px 22px 0;margin:5px 0;color:${texte}"><span style="position:absolute;inset:0;background:${fond};filter:url(#dch${variante === 2 ? "2" : ""});z-index:-1"></span><span class="A" ${data ? "data-ajuster" : ""} style="font-size:${taille}px;line-height:1.05">${echapper(t)}</span></div>`;

/** Couverture et slides C « Papier déchiré » (même tête sur toutes les slides). */
function slideC(c: PaletteActu, s: SlideActu, img: Illustration | null, page: string, couverture: boolean) {
  const b = blocsDe(s);
  const pl = img ? placer(img) : null;
  const colonne = pl ? Math.max(520, pl.gauche - 56 - 40) : 940;
  return section(c, `${img ? illustration(img, true) + traits(c.accent, pl!.gauche, pl!.h, pl!.l) : ""}
<div class="corps" style="position:relative;z-index:3;padding:52px 56px 0;display:flex;flex-direction:column;flex:none">
  <div style="display:flex;align-items:center;gap:20px">${LOGO_ORIGINE}<div style="width:4px;height:84px;background:#fff"></div><div class="A" style="font-size:50px;line-height:.98;color:#fff">La politique<br>c’est simple</div><div style="margin-left:auto;background:rgba(0,0,0,.35);border-radius:30px;padding:10px 20px 6px;font-weight:800;font-size:28px;color:#fff">${page}</div></div>
  ${b.etiquette ? `<div style="margin-top:26px;display:flex">${bande(b.etiquette, c.accent, NOIR, 46)}</div>` : ""}
  <div style="display:flex;flex-direction:column;margin-top:8px">${b.titre.map((l, i) => bande(l, NOIR, "#fff", couverture ? 118 : 96, i % 2 ? 2 : 1)).join("")}</div>
  ${b.suite ? `<div style="font-weight:800;font-size:46px;margin-top:6px;color:#fff">${echapper(b.suite)}</div>` : ""}
  ${b.chiffre ? `<div style="display:flex;align-items:center;gap:28px;margin-top:20px">${bande(b.chiffre.valeur, c.accent, NOIR, 150, 1)}<div data-ajuster style="font-weight:800;font-size:44px;line-height:1.12;color:#fff;max-width:${colonne - 300}px">${echapper(b.chiffre.texte)}</div></div>` : ""}
  ${b.paragraphes.map(t => `<div data-ajuster style="font-weight:800;font-size:38px;line-height:1.18;margin-top:16px;max-width:${colonne}px;color:#fff">${echapper(t)}</div>`).join("")}
  ${b.conclusion ? `<div style="margin-top:20px;display:flex">${bande(b.conclusion, c.accent, NOIR, 40, 2)}</div>` : ""}
</div>
<div style="position:absolute;left:56px;bottom:30px;z-index:5;font-weight:700;font-style:italic;font-size:22px;color:#fff;max-width:${pl ? pl.gauche - 56 - 30 : 900}px">${echapper(s.source ? `Source : ${s.source}` : "")}</div>${credit(img?.credit)}`);
}

/** Slides intérieures A/B : même tête, blocs en grand, sans image. */
function interieureAB(c: PaletteActu, s: SlideActu, rubrique: string, page: string) {
  const b = blocsDe(s);
  return section(c, `<div style="position:relative;z-index:3;padding:56px 62px 0;height:100%;display:flex;flex-direction:column">
  ${entete(c, rubrique, page)}
  <div class="corps" style="display:flex;flex-direction:column;flex:1;min-height:0;padding-bottom:150px">
  ${b.etiquette ? `<div style="margin-top:34px;align-self:flex-start;background:${c.etiquette};color:${c.etiqTexte};font-weight:800;font-size:30px;text-transform:uppercase;padding:10px 16px 6px">${echapper(b.etiquette)}</div>` : ""}
  ${b.titre.map((l, i) => `<div style="margin-top:${i ? 6 : 22}px"><div class="A" data-remplir="${i ? 130 : 150}" ${i ? 'data-marge="30"' : ""} style="line-height:1;${i ? `background:${c.surligne};color:${c.surTexte};padding:4px 18px 0;margin-left:-6px` : `color:${c.titre}`}">${echapper(l)}</div></div>`).join("")}
  ${b.suite ? `<div style="font-weight:800;font-size:44px;margin-top:12px;color:${c.titre}">${echapper(b.suite)}</div>` : ""}
  ${b.chiffre ? `<div style="display:flex;align-items:center;gap:28px;margin-top:26px"><div class="A" data-ajuster style="font-size:170px;line-height:1;background:${c.surligne};color:${c.surTexte};padding:10px 26px 0">${echapper(b.chiffre.valeur)}</div><div data-ajuster style="font-weight:800;font-size:44px;line-height:1.12;color:${c.sous}">${echapper(b.chiffre.texte)}</div></div>` : ""}
  <div style="width:130px;height:16px;background:${c.accent};margin:28px 0 18px;flex:none"></div>
  ${b.paragraphes.map(t => `<div data-ajuster style="font-weight:700;font-size:38px;line-height:1.22;color:${c.sous};margin-bottom:14px;max-width:950px">${echapper(t)}</div>`).join("")}
  ${b.conclusion ? `<div style="margin-top:16px;align-self:flex-start"><div class="A" data-ajuster style="font-size:60px;line-height:1.05;background:${c.surligne};color:${c.surTexte};padding:6px 18px 0">${echapper(b.conclusion)}</div></div>` : ""}
  </div>
</div>${pied(c, s.source, 900)}`);
}

/** Dernière slide : le site (captures réelles), dans la palette du post. */
function slideSite(c: PaletteActu, captures: string[], rubrique: string, page: string, pattern: Pattern) {
  const [grande, ...petites] = captures;
  const tete = pattern === "C"
    ? `<div style="display:flex;align-items:center;gap:20px">${LOGO_ORIGINE}<div style="width:4px;height:84px;background:#fff"></div><div class="A" style="font-size:50px;line-height:.98;color:#fff">La politique<br>c’est simple</div><div style="margin-left:auto;background:rgba(0,0,0,.35);border-radius:30px;padding:10px 20px 6px;font-weight:800;font-size:28px;color:#fff">${page}</div></div>`
    : entete(c, rubrique, page);
  return section(c, `<div class="corps" style="position:relative;z-index:3;padding:56px 62px 54px;height:100%;display:flex;flex-direction:column">
  ${tete}
  <div style="margin-top:30px"><div class="A" data-remplir="130" style="line-height:1;color:${c.titre}">Tout est expliqué</div></div>
  <div style="margin-top:8px"><div class="A" data-remplir="100" data-marge="30" style="line-height:1.02;background:${c.surligne};color:${c.surTexte};padding:4px 18px 0;margin-left:-6px">sur notre site</div></div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:30px;flex:1;min-height:0">
    <div style="grid-column:1 / -1;border:6px solid ${c.surligne};border-radius:10px;overflow:hidden;background:#fff;min-height:0"><img src="${grande}" style="width:100%;display:block"></div>
    ${petites.slice(0, 2).map(u => `<div style="border:6px solid ${c.surligne};border-radius:10px;overflow:hidden;background:#fff;min-height:0"><img src="${u}" style="width:100%;display:block"></div>`).join("")}
  </div>
  <div style="margin-top:28px;background:${c.site};color:${c.siteTexte};font-weight:800;font-size:38px;padding:20px 26px 16px;text-align:center">lapolitiquecestsimple.fr · lien en bio →</div>
</div>`);
}

/** Le carrousel complet. */
export function carrouselActuV4(d: { slides: SlideActu[]; pattern: Pattern; palette: NomPaletteActu; rubrique: string; illustration: Illustration | null; captures?: string[] }): Page[] {
  const c = PALETTES_ACTU[d.palette];
  const captures = (d.captures ?? []).filter(Boolean);
  const n = d.slides.length + (captures.length ? 1 : 0);
  const pages: Page[] = d.slides.map((s, i) => {
    const page = d.pattern === "C" ? `${i + 1}/${n}` : pagination(i + 1, n);
    const html = d.pattern === "C" ? slideC(c, s, i === 0 ? d.illustration : null, page, i === 0)
      : i === 0 ? (d.pattern === "B" ? couvertureB : couvertureA)(c, s, d.rubrique, d.illustration, page)
      : interieureAB(c, s, d.rubrique, page);
    return { nom: String(i + 1).padStart(2, "0"), format: "carre" as const, html };
  });
  if (captures.length) pages.push({ nom: String(n).padStart(2, "0"), format: "carre", html: slideSite(c, captures, d.rubrique, d.pattern === "C" ? `${n}/${n}` : pagination(n, n), d.pattern) });
  return pages;
}

/** Le type de post → la mise en page (choix d'Hippolyte, 28/11 : selon le type, comme la consigne). */
export function patternPour(cle: string, titre: string, slides: SlideActu[]): Pattern {
  const texte = `${titre} ${JSON.stringify(slides[0]?.blocs ?? [])}`;
  if (/p[ée]tition|budget|PLFSS|\bPLF\b|milliards?|s[ée]curit[ée] sociale|\bs[ée]cu\b/i.test(texte)) return "C";
  if (cle.startsWith("indicateur:") || slides[0]?.blocs.some(b => b.genre === "chiffre")) return "B";
  return "A";
}

/** La couleur de la rubrique (consigne § 2) : premier choix proposé. */
export function paletteRubrique(cle: string, titre: string, faits = ""): NomPaletteActu {
  const t = `${cle} ${titre} ${faits.slice(0, 400)}`;
  if (/p[ée]tition/i.test(t)) return "electrique";
  if (/PLFSS|s[ée]curit[ée] sociale|\bs[ée]cu\b|sant[ée]|h[ôo]pita/i.test(t)) return "corail";
  if (/:SN:|s[ée]nat/i.test(t)) return "senat";
  if (/europ|bruxelles|strasbourg/i.test(t)) return "cyan";
  if (/^vote:AN|assembl[ée]e|d[ée]put[ée]/i.test(t)) return "assemblee";
  if (/^(annonce|texte):|gouvernement|ministre|d[ée]cret|journal officiel|[ée]lys[ée]e/i.test(t)) return "executif";
  if (/^indicateur:|commune|maire|local|territoire|ch[ôo]mage|insee/i.test(t)) return "menthe";
  return "magenta";
}
