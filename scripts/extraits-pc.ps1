# Téléchargement des extraits vidéo des reels par le PC (12/12/2026) — tâche planifiée « LPCS extraits vidéo », toutes les 5 min.
# YouTube bloque GitHub et le serveur : le PC d'Hippolyte récupère les extraits demandés par Edgar (table extraits_video),
# puis relance le rendu d'Oscar sur GitHub. Voir src/scripts/marketing/oscar.ts (--extraits-pc).
$ErrorActionPreference = "Continue"
$depot = Split-Path -Parent $PSScriptRoot
$journal = Join-Path $depot "scripts\extraits-pc.log"
Set-Location $depot
$sortie = & npx tsx src/scripts/marketing/oscar.ts --extraits-pc 2>&1 | Out-String
if ($sortie -notmatch "Aucun extrait") { Add-Content -Path $journal -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm') $($sortie.Trim())" -Encoding UTF8 }
