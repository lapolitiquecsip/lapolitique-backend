/**
 * Le planning d'expressions cron (heure UTC) : passages prévus, plus long écart, rythme en clair
 * (heure de Paris). Sert au relevé de santé (qg-etats.ts) pour savoir quand une tâche se tait.
 */
const H = 3600e3;

function champ(expr: string, min: number, max: number): Set<number> {
  const s = new Set<number>();
  for (const part of expr.split(",")) {
    const [plage, pasTxt] = part.split("/");
    const pas = pasTxt ? Number(pasTxt) : 1;
    let [a, b] = plage === "*" ? [min, max] : plage.split("-").map(Number) as [number, number?];
    if (b === undefined) b = pasTxt ? max : a;
    for (let v = a; v <= b!; v += pas) s.add(v === 7 && max === 7 ? 0 : v);
  }
  return s;
}

/** Les passages prévus sur 35 jours à partir d'aujourd'hui (minuit UTC), toutes expressions confondues. */
export function passagesPrevus(crons: string[]): number[] {
  const t0 = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  const regles = crons.map(c => {
    const [mi, ho, dom, mo, dow] = c.trim().split(/\s+/);
    return { mi: champ(mi, 0, 59), ho: champ(ho, 0, 23), dom: champ(dom, 1, 31), mo: champ(mo, 1, 12), dow: champ(dow, 0, 7), domLibre: dom === "*", dowLibre: dow === "*" };
  });
  const out: number[] = [];
  for (let m = 0; m < 35 * 1440; m++) {
    const d = new Date(t0 + m * 60e3);
    for (const r of regles) {
      if (!r.mi.has(d.getUTCMinutes()) || !r.ho.has(d.getUTCHours()) || !r.mo.has(d.getUTCMonth() + 1)) continue;
      const okDom = r.dom.has(d.getUTCDate()), okDow = r.dow.has(d.getUTCDay());
      // Règle cron : si le jour du mois ET le jour de semaine sont restreints, l'un OU l'autre suffit.
      const okJour = r.domLibre && r.dowLibre ? true : r.domLibre ? okDow : r.dowLibre ? okDom : okDom || okDow;
      if (okJour) { out.push(d.getTime()); break; }
    }
  }
  return out;
}

/** Le plus long écart entre deux passages prévus, en heures (null = jamais sur 35 jours). */
export function ecartMax(prevus: number[]): number | null {
  if (prevus.length < 2) return prevus.length === 1 ? 35 * 24 : null;
  let max = 0;
  for (let i = 1; i < prevus.length; i++) max = Math.max(max, prevus[i] - prevus[i - 1]);
  return max / H;
}

const heureParis = (t: number) => new Date(t).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).replace(":", " h ").replace(/ h 00$/, " h").replace(/^0/, "");

/** Le rythme en clair, heure de Paris. */
export function planningClair(prevus: number[]): string | null {
  if (!prevus.length) return null;
  const parJour = prevus.length / 35;
  // L'écart habituel (médian), pas la nuit sans passage d'une tâche « de 6 h à 20 h ».
  const ecarts = prevus.slice(1).map((t, i) => (t - prevus[i]) / H).sort((a, b) => a - b);
  const ecart = ecarts[Math.floor(ecarts.length / 2)] ?? 24;
  if (parJour >= 20) return ecart < 1 ? `toutes les ${Math.round(ecart * 60)} min` : `toutes les ${Math.round(ecart)} h`;
  if (parJour > 1.05) return `${Math.round(parJour)} fois par jour`;
  if (parJour > 0.95) return `chaque jour à ${heureParis(prevus[0])}`;
  if (Math.round(parJour * 7) === 1) return `chaque ${new Date(prevus[0]).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long" })} à ${heureParis(prevus[0])}`;
  if (parJour >= 0.13) return `${Math.round(parJour * 7)} fois par semaine (${heureParis(prevus[0])})`;
  return parJour * 35 >= 4 ? "chaque semaine" : "chaque mois";
}
