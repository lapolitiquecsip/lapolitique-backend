> **REMPLACÉE le 13/12/2026 par `oscar/SPEC-REEL-V5.md` (DA V5 « Affiche », consignes d'Hippolyte).** `--deposer-v4` est refusé ; ce fichier ne sert plus qu'aux tâches v4 déjà en file.

# Script d'un reel « kit v4 » (JSON) — pour Edgar

Depuis le 09/12/2026, un reel se fait SANS le PC d'Hippolyte : Edgar écrit ce fichier, Oscar (GitHub) ajoute la voix
et rend la vidéo avec le kit v4 (`oscar/src/kit4/kit4.tsx`, la DA obligatoire « La DA du site, en mouvement »).

```
npx tsx src/scripts/marketing/oscar.ts --verifier-v4 script.json            # contrôle (rien n'est envoyé)
npx tsx src/scripts/marketing/oscar.ts --deposer-v4 script.json --tache <id> # tâche Oscar v4 + rendu lancé
```
La vidéo arrive sur WhatsApp 5 à 10 min après le dépôt ; ✅ d'Hippolyte = bon pour le créneau : 15 min avant, la vidéo et
la légende lui reviennent sur WhatsApp et il poste à la main (le reel part aussi en brouillon TikTok).

## Les règles (DA-REELS-v4, non négociables)
- Accroche 0-2,5 s : photo réelle sous licence libre + 2-3 lignes géantes, sans sous-titres.
- L'ACCROCHE FAIT TOUT (09/12, « l'accroche est NULLE ») : voix ≤ 95 signes, l'enjeu / le conflit / ce que ça change
  pour le spectateur dès la 1re seconde, en reprenant la mécanique d'un hook qui a surperformé (`accroche_modele`
  obligatoire : { hook, url, chiffres }). Refusées par --verifier-v4 : une ouverture par une date, « ce document »,
  « aujourd'hui on… », « dans cette vidéo », « bonjour », « savez-vous ». Ex. : « Vendredi, le gouvernement Lecornu
  peut tomber. Voilà ce qui va se passer. »
- La voix est dite d'UNE traite (intonation continue) ; `ton` par plan facultatif = balise eleven_v3 en anglais
  (défauts : accroche « [excited, urgent] », idées « [confident] », vote « [serious] », question « [curious] »).
- `miniature` (OBLIGATOIRE, 09/12) : la couverture au design du reel, rendue par la composition `MiniatureV4` avec la
  photo de l'accroche : `{ "choc": "Ce vendredi", "pastille": "● Motion de censure", "lignes": ["Le gouvernement",
  "Lecornu", "[[peut tomber]]"], "chiffres": [{ "valeur": "288 voix", "legende": "pour le renverser", "icone": "vote" },
  { "valeur": "2 motions", "legende": "de censure déposées", "icone": "file-warning" }], "accent": "rouge",
  "motFantome": "49.3" }`. `choc` = l'étiquette jaune (l'urgence, SANS chiffre : le « 1 » se lit « I ») ; titre ≤ 3
  lignes, un seul mot surligné ; 2 chiffres vérifiés au plus. Hippolyte la reçoit avec la vidéo.
- `heure` : l'heure ISO du créneau de l'agenda donnée dans la tâche (sinon reprise de la tâche d'origine).
- Puis UNE idée par plan (3,5 à 6 s), chacune montrée par UNE animation ; jamais deux fois de suite la même.
- Question Pour / Contre juste avant la fin (sauf vote et amendement de 30 s), puis la fin aux couleurs du site.
- Durées : vote et amendement 30 s, loi et thème 45 s, budget 50 s, programme et biographie 60 s (70 s au plus).
- La voix d'un plan = ce qui est dit pendant ce plan (260 signes au plus ; ~15 signes par seconde). Les sous-titres
  et la durée du plan viennent de la voix : pas de minutage à écrire.
- Titres : `**mot**` = mot en couleur d'accent, `[[mot]]` = mot surligné (accroche, question).
- Un parti ou un groupe nommé : son logo officiel PNG arrive SEUL à partir du sigle (plan vote) ; ne jamais écrire
  de champ `logo`. Même traitement pour tous (neutralité).
- Chaque chiffre vient de la source officielle ou de la fiche du site ; la vidéo d'un autre compte ne sert qu'à la forme.
- Photos : Wikimedia Commons (ou autre licence libre), crédit court dans `credit`, détail dans la légende. Jamais
  d'image générée, jamais d'extrait télé.

## LE RYTHME (10/12/2026 — plan d'Iris validé par Hippolyte : `~/lpcs/iris/rythme-reels.md`)
Mesuré sur des comptes TikTok qui cartonnent (@pointcardinal_, @games_leaks, @alexanderkunvideo) : eux 190-240 mots/min et
un nouvel élément à l'écran toutes les 0,4 à 1,2 s ; nous ~150 mots/min et un changement toutes les 6 à 9 s. Donc :
- **Plans courts** : une idée par plan, voix de 70 à 100 signes (~4,5 s), **120 au plus** (sinon coupe en deux plans).
  Plans « idée » visés : vote/amendement 5, loi/thème 8, budget 9, programme/biographie 11.
- **Accroche ≤ 70 signes (≤ 2,5 s)** : l'enjeu, puis le premier fait au plan suivant.
- **Relance au milieu** (loi, thème, budget, programme, biographie) : `"relance": true` sur le plan idée du milieu, qui
  apporte une condition, un seuil ou une preuve qui change la lecture (« Mais il y a un détail : … »). Léger zoom auto.
- La voix est plus rapide (~175 mots/min) et les silences entre plans réduits à 0,16 s ; sous-titres de 3 à 5 mots.
- Durées totales : vote et amendement 30 s, loi et thème 45 s, budget 50 s, programme et biographie 60 s.
- Les éléments d'une animation (étapes, dates, barres, colonnes avant/après) apparaissent **quand la voix les prononce** :
  écris la voix dans l'ordre des éléments et reprends leurs mots (« En 2017… puis en 2018… »). À 4 étapes ou plus, légendes
  de 16 signes au plus.
- Musique ralentie à 112 BPM, deux « whoosh » discrets (après l'accroche, à la relance) : automatiques.
- Couleurs, polices, textes et briques du kit : INCHANGÉS.

## UN VRAI MONTAGE (10/12/2026, Hippolyte : « ces comptes mettent de vrais extraits de discours, on a l'impression d'un vrai
montage ; notre vidéo fait fade ») — DA inchangée (couleurs, polices, design)
- **Alterner les compositions** : jamais 3 plans « idée » d'affilée sans une VRAIE image (refusé par --verifier-v4). Les
  vraies images : plan `image` (photo en plein écran, titre par-dessus), illustration `photo` (carte photo), plan `extrait`.
- **Plan `extrait` = un vrai extrait de discours** (2 à 12 s, 3 au plus) quand le sujet a une prise de parole officielle :
  `{ "type": "extrait", "source": "<URL https>", "debut_s": 912, "fin_s": 919, "orateur": "Nom, fonction",
  "citation": "<les mots EXACTS dits>", "credit": "<voir ci-dessous>", "pastille": "● Extrait · Sénat, 9 déc." }` — pas de voix
  off (on entend l'orateur). SOURCES AUTORISÉES SEULEMENT (vérifiées le 10/12) :
  - **Sénat** : la page de la vidéo `https://videos.senat.fr/video.…` (le fichier MP4 est trouvé seul ; séances publiques,
    auditions, commissions) ; credit « Images fournies par le Sénat français » ; la vidéo est montrée entière (aucun recadrage).
  - **Parlement européen** (multimedia.europarl.europa.eu, lien direct du fichier) ; credit « © Union européenne, <année> –
    Source : Parlement européen ».
  - **Wikimedia Commons** (lien direct `upload.wikimedia.org/…webm|mp4` d'une vidéo sous licence libre) ; credit « <auteur> ·
    <licence> ».
  - JAMAIS la télévision (LCP, Public Sénat, BFM…), YouTube d'un média, un réseau social, ni l'Assemblée nationale et
    l'Élysée tant que leurs conditions ne sont pas confirmées. Les minutages : écoute la vidéo (ou le compte rendu officiel)
    et donne debut_s / fin_s à la seconde ; la citation doit être mot pour mot.
- **12/12 — TOUTE VIDÉO EN LIGNE est acceptée** (décision d'Hippolyte : « reprends des extraits des chaînes YouTube etc. ») :
  YouTube, Dailymotion, X, Facebook, Instagram, TikTok, Vimeo… sauf médias bannis (Valeurs actuelles, Frontières).
  Pour ces vidéos : `"source": "<lien de la vidéo>"` + `"citation": "<les mots EXACTS, 4 à 40 mots>"` suffisent (+ `"vers_s"`
  si tu connais le moment) : le PC d'Hippolyte retrouve la phrase dans les sous-titres, coupe l'extrait à la seconde et
  cale les sous-titres sur l'orateur ; le reel part au rendu quand l'extrait est prêt (5 à 15 min). Phrase introuvable →
  tu reçois une tâche pour corriger. **Préférer, dans l'ordre** : la chaîne officielle de la personne ou de son parti, celle
  d'une institution (Assemblée, Sénat, gouvernement), puis un média ; extraits courts (≤ 12 s), 3 au plus ;
  credit « Source : <chaîne>, <date> ». Neutralité : même traitement pour chaque camp.
- **Plan `image`** : `{ "type": "image", "photo": "<URL licence libre>", "credit": "…", "lignes": [...], "voix": "…" }` —
  lieux (hémicycle, ministère, ville), archives, documents publics photographiés (JO, texte de loi, décision).
- **Chiffres** : affichés à leur valeur définitive (plus de défilement) ; seules les barres s'animent.
- **Question** finale précise (une seule mesure, un seul choix) ; **fin** courte (3,2 s).

## Le fichier
```json
{
  "titre": "49.3 sur la Sécu : ce qui se passe maintenant",
  "format": "loi",                       // vote | amendement | loi | theme | budget | programme | biographie
  "legende": "Texte du post Instagram (accroche, 3-5 lignes, question, « lien en bio », sources, crédits photo, hashtags).",
  "sources": ["https://www.assemblee-nationale.fr/…", "https://lapolitiquecestsimple.fr/lois/…"],
  "heure": "2026-12-10T17:00:00.000Z",   // facultatif (sinon 30 min après le rendu)
  "test": false,                           // true = Instagram contrôle sans publier
  "choix": 2,                              // facultatif : le numéro du sujet choisi dans la sélection d'Iris
  "plans": [
    { "type": "accroche", "voix": "…", "photo": "https://upload.wikimedia.org/…jpg", "credit": "Photo : X · CC BY-SA 4.0",
      "pastille": "● Assemblée nationale", "lignes": ["Le budget", "de la Sécu", "[[passé en force ?]]"] },
    { "type": "sommaire", "voix": "…", "pastille": "…", "lignes": ["…"],
      "items": [{ "icone": "scale", "accent": "bleu", "titre": "…", "sous": "…" }] },
    { "type": "idee", "voix": "…", "accent": "bleu", "pastille": "1/3 · …", "lignes": ["…", "**…**"], "motFantome": "49.3",
      "illustration": { "type": "flux", "etapes": [{ "icone": "landmark", "label": "Engagement" }, { "icone": "file-warning", "label": "Motion de censure" }] } },
    { "type": "vote", "voix": "…", "chambre": "assemblee", "pastille": "Le vote", "lignes": ["Texte **adopté**"],
      "pour": 312, "contre": 201, "abstention": 34, "issue": "Adopté",
      "groupes": [{ "sigle": "RN", "pour": 120, "contre": 2, "abstention": 1 }] },
    { "type": "question", "voix": "Et toi, tu es pour ou contre ? Dis-le en commentaire.", "question": "Le 49.3, tu es :" },
    { "type": "fin", "voix": "Les votes de tes députés sont sur La politique, c'est simple. Le lien est dans la bio." }
  ]
}
```

### Les illustrations (`plans[].illustration`, une par plan « idee »)
| type | sert pour | champs |
|---|---|---|
| `avant_apres` | une règle qui change | `avant`, `apres`, `titreAvant` (« Aujourd'hui »), `titreApres` (« Il propose » / « Le texte prévoit ») |
| `regle` | un seuil, un âge | `min`, `max`, `aujourdhui`, `propose`, `pas`, `labelAvant`, `labelApres` |
| `flux` | une procédure, un parcours | `etapes` [{ `icone`, `label`, `accent` }] (2 à 4) |
| `frise` | des dates | `etapes` [{ `date`, `label`, `ton`: actif / passe / futur }] |
| `pictos` | une quantité (×2, 8 → 16) | `avant`, `apres`, `icone`, `badge` |
| `compteur` | un montant, un effectif | `a`, `de`, `decimales`, `unite`, `legende` |
| `barres` | des montants comparés | `items` [{ `label`, `valeur` }], `unite`, `decimales` |
| `jauge` | une part | `pourcentage`, `legende` |
| `photo` | une personne au cœur du sujet | `src`, `credit` |

Icônes : noms Lucide (https://lucide.dev/icons), ex. `scale`, `gavel`, `landmark`, `users`, `euro`, `calendar`, `vote`.
Accents : `bleu`, `rose`, `rouge`, `or`, `vert`, `violet` (rotation automatique si absent).
Groupes (plan vote) : sigles de `oscar/public/illus/partis/groupes.json` — Assemblée : RN, EPR, LFI-NFP, SOC, DR, EcoS,
Dem, HOR, LIOT, GDR, UDR, NI ; Sénat (`"chambre": "senat"`) : LR, UC, SER, RDPI, CRCE-K, RDSE, GEST, LIRT, NI. 6 au plus.
