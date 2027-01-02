import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

/**
 * Rédaction avec l'abonnement Claude d'Hippolyte, sur le serveur seulement (LLM_CLAUDE=1, 02/01/2027 : « on fait tout
 * avec les comptes Claude, plus besoin d'API »). `~/bin/claude` choisit le compte et passe au suivant si une limite est
 * atteinte. Aucun outil : le modèle lit et répond. Les clés d'API sont retirées, sinon l'appel serait facturé.
 */
export const ABONNEMENT = process.env.LLM_CLAUDE === "1";
export const REDACTEUR_ABONNEMENT = "claude-sonnet-5-6";

/** Plus aucun compte disponible : le script sort en code 3 et le serveur demande le secours à GitHub. */
export class ComptesIndisponibles extends Error {}

export function appelClaude(systeme: string, contenu: string, modele = REDACTEUR_ABONNEMENT, { web = false } = {}): Promise<string> {
  return new Promise((ok, non) => {
    const env = { ...process.env, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR || `${process.env.HOME}/.claude-c3` };
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "NODE_OPTIONS"]) delete env[k];
    const p = spawn(`${process.env.HOME}/bin/claude`, ["-p", "--model", modele, ...(web ? ["--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch"] : ["--tools", ""]), "--system-prompt", systeme], { env, cwd: tmpdir(), timeout: 600_000 });
    let sortie = "", erreur = "";
    p.stdout.setEncoding("utf8").on("data", t => { sortie += t; });
    p.stderr.setEncoding("utf8").on("data", t => { erreur += t; });
    p.stdin.on("error", () => {});
    p.on("error", non);
    p.on("close", code => {
      if (sortie.length < 600 && /hit your .*limit|usage limit|out of (extra )?usage|limit reached|can.t use your Claude|plan has ended|past due|run \/login|Invalid API key|OAuth token|not logged in|authentication_error/i.test(sortie + erreur)) {
        process.exitCode = 3;
        return non(new ComptesIndisponibles(`Comptes Claude indisponibles : ${sortie.trim().slice(0, 160)}`));
      }
      if (code !== 0) return non(new Error(`claude a rendu ${code} : ${(erreur || sortie).trim().slice(0, 200)}`));
      ok(sortie);
    });
    p.stdin.end(contenu);
  });
}
