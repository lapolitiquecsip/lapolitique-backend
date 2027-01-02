import "dotenv/config";
import { supabase } from "../../config/supabase.js";

/**
 * Corrige l'édito du récap de samedi avant son envoi (02/01/2027) : Edgar le relit le vendredi à 17 h 30, il part le samedi à 8 h.
 * Le 02/01, une fausse date limite d'inscription électorale, signalée à 7 h 50, est partie à 8 h faute de validation.
 *
 *   npx tsx src/scripts/automation/recap-corriger.ts --remplacer="texte faux" --par="texte juste" [--semaine=AAAA-MM-JJ]
 *   npx tsx src/scripts/automation/recap-corriger.ts --retirer-edito
 */
const arg = (n: string) => process.argv.find(a => a.startsWith(`--${n}=`))?.slice(n.length + 3);

async function main() {
  const semaine = arg("semaine") ?? new Date(Date.now() + ((6 - new Date().getUTCDay() + 7) % 7) * 864e5).toISOString().slice(0, 10);
  if (process.argv.includes("--retirer-edito")) {
    const { error } = await supabase.from("recap_exclusions").upsert({ semaine, cle: "__edito__", titre: "Édito retiré à la relecture" }, { onConflict: "semaine,cle" });
    if (error) throw error;
    console.log(`Édito du ${semaine} retiré : la liste des titres sourcés le remplace.`);
    return;
  }
  const faux = arg("remplacer"), juste = arg("par");
  if (!faux || juste === undefined) throw new Error("Il faut --remplacer=… et --par=…, ou --retirer-edito.");
  const { data, error } = await supabase.from("recap_editos").select("contenu").eq("semaine", semaine).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(`Aucun édito pour le ${semaine}.`);
  let n = 0;
  const corriger = (t: string) => { n += t.split(faux).length - 1; return t.split(faux).join(juste); };
  const c = data.contenu as { accroche: string; edito: string; a_retenir?: string[] };
  const contenu = { ...c, accroche: corriger(c.accroche), edito: corriger(c.edito), a_retenir: (c.a_retenir ?? []).map(corriger) };
  if (!n) throw new Error(`« ${faux} » introuvable dans l'édito du ${semaine}.`);
  const { error: e2 } = await supabase.from("recap_editos").update({ contenu }).eq("semaine", semaine);
  if (e2) throw e2;
  console.log(`Édito du ${semaine} : ${n} passage(s) corrigé(s).`);
}

main().then(() => process.exit(0)).catch(e => { console.error(e.message ?? e); process.exit(1); });
