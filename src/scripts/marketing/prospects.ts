import "dotenv/config";
import { readFileSync } from "node:fs";
import { supabase } from "../../config/supabase.js";

/**
 * Le tableau des prospects de LPCS (09/12/2026) — celui qu'Hippolyte et Gabriel voient et modifient en direct dans
 * DAEDALUS (projet LPCS › onglet « Prospects »). Les agents (l'IA qui envoie les messages LinkedIn, Edgar) le tiennent
 * à jour avec ce script ; chaque modification est visible dans DAEDALUS en moins de 15 s.
 *
 *   npx tsx src/scripts/marketing/prospects.ts --liste [--statut envoye] [--recherche texte]
 *   npx tsx src/scripts/marketing/prospects.ts --ajouter '{"prenom":"…","nom":"…","profession":"…","organisation":"…","linkedin_url":"…"}' [--qui "IA LinkedIn"]
 *   npx tsx src/scripts/marketing/prospects.ts --envoye <linkedin_url|id> --message "texte envoyé"
 *   npx tsx src/scripts/marketing/prospects.ts --reponse <linkedin_url|id> --texte "sa réponse" [--statut interesse|pas_interesse|rdv]
 *   npx tsx src/scripts/marketing/prospects.ts --maj <linkedin_url|id> '{"champ":"valeur"}'
 *   npx tsx src/scripts/marketing/prospects.ts --importer fichier.json   (liste d'objets ; doublons LinkedIn mis à jour)
 * Statuts : a_contacter, envoye, relance, repondu, interesse, rdv, client, pas_interesse, injoignable.
 */
const args = process.argv.slice(2);
const VAL = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const QUI = VAL("--qui") ?? "IA";
const CHAMPS = ["prenom", "nom", "profession", "organisation", "linkedin_url", "email", "message_envoye", "envoye_le", "canal", "message", "reponse", "reponse_le", "statut", "relance_le", "notes", "source", "notion_id"];
const garder = (o: any) => Object.fromEntries(Object.entries(o ?? {}).filter(([k, v]) => CHAMPS.includes(k) && v !== undefined));
const normUrl = (u?: string | null) => u ? u.trim().replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/^http:/, "https:").replace("://linkedin.com", "://www.linkedin.com").toLowerCase() : null;

async function trouver(ref: string) {
  const champ = /^[0-9a-f-]{36}$/i.test(ref) ? "id" : "linkedin_url";
  const { data } = await supabase.from("prospects").select("*").eq(champ, champ === "id" ? ref : normUrl(ref)).maybeSingle();
  if (!data) throw new Error(`prospect introuvable : ${ref}`);
  return data;
}
async function maj(ref: string, champs: any) {
  const p = await trouver(ref);
  const { data, error } = await supabase.from("prospects").update({ ...garder(champs), maj_par: QUI, maj_le: new Date().toISOString() }).eq("id", p.id).select("id, prenom, nom, statut").single();
  if (error) throw new Error(error.message);
  console.log(`Mis à jour : ${data.prenom ?? ""} ${data.nom ?? ""} (${data.statut})`);
}
async function ajouter(o: any) {
  const ligne = { ...garder(o), linkedin_url: normUrl(o.linkedin_url), source: o.source ?? "ia", maj_par: QUI };
  if (ligne.linkedin_url) {
    const { data: deja } = await supabase.from("prospects").select("id").eq("linkedin_url", ligne.linkedin_url).maybeSingle();
    if (deja) { await supabase.from("prospects").update({ ...ligne, maj_le: new Date().toISOString() }).eq("id", deja.id); return "maj"; }
  }
  const { error } = await supabase.from("prospects").insert(ligne);
  if (error) throw new Error(error.message);
  return "ajout";
}

async function main() {
  if (args.includes("--liste")) {
    let q = supabase.from("prospects").select("id, prenom, nom, profession, organisation, statut, message_envoye, envoye_le, reponse, linkedin_url").order("maj_le", { ascending: false }).limit(500);
    if (VAL("--statut")) q = q.eq("statut", VAL("--statut")!);
    const { data } = await q;
    const r = (VAL("--recherche") ?? "").toLowerCase();
    for (const p of (data ?? []).filter(p => !r || JSON.stringify(p).toLowerCase().includes(r)))
      console.log(`${p.id} | ${p.prenom ?? ""} ${p.nom ?? ""} | ${p.profession ?? ""} | ${p.organisation ?? ""} | ${p.statut}${p.message_envoye ? ` | envoyé ${String(p.envoye_le ?? "").slice(0, 10)}` : ""}${p.reponse ? ` | réponse : ${String(p.reponse).slice(0, 60)}` : ""} | ${p.linkedin_url ?? ""}`);
    return;
  }
  if (VAL("--ajouter")) { console.log(await ajouter(JSON.parse(VAL("--ajouter")!)) === "maj" ? "Déjà dans le tableau : mis à jour." : "Ajouté."); return; }
  if (VAL("--envoye")) return maj(VAL("--envoye")!, { message_envoye: true, envoye_le: new Date().toISOString(), message: VAL("--message") ?? null, statut: "envoye", canal: VAL("--canal") ?? "linkedin" });
  if (VAL("--reponse")) return maj(VAL("--reponse")!, { reponse: VAL("--texte") ?? "", reponse_le: new Date().toISOString(), statut: VAL("--statut") ?? "repondu" });
  if (VAL("--maj")) return maj(VAL("--maj")!, JSON.parse(args[args.indexOf("--maj") + 2] ?? "{}"));
  if (VAL("--importer")) {
    const liste = JSON.parse(readFileSync(VAL("--importer")!, "utf8"));
    let a = 0, m = 0;
    for (const o of liste) (await ajouter(o)) === "maj" ? m++ : a++;
    console.log(`Import : ${a} ajoutés, ${m} mis à jour.`);
    return;
  }
  console.log("Usage : voir l'en-tête du script (--liste, --ajouter, --envoye, --reponse, --maj, --importer).");
}
main().then(() => process.exit(0)).catch(e => { console.error(`Prospects : ${(e as Error).message}`); process.exit(1); });
