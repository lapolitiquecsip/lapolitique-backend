/**
 * Télécharge un fichier open data, en réessayant : le serveur de l'Assemblée est instable (le même
 * fichier arrive en 9 s, en 2 min ou jamais, et la connexion est parfois coupée en route).
 * Depuis le 14/12/2026 : une connexion coupée en route REPREND là où elle s'est arrêtée (en-tête Range),
 * au lieu de tout recommencer. Les machines GitHub voyaient leurs 53 Mo de questions écrites coupés
 * à chaque essai alors que le PC et le serveur les recevaient en quelques secondes. Un essai qui a fait
 * avancer le téléchargement ne compte pas comme un échec (12 reprises au plus).
 * `signature` : les premiers octets attendus (« PK » pour un zip), pour ne pas prendre une page
 * d'erreur pour le fichier. Échoue après le dernier essai : mieux vaut une alarme qu'un relevé vide.
 */
export async function telecharger(url: string, { essais = 4, delaiMs = 180_000, signature }: { essais?: number; delaiMs?: number; signature?: string } = {}): Promise<Buffer> {
  let raison = "";
  let morceaux: Buffer[] = [];
  let recu = 0;
  let total: number | null = null;
  let echecs = 0;
  for (let tour = 1; echecs < essais && tour <= essais + 12; tour++) {
    const avant = recu;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(delaiMs), headers: recu > 0 ? { Range: `bytes=${recu}-` } : {} });
      if (recu > 0 && r.status === 200) { morceaux = []; recu = 0; }          // le serveur ignore la reprise : on repart de zéro
      else if (recu > 0 && r.status !== 206) throw new Error(`HTTP ${r.status} (reprise)`);
      else if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (total == null) {
        const plage = r.headers.get("content-range")?.match(/\/(\d+)$/);
        const longueur = Number(r.headers.get("content-length"));
        total = plage ? Number(plage[1]) : r.status === 200 && longueur > 0 ? longueur : null;
      }
      if (!r.body) throw new Error("réponse vide");
      const lecteur = r.body.getReader();
      for (;;) {
        const { done, value } = await lecteur.read();
        if (done) break;
        morceaux.push(Buffer.from(value));
        recu += value.length;
      }
      if (total != null && recu < total) throw new Error(`coupé à ${recu} / ${total} octets`);
      const contenu = Buffer.concat(morceaux);
      if (signature && contenu.subarray(0, signature.length).toString("latin1") !== signature) throw new Error("fichier inattendu");
      if (tour > 1) console.log(`${url} : reçu en ${tour} fois (${recu} octets)`);
      return contenu;
    } catch (e: any) {
      raison = e?.message || String(e);
      if (raison === "fichier inattendu") { morceaux = []; recu = 0; total = null; }
      const progres = recu > avant;
      if (!progres) echecs++;
      console.log(`::warning::${url} : essai ${tour} en échec (${raison})${progres ? ` ; ${recu} octets reçus, reprise` : ""}`);
      if (echecs < essais) await new Promise(fin => setTimeout(fin, progres ? 5_000 : echecs * 30_000));
    }
  }
  throw new Error(`${url} : ${echecs} essais en échec (${raison})`);
}
