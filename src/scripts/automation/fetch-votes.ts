import { supabase } from '../../config/supabase.js';
import * as dotenv from 'dotenv';
import AdmZip from 'adm-zip';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { logStart, logSuccess, logError } from '../../lib/monitoring.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

// Legislature parametrable : la 17 (2024+) par defaut, la 16 (2022-2024) pour le backfill.
// Sans la 16, la base ne couvre pas la periode ou le programme 2022 s'est applique.
const LEGISLATURE = process.env.AN_LEGISLATURE || '17';
const SCRUTINS_ZIP_URL = `https://data.assemblee-nationale.fr/static/openData/repository/${LEGISLATURE}/loi/scrutins/Scrutins.json.zip`;
const TEMP_ZIP_PATH = path.join(process.cwd(), 'scrutins_temp.zip');

export async function fetchAndParseVotes() {
  const hcId = process.env.HEALTHCHECK_ID_VOTES;
  await logStart('fetchAndParseVotes', hcId);

  try {
    console.log(`> Downloading archive to disk...`);
    // fetch et non curl (02/01/2027) : scripts/reseau.mjs reconnaît ainsi la page de maintenance de l'Assemblée.
    const reponse = await fetch(SCRUTINS_ZIP_URL, { signal: AbortSignal.timeout(300_000) });
    if (!reponse.ok) throw new Error(`Archive des scrutins : HTTP ${reponse.status} ${reponse.statusText}`);
    fs.writeFileSync(TEMP_ZIP_PATH, Buffer.from(await reponse.arrayBuffer()));
    console.log(`> Archive downloaded to disk successfully.`);

    const zip = new AdmZip(TEMP_ZIP_PATH);
    const allEntries = zip.getEntries();
    const jsonEntries = allEntries.filter(e => e.entryName.endsWith('.json'));
    // Fetch existing scrutin IDs to prevent duplicate processing and catch up with old missing scrutins
    console.log(`> Fetching existing scrutin IDs from database...`);
    const existingIds = new Set<string>();
    let page = 0;
    const pageSize = 1000;
    let hasMore = true;
    while (hasMore) {
      const { data: pageData, error: sFetchError } = await supabase
        .from('scrutins')
        .select('id')
        .range(page * pageSize, (page + 1) * pageSize - 1);
      if (sFetchError) throw new Error(`Could not fetch existing scrutins: ${sFetchError.message}`);
      
      pageData.forEach(s => existingIds.add(s.id.trim().toUpperCase()));
      hasMore = pageData.length === pageSize;
      page++;
    }
    console.log(`> Found ${existingIds.size} existing scrutins in database.`);

    const newEntries = jsonEntries.filter(entry => {
      const match = entry.entryName.match(/(VT[A-Z0-9]+)\.json$/i);
      const id = match ? match[1].trim().toUpperCase() : path.basename(entry.entryName, '.json').trim().toUpperCase();
      return !existingIds.has(id);
    });
    console.log(`> Found ${newEntries.length} new files to process out of ${jsonEntries.length} total files.`);

    // Sort by scrutin number (descending) to process the newest first
    newEntries.sort((a, b) => {
      const matchA = a.entryName.match(/VT(\d+)/);
      const matchB = b.entryName.match(/VT(\d+)/);
      const numA = matchA ? parseInt(matchA[1]) : 0;
      const numB = matchB ? parseInt(matchB[1]) : 0;
      return numB - numA;
    });

    // Safety limit: process max 200 files per run to avoid DB choke
    const maxPerRun = parseInt(process.env.AN_MAX_PER_RUN || '200', 10);
    const entriesToProcess = newEntries.slice(0, maxPerRun);
    console.log(`> Processing up to ${entriesToProcess.length} new entries for performance.`);

    // Fetch active deputies
    const { data: activeDeputies, error: dError } = await supabase
        .from('deputies')
        .select('an_id');
    
    if (dError) throw new Error(`Could not fetch deputies: ${dError.message}`);
    const activeAnIds = new Set(activeDeputies.map(d => d.an_id.trim().toUpperCase()));

    let scrutinsCount = 0;

    for (const entry of entriesToProcess) {
      const content = JSON.parse(entry.getData().toString('utf8'));
      const s = content.scrutin;
      
      // Filtre de millesime. Etait fige sur '2026', ce qui expliquait que la base ne
      // contienne aucun scrutin anterieur : tout l'historique etait silencieusement jete.
      // AN_MIN_DATE permet le backfill (ex. 2022-05-14 pour couvrir le mandat 2022).
      const minDate = process.env.AN_MIN_DATE || '2026-01-01';
      if (!s.dateScrutin || s.dateScrutin < minDate) {
        continue;
      }

      const titreOrig = (s.titre || s.objet.libelle || "");
      const titre = titreOrig.toLowerCase();
      let type = "AUTRE";
      
      if (titre.includes("amendement")) {
        type = "AMENDEMENT";
      } else if (titre.includes("motion de rejet") || titre.includes("motion de censure")) {
        type = "MOTION";
      } else if (
        titre.startsWith("l'ensemble du") || 
        titre.startsWith("l'ensemble de la") ||
        titre.includes("vote sur l'ensemble") ||
        titre.includes("adoption du projet de loi") ||
        titre.includes("adoption de la proposition de loi")
      ) {
        type = "LOI";
      } else if (titre.startsWith("l'article")) {
        type = "ARTICLE";
      } else if (titre.includes("projet de loi") || titre.includes("proposition de loi")) {
        type = "LOI";
      }

      const themes = [
        { name: "Économie & Budget", keywords: ["finances", "budget", "fiscal", "pib", "impôt", "taxe", "économie", "sociale", "secteur public", "pouvoir d'achat"] },
        { name: "Sécurité & Justice", keywords: ["sécurité", "police", "gendarmerie", "terrorisme", "intérieur", "ordre public", "immigration", "frontières", "justice", "pénal", "tribunal", "magistrat", "prison", "loi", "libertés"] },
        { name: "Santé & Social", keywords: ["santé", "hôpital", "médical", "soins", "sécurité sociale", "retraites", "travail", "chômage", "handicap"] },
        { name: "Environnement & Énergie", keywords: ["climat", "écologie", "environnement", "biodiversité", "énergie", "nucléaire", "eau", "transition", "pollution"] },
        { name: "Éducation & Culture", keywords: ["école", "enseignement", "université", "éducation", "culture", "médias", "sport", "jeunesse"] },
        { name: "International & Défense", keywords: ["affaires étrangères", "international", "europe", "union européenne", "diplomatie", "traité", "défense"] },
        { name: "Agriculture", keywords: ["agriculture", "ferme", "agricole", "pêche", "alimentation", "rural"] }
      ];

      let dossierUrl = null;
      const refLeg = s.objet.referenceLegislative;
      if (refLeg) {
        dossierUrl = `https://www.assemblee-nationale.fr/dyn/17/dossiers_legislatifs/${refLeg}`;
      }

      const synth = s.syntheseVote?.decompte;
      const pour = parseInt(synth?.pour || "0");
      const contre = parseInt(synth?.contre || "0");
      const abstention = parseInt(synth?.abstentions || "0");
      const nonVotant = parseInt(synth?.nonVotants || "0");

      let category = "Autre";
      for (const t of themes) {
        if (t.keywords.some(k => titre.includes(k))) {
          category = t.name;
          break;
        }
      }


      const groupResults: any[] = [];
      const ventilationGroups = s.ventilationVotes?.organe?.groupes?.groupe;
      if (ventilationGroups) {
        const gList = Array.isArray(ventilationGroups) ? ventilationGroups : [ventilationGroups];
        gList.forEach((g: any) => {
          // Codes d'organe des groupes de la XVIIe législature. L'ancienne table décalait les
          // noms (PO845401, le RN, étiqueté « LFI-NFP »…) : vérifiée le 28/10/2026 par les
          // effectifs (RN 121, EPR 90, LFI 70…) et alignée sur src/lib/data/partyGroups.ts du site.
          const GROUP_NAMES: Record<string, string> = {
            'PO845401': 'RN',
            'PO845407': 'EPR (Ensemble)',
            'PO845413': 'LFI-NFP',
            'PO845419': 'Socialistes',
            'PO845425': 'Droite Républicaine',
            'PO845439': 'Écologistes',
            'PO845454': 'MoDem',
            'PO845470': 'Horizons',
            'PO845485': 'LIOT',
            'PO845514': 'GDR',
            'PO872880': 'UDR (Ciotti)',
            'PO847173': 'UDR (Ciotti)',
            'PO840056': 'Non-inscrits',
          };
          groupResults.push({
            group_id: g.organeRef,
            group_label: GROUP_NAMES[g.organeRef] || g.organeRef,
            pour: parseInt(g.vote?.decompteVoix?.pour || "0"),
            contre: parseInt(g.vote?.decompteVoix?.contre || "0"),
            abstention: parseInt(g.vote?.decompteVoix?.abstentions || "0"),
            total: parseInt(g.nombreMembresGroupe || "0")
          });
        });
      }

      const libelleLower = (s.sort?.libelle || "").toLowerCase();
      const isAdopted = libelleLower.includes('adopté') && !libelleLower.includes("n'a pas adopté") && !libelleLower.includes("pas adopté");
      
      const voteDate = new Date(s.dateScrutin);
      const now = new Date();
      const diffTime = Math.abs(now.getTime() - voteDate.getTime());
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      const statusDetail = isAdopted ? (diffDays > 90 ? "En application" : "Adopté") : "Rejeté";
      const impactDetail = isAdopted ? `Impacte le secteur ${category}` : "Aucun impact (texte rejeté)";
      
      let entryDateDetail = "N/A";
      if (isAdopted) {
        const entryDate = new Date(s.dateScrutin);
        entryDate.setMonth(entryDate.getMonth() + 3);
        entryDateDetail = entryDate.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
      }

      let cleanedObjet = s.objet.libelle;
      
      // Clean up common long prefixes
      const prefixesToRemove = [
        "l'ensemble de la proposition de loi",
        "l'ensemble du projet de loi",
        "la proposition de loi",
        "le projet de loi"
      ];
      
      let lowerObjet = cleanedObjet.toLowerCase();
      for (const prefix of prefixesToRemove) {
        if (lowerObjet.startsWith(prefix)) {
          cleanedObjet = cleanedObjet.substring(prefix.length).trim();
          // Capitalize first letter
          cleanedObjet = cleanedObjet.charAt(0).toUpperCase() + cleanedObjet.slice(1);
          break; // Stop after first match
        }
      }

      const scrutinData = {
        id: s.uid,
        numero: parseInt(s.numero),
        date_scrutin: s.dateScrutin,
        objet: cleanedObjet,
        type: type,
        category: category,
        resultat: s.sort.libelle,
        institution: 'AN',
        dossier_url: dossierUrl,
        pour: pour,
        contre: contre,
        abstention: abstention,
        non_votant: nonVotant,
        title: titreOrig,
        group_results: groupResults,
        status_detail: statusDetail,
        impact_detail: impactDetail,
        entry_date_detail: entryDateDetail
      };

      const { error: sError } = await supabase.from('scrutins').upsert(scrutinData, { onConflict: 'id' });
      if (sError) {
        console.error(`  [ERROR] Scrutin ${s.uid}:`, sError.message);
        continue;
      }
      scrutinsCount++;

      // --- RESTORED: INDIVIDUAL VOTES EXTRACTION ---
      const votes: any[] = [];
      
      if (ventilationGroups) {
        const processNominatif = (nominatif: any) => {
          if (!nominatif) return;
          
          const categories = [
            { key: 'pours', subKey: 'votant', pos: 'POUR' },
            { key: 'contres', subKey: 'votant', pos: 'CONTRE' },
            { key: 'abstentions', subKey: 'votant', pos: 'ABSTENTION' },
            { key: 'nonVotants', subKey: 'votant', pos: 'NON_VOTANT' }
          ];

          categories.forEach(({ key, subKey, pos }) => {
            const catObj = nominatif[key];
            if (!catObj || !catObj[subKey]) return;
            const list = Array.isArray(catObj[subKey]) ? catObj[subKey] : [catObj[subKey]];
            list.forEach((d: any) => {
              if (d.acteurRef) {
                const actorId = d.acteurRef.trim().toUpperCase();
                if (activeAnIds.has(actorId)) {
                  votes.push({
                    deputy_an_id: actorId,
                    scrutin_id: s.uid,
                    position: pos,
                    date_scrutin: s.dateScrutin
                  });
                }
              }
            });
          });
        };

        const groupsList = Array.isArray(ventilationGroups) ? ventilationGroups : [ventilationGroups];
        groupsList.forEach((g: any) => {
          processNominatif(g.vote?.decompteNominatif);
        });
      }

      if (votes.length > 0) {
        for (let i = 0; i < votes.length; i += 1000) {
          const batch = votes.slice(i, i + 1000);
          const { error: vError } = await supabase
            .from('deputy_votes')
            .upsert(batch, { onConflict: 'deputy_an_id, scrutin_id' });
          
          if (vError) {
            console.error(`  [ERROR] Votes batch for ${s.uid}:`, vError.message);
          }
        }
        console.log(`  [OK] ${s.uid}: Sync'd ${votes.length} individual votes.`);
      }

      if (scrutinsCount % 100 === 0) console.log(`  - Total Scrutins Processed: ${scrutinsCount}...`);
    }

    await rattraperVotes(jsonEntries, existingIds);

    console.log(`\n--- SYNCHRONIZATION COMPLETE ---`);
    console.log(`> Scrutins updated: ${scrutinsCount}`);
    
    // Log success
    await logSuccess('fetchAndParseVotes', scrutinsCount, hcId);

    if (fs.existsSync(TEMP_ZIP_PATH)) fs.unlinkSync(TEMP_ZIP_PATH);
    return scrutinsCount;

  } catch (err: any) {
    console.error(`\n[FATAL ERROR]`, err);
    
    // Log failure
    await logError('fetchAndParseVotes', err, hcId);
    throw err;
  }
}

/**
 * Rattrapage des votes des députés arrivés récemment.
 *
 * Un vote n'est enregistré que pour un député présent en base au moment où son scrutin est
 * importé, et un scrutin n'est importé qu'une fois. Un député ajouté après coup (suppléant,
 * élu d'une partielle) n'avait donc aucun des votes émis entre sa prise de fonction et la
 * création de sa fiche : Patricia Maussion, Jean Bodart ou Michel Barnier en avaient zéro.
 *
 * On relit ici tous les scrutins déjà en base pour les députés entrés en fonction depuis
 * AN_RATTRAPAGE_JOURS jours (45 par défaut), plus ceux listés dans AN_RATTRAPAGE_IDS.
 * Idempotent (upsert sur la paire député × scrutin).
 */
async function rattraperVotes(jsonEntries: AdmZip.IZipEntry[], existingIds: Set<string>) {
  const jours = parseInt(process.env.AN_RATTRAPAGE_JOURS || '45', 10);
  const depuis = new Date(Date.now() - jours * 86400000).toISOString().slice(0, 10);
  const { data: recents, error } = await supabase.from('deputies').select('an_id')
    .eq('sitting', true).gte('date_prise_fonction', depuis);
  if (error) { console.warn(`> Rattrapage des votes ignoré : ${error.message}`); return; }
  const cibles = new Set<string>([
    ...(recents || []).map(d => String(d.an_id || '').trim().toUpperCase()),
    ...(process.env.AN_RATTRAPAGE_IDS || '').split(',').map(s => s.trim().toUpperCase()),
  ].filter(Boolean));
  if (!cibles.size) return;
  console.log(`> Rattrapage des votes pour ${cibles.size} député(s) arrivé(s) récemment…`);

  const lignes: any[] = [];
  for (const entry of jsonEntries) {
    const id = (entry.entryName.match(/(VT[A-Z0-9]+)\.json$/i)?.[1] || '').toUpperCase();
    if (!existingIds.has(id)) continue;   // mêmes règles que l'import : seuls les scrutins retenus en base
    const brut = entry.getData().toString('utf8');
    if (![...cibles].some(c => brut.includes(c))) continue;   // lecture rapide avant le JSON
    const s = JSON.parse(brut).scrutin;
    const groupes = s?.ventilationVotes?.organe?.groupes?.groupe;
    for (const g of (Array.isArray(groupes) ? groupes : groupes ? [groupes] : [])) {
      const nominatif = g.vote?.decompteNominatif;
      if (!nominatif) continue;
      for (const [cle, pos] of [['pours', 'POUR'], ['contres', 'CONTRE'], ['abstentions', 'ABSTENTION'], ['nonVotants', 'NON_VOTANT']] as const) {
        const v = nominatif[cle]?.votant;
        for (const d of (Array.isArray(v) ? v : v ? [v] : [])) {
          const acteur = String(d?.acteurRef || '').trim().toUpperCase();
          if (cibles.has(acteur)) lignes.push({ deputy_an_id: acteur, scrutin_id: s.uid, position: pos, date_scrutin: s.dateScrutin });
        }
      }
    }
  }
  for (let i = 0; i < lignes.length; i += 1000) {
    const { error: e } = await supabase.from('deputy_votes').upsert(lignes.slice(i, i + 1000), { onConflict: 'deputy_an_id, scrutin_id' });
    if (e) console.error(`  [ERROR] rattrapage des votes : ${e.message}`);
  }
  console.log(`> Rattrapage : ${lignes.length} vote(s) individuel(s) vérifié(s) ou ajouté(s).`);
}

// Standalone execution support
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fetchAndParseVotes();
}


