// Chargé avant chaque script par .github/actions/setup-data-job (NODE_OPTIONS=--import), 29/12/2026.
// Une coupure réseau passagère ne doit plus faire échouer une tâche : quatre essais au total.
// Relancé seulement si c'est sans risque : une lecture (GET/HEAD), ou une connexion jamais établie (rien n'a été envoyé).
const JAMAIS_PARTI = new Set(["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"]);
const COUPE = new Set(["ECONNRESET", "ETIMEDOUT", "EPIPE", "UND_ERR_SOCKET"]);
const ATTENTES = (process.env.RESEAU_ATTENTES ?? "2000,10000,30000").split(",").map(Number);
const origine = globalThis.fetch;

// 31/12/2026 : en maintenance, l'Assemblée répond « 200 OK » avec une courte page HTML, à toutes les adresses.
// Un script croyait lire un compte rendu, une archive ou une liste vide. On rend un vrai 503 : la donnée en place reste.
async function maintenanceAN(url, r) {
  let hote; try { hote = new URL(url).host; } catch { return r; }
  if (!hote.endsWith("assemblee-nationale.fr") || !r.ok || !/text\/html/i.test(r.headers.get("content-type") ?? "")) return r;
  const t = await r.clone().text();
  if (t.length > 5000 || !/site en cours de maintenance/i.test(t)) return r;
  console.warn(`[réseau] ${hote} est en maintenance.`);
  return new Response("", { status: 503, statusText: "Site en maintenance" });
}

function codeDe(e) {
  for (let c = e; c; c = c.cause ?? c.errors?.[0]) if (c.code && typeof c.code === "string") return c.code;
  return "";
}

globalThis.fetch = async function fetchTenace(entree, options) {
  const requete = typeof Request !== "undefined" && entree instanceof Request;
  const methode = String(options?.method ?? (requete ? entree.method : "GET")).toUpperCase();
  const corps = options?.body;
  const lecture = methode === "GET" || methode === "HEAD";
  // Un corps en flux, ou celui d'un objet Request, ne se relit pas : on ne le renvoie pas.
  const rejouable = lecture || (!requete && (corps == null || typeof corps === "string" || corps instanceof Uint8Array || corps instanceof URLSearchParams));
  for (let i = 0; ; i++) {
    try {
      const r = await origine(entree, options);
      return lecture ? await maintenanceAN(requete ? entree.url : String(entree), r) : r;
    }
    catch (e) {
      const code = codeDe(e);
      const sansRisque = rejouable && (JAMAIS_PARTI.has(code) || (lecture && COUPE.has(code)));
      if (!sansRisque || i >= ATTENTES.length || options?.signal?.aborted) throw e;
      const hote = (() => { try { return new URL(requete ? entree.url : String(entree)).host; } catch { return "?"; } })();
      console.warn(`[réseau] ${code} sur ${hote} : nouvel essai ${i + 1}/${ATTENTES.length}`);
      await new Promise(r => setTimeout(r, ATTENTES[i]));
    }
  }
};
