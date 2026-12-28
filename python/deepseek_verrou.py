"""Verrou DeepSeek (16/12/2026) : même liste que src/lib/deepseek-verrou.ts."""
import os

WORKFLOWS_DEEPSEEK = {
    "Legislative analyses",
    "Analyses approfondies (campagne DeepSeek)",
    "Annonces du gouvernement (page Exécutif)",
    "E-mails Pro à la carte (quotidien et hebdomadaire)",
    "Alertes membres et récap hebdomadaire",
    "Votes des élus (scrutins AN → front)",
    "Fil d'actualité des partis",
    "Positions candidats (sources web · Crawl4AI)",
}


def deepseek_autorise() -> bool:
    if os.environ.get("GITHUB_ACTIONS") != "true":
        return True
    return os.environ.get("GITHUB_WORKFLOW", "") in WORKFLOWS_DEEPSEEK
