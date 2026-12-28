import { supabase } from "../config/supabase.js";

/**
 * Agenda des publications Instagram + TikTok (09/12/2026, demande d'Hippolyte : « un vrai agenda de post »).
 *
 * Le calendrier type (jour → créneaux) est la stratégie active d'instagram_strategie (version 4 : 5 reels + 4 carrousels
 * par semaine, heures choisies sur nos chiffres et ceux de la niche). Chaque créneau réel a sa ligne dans agenda_posts,
 * qui suit le post : prévu → rappel → en production (Edgar ou Rose) → prêt (sur WhatsApp) → remis (à poster) / manqué.
 * Hippolyte poste à la main : 15 min avant le créneau, la vidéo ou les images et la légende lui reviennent sur WhatsApp.
 */
export type CreneauType = { heure: string; format: "reel" | "carrousel" | "video"; contenu: string; pilier?: string; plateformes?: string[] };
export type Creneau = CreneauType & { iso: string; jour: string };
export const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/** « AAAA-MM-JJ » + « HH:MM » à Paris → ISO UTC (heure d'été comprise). */
export function parisVersIso(jour: string, heure: string): string {
  const [a, m, j] = jour.split("-").map(Number), [h, mi] = heure.split(":").map(Number);
  const brut = Date.UTC(a, m - 1, j, h, mi);
  const vu = new Date(new Date(brut).toLocaleString("en-US", { timeZone: "Europe/Paris" })).getTime();
  const utc = new Date(new Date(brut).toLocaleString("en-US", { timeZone: "UTC" })).getTime();
  return new Date(brut - (vu - utc)).toISOString();
}
const jourParis = (t: number) => new Date(t).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const nomJour = (jour: string) => JOURS[new Date(`${jour}T12:00:00Z`).getUTCDay()];

export async function calendrier(): Promise<Record<string, CreneauType[]>> {
  const { data } = await supabase.from("instagram_strategie").select("calendrier").eq("statut", "active").maybeSingle();
  return ((data?.calendrier ?? {}) as Record<string, CreneauType[]>);
}

/** Les créneaux du calendrier entre deux instants. */
export async function creneauxEntre(debut: number, fin: number): Promise<Creneau[]> {
  const cal = await calendrier();
  // 15/12/2026 (Hippolyte) : Iris écrit l'agenda d'après son analyse (tous les 3 jours depuis le 26/12)
  // (qg_etat agenda_iris_lpcs). Sur les jours qu'il couvre, il remplace le calendrier type.
  const { data: plan } = await supabase.from("qg_etat").select("valeur").eq("cle", "agenda_iris_lpcs").maybeSingle();
  const iris = (plan?.valeur ?? null) as { du?: string; au?: string; posts?: any[] } | null;
  const liste: Creneau[] = [];
  for (let t = debut - 864e5; t <= fin + 864e5; t += 864e5) {
    const jour = jourParis(t), nom = nomJour(jour);
    // 26/12/2026 : Iris écrit un plan de 6 jours tous les 3 jours. Au-delà (et jusqu'à 10 jours sans plan), rien n'est inventé :
    // l'ancien calendrier type (reels Oscar, carrousels de Rose) ne revient que si Iris ne répond plus depuis longtemps.
    const duPlan = iris?.du && iris?.au && jour >= iris.du && Date.parse(jour) <= Date.parse(iris.au) + 10 * 864e5;
    const types: CreneauType[] = duPlan
      ? (iris!.posts ?? []).filter((p: any) => p.jour === jour).map((p: any) => ({
          // 21/12/2026 : « video » reste « video » (avant : rangée en « reel », Edgar relançait l'ancien kit v4 en double de la vidéo de la nuit).
          heure: p.heure, format: p.format === "carrousel" ? "carrousel" : p.format === "video" ? "video" : "reel",
          // « video » (16/12/2026) = une idée de vidéo ; depuis le 28/12/2026 elle n'est fabriquée que si Hippolyte la choisit le matin sur WhatsApp.
          contenu: `${p.format === "video" ? "Idée de vidéo : " : ""}${String(p.sujet ?? p.quoi ?? "")}`.slice(0, 300),
          pilier: p.pilier ?? undefined, plateformes: p.plateformes?.length ? p.plateformes : ["instagram", "tiktok"],
        }))
      : cal[nom] ?? [];
    for (const c of types) {
      const iso = parisVersIso(jour, c.heure);
      const x = Date.parse(iso);
      if (x >= debut && x <= fin && !liste.some(l => l.iso === iso)) liste.push({ ...c, iso, jour: nom });
    }
  }
  return liste.sort((a, b) => a.iso.localeCompare(b.iso));
}

/** Crée les lignes agenda_posts manquantes (prévu) pour les créneaux à venir. */
export async function ouvrirCreneaux(jours = 8) {
  const c = await creneauxEntre(Date.now(), Date.now() + jours * 864e5);
  if (!c.length) return 0;
  const { error } = await supabase.from("agenda_posts").upsert(
    c.map(x => ({ creneau: x.iso, format: x.format, contenu: x.contenu, pilier: x.pilier ?? null, plateformes: x.plateformes ?? ["instagram", "tiktok"] })),
    { onConflict: "creneau", ignoreDuplicates: true },
  );
  if (error) throw new Error(`agenda_posts : ${error.message}`);
  return c.length;
}

/**
 * Le prochain créneau REEL libre (pas encore attribué), au moins `marge` ms devant : c'est là que va le sujet choisi
 * par Hippolyte dans la sélection d'Iris. Le créneau est réservé (en production) pour ce sujet.
 */
export async function reserverCreneauReel(sujet: string, marge = 75 * 60e3): Promise<string | null> {
  await ouvrirCreneaux();
  const { data } = await supabase.from("agenda_posts").select("creneau").eq("format", "reel").in("statut", ["prevu", "rappel"])
    .gte("creneau", new Date(Date.now() + marge).toISOString()).order("creneau").limit(1);
  const iso = data?.[0]?.creneau;
  if (!iso) return null;
  await supabase.from("agenda_posts").update({ statut: "en_production", sujet: sujet.slice(0, 300), maj_le: new Date().toISOString() }).eq("creneau", iso);
  return new Date(iso).toISOString();
}

export async function attacherTache(iso: string, tache: string) {
  await supabase.from("agenda_posts").update({ tache, maj_le: new Date().toISOString() }).eq("creneau", iso);
}

/** Un post prêt (demande publier_instagram créée) ou remis : l'agenda suit. */
export async function marquerCreneau(iso: string | null | undefined, statut: "pret" | "remis", demande?: string) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return;
  await supabase.from("agenda_posts").update({ statut, ...(demande ? { demande } : {}), maj_le: new Date().toISOString() })
    .eq("creneau", new Date(iso).toISOString());
}

export const heureParis = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
export const quandParis = (iso: string) => new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", hour: "2-digit", minute: "2-digit" });

/** La consigne d'Edgar pour un reel du kit v4 à un créneau de l'agenda. */
export function consigneReelV4(titre: string, origine: string, heureIso: string, extra = ""): string {
  return `Reel kit v4 sur « ${titre} » pour le créneau de ${quandParis(heureIso)} (${origine}). ${extra}`
    + "Travaille dans ~/lpcs/travail/reels (d'abord : git fetch -q origin && git checkout -q --detach origin/main). Écris le script au format JSON du kit v4 (oscar/SPEC-REEL-V4.md : trame du format, une idée par plan avec SON animation, "
    + "ACCROCHE qui reprend la mécanique d'un hook qui a surperformé (champ accroche_modele, cf. ~/lpcs/iris/playbook.md et le carnet des accroches ratées), question Pour / Contre, fin), "
    + `chaque fait vérifié sur la source officielle ou la fiche du site, photo d'accroche sous licence libre avec crédit, neutralité, et "heure": "${heureIso}" dans le JSON ; `
    + "puis `npx tsx src/scripts/marketing/oscar.ts --verifier-v4 <fichier>` et `--deposer-v4 <fichier> --tache <id de cette tâche>`. Le reel revient à Hippolyte sur WhatsApp.";
}
