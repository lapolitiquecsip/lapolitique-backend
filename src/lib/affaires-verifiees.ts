import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Compléments vérifiés et validés (stade de la procédure, affaire absente de casier-politique).
// Sans eux, la synchro quotidienne réécrivait legal_issues et effaçait chaque correction validée.
// remplace : titre du bloc de casier-politique que l'affaire validée remplace en entier (même titre ou titre périmé).
type AffaireVerifiee = { table: string; cle: string; titre: string; details?: string; stade?: string; remplace?: string };
const VERIFIEES: AffaireVerifiee[] = JSON.parse(
  readFileSync(path.join(__dirname, '../data/affaires-verifiees.json'), 'utf8'),
).affaires;
const AUCUNE = 'Aucune affaire judiciaire connue ou signalée à ce jour.';

/** Ajoute « • STADE: … » à l'affaire de même titre, ou l'affaire entière si casier-politique ne l'a pas. */
export function appliquerVerifiees(table: string, cle: string, legalStatus: string): string {
  const pour = VERIFIEES.filter(v => v.table === table && String(v.cle) === String(cle));
  if (!pour.length) return legalStatus;
  const blocs = legalStatus === AUCUNE || !legalStatus.trim() ? [] : legalStatus.split('\n\n\n');
  for (const v of pour) {
    const stade = v.stade ? `STADE: ${v.stade}` : '';
    const complet = `${v.titre}\n${[v.details, stade].filter(Boolean).join(' • ')}`;
    if (v.remplace) {
      const r = blocs.findIndex(b => [v.remplace, v.titre].some(t => normalize(b.split('\n')[0] || '') === normalize(t!)));
      if (r >= 0) blocs[r] = complet; else blocs.unshift(complet);
      continue;
    }
    const i = blocs.findIndex(b => normalize(b.split('\n')[0] || '') === normalize(v.titre));
    if (i >= 0) {
      if (stade && !blocs[i].includes('STADE:')) {
        const [t, ...reste] = blocs[i].split('\n');
        const det = reste.join(' ').trim();
        blocs[i] = `${t}\n${det ? `${det} • ${stade}` : stade}`;
      }
    } else {
      blocs.unshift(complet);
    }
  }
  return blocs.length ? blocs.join('\n\n\n') : AUCUNE;
}

function normalize(str: string): string {
  return str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}
