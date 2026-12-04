import "dotenv/config";
import { readFileSync } from "node:fs";
import { supabase } from "../../config/supabase.js";
import { aExecuter, aRevoir, demander, echec, executee, noter, passage } from "../../lib/qg.js";

/**
 * Le QG en ligne de commande (04/12/2026), pour les agents qui sont des sessions Claude Code planifiées sur le PC
 * d'Hippolyte (le mécanicien du site, Oscar…) : ils passent par les mêmes règles que les autres agents — rien ne
 * sort sans ✅ sur WhatsApp.
 *
 *   demander  --agent <id> --action <action> --titre "…" [--resume "…"] [--texte-fichier f.md] [--lien url] [--cle clé] [--risque faible|normal|eleve] [--heures 48]
 *   decisions --agent <id> [--action <action>]     JSON : demandes validées (à exécuter) et à revoir (avec la consigne)
 *   executee  <id> [--resultat "…"] [--lien url]
 *   echec     <id> --erreur "…"
 *   noter     --agent <id> --message "…" [--genre info|succes|attention|panne] [--lien url]
 *   etat      --agent <id> ok|attention|panne [--message "…"]
 *   pannes                                            JSON : agents en panne ou en alerte, avec leur dernier message
 */
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (nom: string) => { const i = args.indexOf(`--${nom}`); return i >= 0 ? args[i + 1] : undefined; };
const equipeDe = async (agent: string) => (await supabase.from("qg_agents").select("equipe").eq("id", agent).maybeSingle()).data?.equipe ?? "developpement";

async function main() {
  if (cmd === "demander") {
    const agent = opt("agent")!;
    const texte = opt("texte-fichier") ? readFileSync(opt("texte-fichier")!, "utf8") : undefined;
    const d = await demander({
      agent, equipe: await equipeDe(agent), action: opt("action")!, titre: opt("titre")!, resume: opt("resume"),
      apercu: { ...(texte ? { texte } : {}), ...(opt("lien") ? { lien: opt("lien") } : {}), ...(opt("effet") ? { effet: opt("effet") } : {}) },
      risque: (opt("risque") as any) ?? "normal", cle: opt("cle"), expire_dans_heures: Number(opt("heures") ?? 48),
    });
    console.log(JSON.stringify({ id: d?.id ?? null }));
  } else if (cmd === "decisions") {
    const agent = opt("agent")!;
    const [valides, revoir] = await Promise.all([aExecuter(agent, opt("action")), aRevoir(agent)]);
    const f = (d: any) => ({ id: d.id, action: d.action, titre: d.titre, cle: d.cle, consigne: d.commentaire ?? null, apercu: d.apercu });
    console.log(JSON.stringify({ valides: valides.map(f), a_revoir: revoir.map(f) }, null, 1));
  } else if (cmd === "executee" || cmd === "echec") {
    const { data: d } = await supabase.from("qg_demandes").select("*").eq("id", args[1]).maybeSingle();
    if (!d) throw new Error(`demande ${args[1]} introuvable`);
    if (cmd === "executee") await executee(d, { ...(opt("resultat") ? { resultat: opt("resultat") } : {}), ...(opt("lien") ? { lien: opt("lien") } : {}) });
    else await echec(d, opt("erreur") ?? "échec");
    console.log("ok");
  } else if (cmd === "noter") {
    const agent = opt("agent")!;
    await noter({ agent, equipe: await equipeDe(agent), message: opt("message")!, genre: (opt("genre") as any) ?? "info", lien: opt("lien") });
    console.log("ok");
  } else if (cmd === "etat") {
    await passage(opt("agent")!, args[args.indexOf(opt("agent")!) + 1] as any, opt("message"));
    console.log("ok");
  } else if (cmd === "pannes") {
    const { data } = await supabase.from("qg_agents").select("id, prenom, metier, source, dernier_etat, dernier_message, dernier_passage").in("dernier_etat", ["panne", "attention"]).eq("actif", true);
    console.log(JSON.stringify(data ?? [], null, 1));
  } else {
    console.log("Commandes : demander | decisions | executee | echec | noter | etat | pannes (voir l'en-tête du fichier)");
  }
}

main().then(() => process.exit(process.exitCode ?? 0)).catch(e => { console.error(String(e?.message ?? e)); process.exit(1); });
