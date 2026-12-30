import "dotenv/config";
import { supabase } from "../../config/supabase.js";
import { explications } from "../../lib/decrets-expliques.js";

async function main() {
  console.log("--- RÉSUMÉS DÉCRETS ---");
  const { data: rows, error } = await supabase
    .from("decrees")
    .select("jorf_id, title, decree_type")
    .is("summary", null)
    .order("date_publi", { ascending: false })
    .limit(1000);
  if (error) throw error;
  console.log(`> ${rows?.length ?? 0} décret(s) à résumer.`);

  const officiel = await explications((rows || []).map(d => d.jorf_id));
  let done = 0;
  for (const d of rows || []) {
    const summary = officiel.get(d.jorf_id);
    if (!summary) continue;
    const { error: upErr } = await supabase.from("decrees").update({ summary }).eq("jorf_id", d.jorf_id);
    if (upErr) { console.error(`  update ${d.jorf_id}: ${upErr.message}`); continue; }
    done++;
  }
  console.log(`--- TERMINE. ${done} résumé(s). ---`);
}

main().catch(e => { console.error(e); process.exit(1); });
