import * as dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { downloadAndUnzip } from './utils.js';
import { enregistrer, lireReunionAN, type Rdv } from './agenda-commun.js';
import { logStart, logError } from '../../lib/monitoring.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '../../../.env') });

const AGENDA_URL = 'https://data.assemblee-nationale.fr/static/openData/repository/17/vp/reunions/Agenda.json.zip';
const DATA_DIR = path.join(__dirname, '../../../data/agenda_an');

function generateDeterministicUUID(input: string): string {
  const hash = crypto.createHash('sha1').update(input).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

export async function main() {
  console.log('--- SYNC ASSEMBLEE NATIONALE AGENDA ---');

  const hcId = process.env.HEALTHCHECK_ID_AGENDA;
  await logStart('agendaPipeline', hcId);

  try {
    await downloadAndUnzip(AGENDA_URL, DATA_DIR);

    const entriesDir = path.join(DATA_DIR, 'json/reunion');
  if (!fs.existsSync(entriesDir)) {
    throw new Error('Dossier json/reunion absent de l\'archive.');
  }

  const files = fs.readdirSync(entriesDir);
  console.log(`> Processing ${files.length} agenda items...`);

  const events: Rdv[] = [], supprimees: string[] = [];
  let illisibles = 0;
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const reunion = JSON.parse(fs.readFileSync(path.join(entriesDir, file), 'utf8')).reunion;
      const id = generateDeterministicUUID(`an-${reunion.uid}`);
      const rdv = lireReunionAN(reunion);
      if (rdv) events.push({ id, ...rdv });
      else if (reunion.cycleDeVie?.etat === 'Supprimé') supprimees.push(id);
    } catch (e) { illisibles++; console.error(`Error parsing file ${file}:`, e); }
  }
  if (events.length < 1000) throw new Error(`Agenda de l'Assemblée anormalement court (${events.length} réunions, ${illisibles} illisibles) : rien n'est modifié.`);
  await enregistrer(events, supprimees);
  console.log(`\nTERMINE : agenda de l'AN synchronisé.`);
  } catch (err: any) {
    await logError('fetchAnAgenda', err, hcId);
    throw err;
  }
}

const nodePath = fs.realpathSync(process.argv[1]);
const currentPath = fileURLToPath(import.meta.url);
if (nodePath === currentPath || nodePath.endsWith('fetch-an-agenda.ts') || nodePath.endsWith('fetch-an-agenda.js')) {
  main().catch(e => { console.error(e); process.exitCode = 1; });
}
