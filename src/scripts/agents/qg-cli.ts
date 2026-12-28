import "dotenv/config";
import { readFileSync } from "node:fs";
import { supabase } from "../../config/supabase.js";
import { aExecuter, aRevoir, demander, echec, executee, noter, passage, tacheFinie, tachesAFaire } from "../../lib/qg.js";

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
 *   en-attente [--action <action>] [--heures 24] [--statut a_valider|executee]   JSON : demandes sans décision (ou parties)
 *   tache      --agent <id> --consigne "…" [--par <id>] [--parametres '{…}']   confie une tâche à un agent (le co-CEO en rend compte)
 *   prendre    --agents <id1,id2>                     JSON : prend les tâches à faire de ces agents (passent « en cours »)
 *   tache-finie <id> ok|echec --resultat "…" [--demande <id>]
 *   reprendre  --agents <id1,id2> --vivantes <id8,id8> [--minutes 20] [--essais 3]   remet « à faire » les tâches en cours dont la session est morte
 *
 * Orchestrateur du VPS (06/12/2026) : ses agents (claude:redacteur = Edgar, claude:mecanicien = Gustave, claude:rose = Rose, codex:leon = Léon, gemini:vigie = Vigie) passent par ici.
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
  } else if (cmd === "retours") {
    // 08/12/2026 (Hippolyte : « chaque agent doit apprendre de ses erreurs tout seul ») : ce qu'Hippolyte a refusé,
    // fait modifier ou commenté sur les demandes de cet agent, et ses consignes permanentes données sur WhatsApp
    // (mémoire du co-CEO). À lire au début de chaque tâche ; chaque retour devient une leçon dans ~/lpcs/lecons/<agent>.md.
    const agent = opt("agent")!;
    const depuis = new Date(Date.now() - Number(opt("jours") ?? 7) * 864e5).toISOString();
    const { data: d } = await supabase.from("qg_demandes").select("id, action, titre, statut, commentaire, decide_le")
      .eq("agent", agent).in("statut", ["refusee", "a_modifier", "validee", "executee"]).gte("decide_le", depuis).order("decide_le", { ascending: false }).limit(60);
    const { data: m } = await supabase.from("qg_etat").select("valeur").eq("cle", "cerveau_memoire").maybeSingle();
    console.log(JSON.stringify({
      consignes_permanentes_hippolyte: (m?.valeur as any)?.notes ?? [],
      refusees_ou_a_modifier: (d ?? []).filter(x => ["refusee", "a_modifier"].includes(x.statut)),
      commentees: (d ?? []).filter(x => ["validee", "executee"].includes(x.statut) && x.commentaire),
      validees_sans_commentaire: (d ?? []).filter(x => ["validee", "executee"].includes(x.statut) && !x.commentaire).length,
    }, null, 1));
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
  } else if (cmd === "en-attente") {
    // --statut executee : ce qui est parti (ex. posts publiés, pour la version TikTok du Studio)
    let q = supabase.from("qg_demandes").select("id, agent, equipe, action, statut, titre, resume, apercu, resultat, cree_le")
      .eq("statut", opt("statut") ?? "a_valider").gte("cree_le", new Date(Date.now() - Number(opt("heures") ?? 24) * 3600e3).toISOString()).order("cree_le");
    if (opt("action")) q = q.eq("action", opt("action")!);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    console.log(JSON.stringify(data ?? [], null, 1));
  } else if (cmd === "tache") {
    const { data, error } = await supabase.from("qg_taches").insert({
      agent: opt("agent")!, consigne: opt("consigne")!.slice(0, 4000), parametres: opt("parametres") ? JSON.parse(opt("parametres")!) : {},
      donnee_par: opt("par") ?? "vps",
    }).select("id").single();
    if (error) throw new Error(error.message);
    console.log(JSON.stringify({ id: data.id }));
  } else if (cmd === "prendre") {
    const taches = await tachesAFaire(opt("agents")!.split(",").map(s => s.trim()).filter(Boolean));
    console.log(JSON.stringify(taches.map(t => ({ id: t.id, agent: t.agent, consigne: t.consigne, parametres: t.parametres, donnee_par: t.donnee_par }))));
  } else if (cmd === "tache-finie") {
    const { data: t } = await supabase.from("qg_taches").select("*").eq("id", args[1]).maybeSingle();
    if (!t) throw new Error(`tâche ${args[1]} introuvable`);
    await tacheFinie(t, args[2] === "ok", opt("resultat") ?? "", await equipeDe(t.agent), opt("demande"));
    console.log("ok");
  } else if (cmd === "reprendre") {
    // Filet de sécurité du pont (07/12) : une tâche « en cours » dont la session d'agent n'existe plus (agent planté au
    // démarrage, session fermée au bout de 6 h…) revient « à faire » toute seule ; au bout de 3 relances, échec + alerte.
    const agents = opt("agents")!.split(",").map(s => s.trim()).filter(Boolean);
    const vivantes = new Set((opt("vivantes") ?? "").split(",").map(s => s.trim()).filter(Boolean));
    const avant = new Date(Date.now() - Number(opt("minutes") ?? 20) * 60e3).toISOString();
    const max = Number(opt("essais") ?? 3);
    const { data } = await supabase.from("qg_taches").select("*").in("agent", agents).eq("statut", "en_cours").lt("maj_le", avant);
    const bilan: { id: string; agent: string; suite: string }[] = [];
    for (const t of data ?? []) {
      if (vivantes.has(t.id.slice(0, 8))) continue;   // l'agent y travaille encore
      const reprises = Number(t.parametres?.reprises ?? 0) + 1;
      const equipe = await equipeDe(t.agent);
      if (reprises > max) {
        await tacheFinie(t, false, `Abandonnée après ${max} relances automatiques : l'agent n'a jamais terminé (voir pont.log sur le serveur).`, equipe);
        await noter({ agent: t.agent, equipe, genre: "attention", message: `Tâche abandonnée après ${max} relances : ${String(t.consigne).slice(0, 120)}` });
        bilan.push({ id: t.id, agent: t.agent, suite: "echec" });
      } else {
        await supabase.from("qg_taches").update({ statut: "a_faire", parametres: { ...(t.parametres ?? {}), reprises }, maj_le: new Date().toISOString() }).eq("id", t.id).eq("statut", "en_cours");
        bilan.push({ id: t.id, agent: t.agent, suite: `relance ${reprises}/${max}` });
      }
    }
    console.log(JSON.stringify(bilan));
  } else {
    console.log("Commandes : demander | decisions | executee | echec | noter | etat | pannes | en-attente | tache | prendre | tache-finie | reprendre (voir l'en-tête du fichier)");
  }
}

// 14/12/2026 : attendre que stdout soit vidé avant de quitter — sinon, dans un tuyau (« qg en-attente | jq »), Node coupe
// la sortie à 64 Ko et le JSON reçu est incomplet.
const quitter = (code: number) => process.stdout.write("", () => process.exit(code));
main().then(() => quitter(Number(process.exitCode ?? 0))).catch(e => { console.error(String(e?.message ?? e)); quitter(1); });
