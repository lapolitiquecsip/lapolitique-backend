# Reel « DA V5 Affiche » : le fichier `plans.json` (pour Edgar)

Depuis le 13/12/2026, **les consignes V5 d'Hippolyte sont la source de vérité** de tout contenu Instagram et TikTok. Elles remplacent la DA v4, le kit « Nuit & lumière », les accents de couleur, la miniature v4 et les extraits vidéo.
- Texte complet : plugin `carrousel-lpcs`, `references/consignes-v5.md`.
  - Sur le serveur : `~/.claude-c2/skills/carrousel-lpcs/references/consignes-v5.md`.
  - Les reels sont au § 3 et § 4, la checklist au § 5.
- Le reel a **le même gabarit que le carrousel** du même sujet, avec des tailles multipliées par 1,4. On doit reconnaître l'un et l'autre au premier coup d'œil.

Tu écris `plans.json`, jamais de code de montage. Ensuite :
```
npx tsx src/scripts/marketing/oscar.ts --verifier-v5 plans.json             # contrôle (rien n'est envoyé)
npx tsx src/scripts/marketing/oscar.ts --deposer-v5 plans.json --tache <id> # tâche Oscar V5 + rendu GitHub
```
Ce que fait GitHub ensuite, tout seul :
1. La voix ElevenLabs, en une prise.
2. L'heure de chaque mot. Elle cale les sous-titres et l'entrée des images sur les mots.
3. La préparation des photos : détourage, noir et blanc, contraste +15 %, contour blanc. C'est `oscar/outils/image.py`, la copie de l'outil du plugin.
4. Le rendu Remotion `ReelV5`, en 1080 × 1920.
5. Six images de contrôle (0,3 s, 1,5 s, 3 s, milieu, fin − 2 s, fin).
6. L'envoi sur WhatsApp, avec les images de contrôle.

Le ✅ d'Hippolyte cale le reel sur le créneau. Il le poste à la main, et le reel part aussi en brouillon TikTok.

## Ce que la V5 impose (le vérificateur bloque sinon)
- **Couleur.**
  - Un sujet sur un candidat ou un parti prend **sa couleur attitrée** : `"couleur": "<slug>"`, avec aussi `"candidat": "<slug>"` pour une personne. Les couleurs sont dans `oscar/public/couleurs-v5.json`.
  - Sinon, prends une **rubrique** : `budget`, `lois`, `societe`, `international`, `alerte`, `site`.
  - Un fond et une encre, rien d'autre.
  - Un candidat qui n'a pas encore de couleur : demande à Hippolyte de la lui attribuer (`render.py --attribuer` dans le plugin), puis recopie `couleurs.json`.
- **Le hook (0 → 3 s), la priorité absolue.**
  - Écris **3 hooks de 3 mécaniques différentes** dans `hooks`, et indique celle que tu gardes dans `hook_type`. Les mécaniques : `chiffre_choc`, `info_flash`, `impact`, `comparaison`, `question_fermee`, `compte_a_rebours`, `detail_meconnu`, `avant_apres`.
  - Garde le hook le plus concret : un chiffre ou un nom dans les 3 premiers mots.
  - À l'écran (`texte` + `bloc`) : 8 mots au plus. Voix : 70 signes au plus.
  - L'image est obligatoire et déjà là à 0,0 s : le portrait, le logo ou l'objet.
  - Un chiffre dans le hook doit avoir sa `source`.
  - Interdits : un générique, « Dans cette vidéo… », « Bonjour », un adjectif qui juge, une promesse que la vidéo ne tient pas.
- **Une nouvelle image toutes les 3 s au plus.**
  - Un plan `mesure`, `chiffre` ou `hook` dure environ 3 s : sa voix fait 55 signes au plus.
  - Plus long ? Ajoute `"image_relais"` : une 2e image qui entre à la moitié du plan, et le plan peut alors durer 6 s au plus. Sinon, coupe en deux plans.
  - Dès qu'on nomme une personne, un lieu, un objet ou un parti, son image entre à l'écran.
- **Textes.**
  - Thème : 14 signes par ligne.
  - Titre d'une mesure : 24 signes au plus, chiffré si possible.
  - Phrase : 90 signes au plus. Elle commence par un infinitif ou un fait daté.
  - Une mesure apparaît dans un seul plan.
  - « Présidentielle » s'écrit au singulier.
- **Neutralité.**
  - On dit « il propose », « elle annonce », « le texte prévoit ».
  - Aucun adjectif qui juge.
  - Une réaction est attribuée à son auteur, et on montre les deux côtés.
- **Source précise** à l'écran sur chaque plan de contenu : « Programme · ch. 8 », « Public Sénat, 13 déc. 2026 ».
- **Images.**
  - Toutes réelles, N&B, détourées. La seule image en couleur est un logo de parti, dans une pastille blanche.
  - Un objet différent par plan. L'urne seulement pour un vote, un scrutin ou un référendum.
  - Pas d'image juste ? Pas d'image, ou un gabarit sans image (`avant_apres`, `frise`).
  - **Jamais** d'image générée par IA d'une personne réelle, de photo en couleur ou de capture TV.
  - **Jamais d'extrait vidéo** : TV et INA sont interdits, et le gabarit `extrait` n'existe plus.
- **Durées.**
  - `mesures` (hook + 3 mesures + fin), `loi`, `vote`, `budget`, `comparaison` : 20 à 30 s.
  - `programme` (6 thèmes) : 45 à 60 s.
  - `actu` : 15 à 25 s.
  - La fin reprend l'image du hook à la même place, pour que la vidéo tourne en boucle. C'est automatique.
- **Fin.** Une question fermée et neutre, terminée par « ? ». Les options sont automatiquement « Oui / Non / Je ne sais pas ». S'y ajoutent automatiquement le bloc d'encre du site et « Enregistre · Partage · Abonne-toi ».

## Le fichier
```json
{
  "version": 5,
  "sujet": "Programme de Dominique de Villepin",
  "format": "mesures",
  "candidat": "dominique-de-villepin",
  "couleur": "dominique-de-villepin",
  "entete": "Présidentielle 2027",
  "kicker": "Programme de Dominique de Villepin",
  "hook_type": "chiffre_choc",
  "hooks": [
    {"type": "chiffre_choc", "texte": "400 taxes remplacées par 9 impôts."},
    {"type": "impact", "texte": "Avec lui, tu voterais dès 16 ans."},
    {"type": "compte_a_rebours", "texte": "3 mesures de Villepin en 30 secondes."}
  ],
  "legende": "Texte du post (accroche, 3-5 lignes, question, « lien en bio », sources, hashtags). Les crédits photo sont ajoutés seuls.",
  "sources": ["https://…"],
  "heure": "2026-12-15T17:30:00.000Z",
  "test": false,
  "plans": [
    {"gabarit": "hook", "voix": "400 taxes remplacées par 9 impôts.", "texte": "400 taxes", "bloc": "→ 9 impôts",
     "source": "Programme · ch. 1",
     "image": {"type": "portrait", "fichier": "https://upload.wikimedia.org/…/Dominique_de_Villepin_2010.jpg", "credit": "Nicolas Richoffer · CC BY-SA 4.0"}},
    {"gabarit": "mesure", "voix": "Fiscalité : neuf impôts au lieu de 400 taxes.", "theme": "Fiscalité", "numero": 1,
     "titre": "Neuf impôts", "phrase": "Remplacer plus de 400 taxes par neuf impôts.",
     "image": {"type": "objet", "fichier": "impots-pieces"}, "source": "Programme · ch. 1 et 5"},
    {"gabarit": "rideau", "texte": "Démocratie"},
    {"gabarit": "fin", "voix": "Bonne idée ? Dis-le en commentaire.", "question": "Bonne idée ?"}
  ]
}
```
Exemple complet et valide : `oscar/plans-v5-exemple.json`. Le rendu de chaque gabarit : `oscar/src/exemple-v5.json`, à ouvrir dans le studio Remotion.

### Les gabarits (`plans[].gabarit`)
| gabarit | sert pour | champs |
|---|---|---|
| `hook` | 0 → 3 s | `voix`, `texte`, `bloc` (le mot surligné), `image`, `source` si chiffre |
| `mesure` | une proposition, une décision | `voix`, `theme`, `numero`, `titre` (≤ 24), `phrase` (≤ 90), `image`, `image_relais?`, `source` |
| `rideau` | changer de thème (0,7 s, sans voix) | `texte` = le thème suivant |
| `chiffre` | un montant, un nombre | `voix`, `chiffre` (≤ 9 signes), `legende`, `image?`, `source` |
| `avant_apres` | une règle qui change | `voix`, `theme?`, `avant`, `apres`, `titreAvant?` (« Aujourd'hui »), `titreApres?` (« Il propose »), `source` |
| `comparaison` | 2 ou 3 candidats ou partis | `voix`, `theme`, `lignes`: [{ `nom`, `phrase` (≤ 50 à 3 lignes), `image` (portrait ou logo) }], `source` |
| `vote` | un scrutin | `voix`, `issue`, `pour`, `contre`, `abstention?`, `groupes`: [{ `sigle`, `pour`, `contre` }] (≤ 6, logos automatiques, `chambre` = `senat` pour le Sénat), `source` |
| `frise` | des dates, la suite d'un texte | `voix`, `theme`, `etapes`: [{ `date` (≤ 8 signes), `label` (≤ 40) }] × 2 à 4, `source` |
| `fin` | la question | `voix`, `question` (fermée, « ? »), `options?` |

### Les images (`image`, `image_relais`, `lignes[].image`)
- **Objet de la banque** : `{"type": "objet", "fichier": "<nom>"}`.
  - Les noms : `urne`, `impots-pieces`, `pouvoir-achat-chariot`, `sante-stethoscope`, `ecole-livres`, `travail-casque-chantier`, `defense-casque-militaire`, `diplomatie-globe`, `energie-eolienne`, `energie-panneaux-solaires`, `immigration-passeport`, `logement-cles-maison`, `justice-marteau`, `justice-balance`, `securite-gyrophare`, `retraites-sablier`, `europe-drapeau`, `institutions-colonnes`, `numerique-puce`, `agriculture-ble`, `ecologie-feuille`.
  - Le tableau thème → objet est dans `references/objets.md` du plugin.
- **Bâtiment** : `{"type": "batiment", "fichier": "senat"}`, ou `assemblee-facade`, ou `assemblee-hemicycle`.
- **Portrait, objet ou bâtiment qui manque** : `{"type": "portrait", "fichier": "<URL https d'un fichier Wikimedia Commons sous licence libre>", "credit": "Auteur · licence"}`. Oscar le détoure et le passe en N&B. Pour trouver la photo et sa licence, sur le serveur : `python3 ~/.claude-c2/skills/carrousel-lpcs/scripts/image.py commons "<nom>" <dossier>`, puis regarde `brut/planche.jpg`. Choisis :
  - un visage net, de face ou le regard vers la gauche ;
  - au moins 1 200 px de haut.
- **Logo de parti** : `{"type": "logo", "parti": "<slug de oscar/public/illus/partis/partis.json>"}`. Pour un groupe parlementaire : `{"type": "logo", "sigle": "RN", "chambre": "assemblee"}`.
- `entree` (facultatif) : `monte` (défaut des portraits), `glisse` (défaut des objets), `claque` (défaut des logos).

### Le ton de la voix
`ton` est facultatif, une balise eleven_v3 en anglais. Les défauts :
| gabarit | ton |
|---|---|
| hook | « [excited, urgent] » |
| mesure | « [confident] » |
| vote | « [serious] » |
| fin | « [curious] » |
