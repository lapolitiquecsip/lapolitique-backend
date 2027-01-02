import { createHash } from "node:crypto";

/**
 * Le SAS des e-mails (02/01/2027, Hippolyte : « de vrais garde-fous ultra efficaces pour éviter que des fausses infos
 * soient envoyées »). Aucun e-mail de contenu ne part directement :
 *
 *   1. mail.ts le dépose dans mails_sas, découpé en informations (bloc = un titre, son lien, ses phrases) ;
 *   2. sur le serveur, sas-verifier.ts contrôle chaque information contre les sources officielles et range un verdict
 *      (mails_verdicts ; une même information n'est vérifiée qu'une fois, pour tous les membres) ;
 *   3. la fonction Supabase sas-mails retire ce qui est faux ou invérifiable, puis envoie.
 *
 * Panne du serveur ou des comptes Claude : au bout de 90 minutes, l'e-mail part SANS aucun texte d'IA (titres et liens).
 * Le vérificateur ne reçoit ni adresse, ni nom de membre, ni élus suivis : seulement les informations elles-mêmes.
 */
export const bloc = (html: string) => `<!--b-->${html}<!--/b-->`;
/** Le titre d'une information. */
export const H = (html: string) => `<!--h-->${html}<!--/h-->`;
/** Une phrase ou un paragraphe à vérifier, retiré seul s'il ne passe pas. Vide : rien à marquer. */
export const T = (html: string) => (html ? `<!--t-->${html}<!--/t-->` : "");

export type Unite = { h: string; titre: string; url: string | null; segments: string[] };

const texteDe = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** Découpe l'e-mail : chaque bloc reçoit son empreinte, chaque phrase son numéro. */
export function decouper(html: string): { html: string; unites: Unite[] } {
  const unites = new Map<string, Unite>();
  const sortie = html.replace(/<!--b-->([\s\S]*?)<!--\/b-->/g, (_, dedans: string) => {
    const enTete = /<!--h-->([\s\S]*?)<!--\/h-->/.exec(dedans)?.[1] ?? "";
    const url = /href="([^"]+)"/.exec(enTete)?.[1]?.replace(/&amp;/g, "&") ?? null;
    const segments: string[] = [];
    const numerote = dedans.replace(/<!--t-->/g, () => `<!--t:${segments.push("") - 1}-->`);
    for (const m of numerote.matchAll(/<!--t:(\d+)-->([\s\S]*?)<!--\/t-->/g)) segments[Number(m[1])] = texteDe(m[2]);
    const u = { titre: texteDe(enTete), url, segments };
    const h = createHash("sha256").update(JSON.stringify(u)).digest("hex").slice(0, 24);
    unites.set(h, { h, ...u });
    return `<!--b:${h}-->${numerote}<!--/b-->`;
  });
  return { html: sortie, unites: [...unites.values()] };
}
