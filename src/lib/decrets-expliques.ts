import { supabase } from "../config/supabase.js";
import { explicable } from "./actes-pro.js";

export async function explications(ids: string[]) {
  const textes = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from("jorf_texts")
      .select("id,titre,explication,source_explication").in("id", ids.slice(i, i + 100));
    if (error) throw error;
    for (const t of data || []) if (explicable(t)) textes.set(t.id, t.explication.trim());
  }
  return textes;
}
