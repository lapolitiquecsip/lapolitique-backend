import { createHash } from "node:crypto";

export function explicable(t: { titre?: string; explication?: string | null; source_explication?: string | null }) {
  return !!t.explication?.trim() && t.source_explication !== "renvoi"
    && !/\b(naturalisations?|francisations?|nominations?|changements? de noms?|réintégrations? dans la nationalité)\b/i.test(t.titre || "")
    && !/accès protégé|texte protégé/i.test(t.explication + " " + (t.titre || ""));
}

export function sourceLocale(url?: string | null) {
  if (!url) return;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || (u.pathname === "/" && !u.search)) return;
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k);
    u.searchParams.sort();
    const source = u.host.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search;
    return "source:" + createHash("sha256").update(source).digest("hex");
  } catch { return; }
}
