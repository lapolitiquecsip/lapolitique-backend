#!/usr/bin/env python3
"""Secours du lanceur (31/12/2026). Les tâches sont lancées par le serveur (lpcs-serveur/lanceur.py). S'il tombe, plus
rien ne part : ce passage, planifié chez GitHub, le constate et lance lui-même ce qui a été manqué. Serveur vivant = il ne
fait rien, donc jamais de double lancement. Même fichier dans les deux dépôts, chacun s'occupe du sien.
  secours-lanceur.py [--essai]   --essai : fait comme si le serveur était tombé, sans rien lancer"""
import json, os, re, subprocess, sys
from datetime import datetime, timedelta, timezone
TEMOIN = "lapolitiquecsip/lapolitique-backend"   # le serveur y lance une dizaine de tâches par heure; ses lancements portent le compte lapolitiquecsip, ceux du secours non
ICI = os.environ.get("GITHUB_REPOSITORY") or sys.argv[-1]
ESSAI = "--essai" in sys.argv; MUET_MIN = 100; RECUL_H = 12

def gh(*a):
    r = subprocess.run(["gh", *a], capture_output=True, text=True, timeout=60)
    if r.returncode: raise RuntimeError(r.stderr.strip()[:300])
    return r.stdout
def champ(s, lo, hi):
    r = set()
    for p in s.split(","):
        pas = 1
        if "/" in p: p, pas = p.split("/"); pas = int(pas)
        if p == "*": a, b = lo, hi
        elif "-" in p: a, b = map(int, p.split("-"))
        else: a = int(p); b = hi if pas > 1 else a
        r.update(range(a, b + 1, pas))
    return r
def correspond(cron, t):
    m, h, dom, mois, dow = cron.split()
    if t.minute not in champ(m, 0, 59) or t.hour not in champ(h, 0, 23) or t.month not in champ(mois, 1, 12): return False
    j = t.day in champ(dom, 1, 31); s = (t.isoweekday() % 7) in {x % 7 for x in champ(dow, 0, 7)}
    return True if dom == dow == "*" else s if dom == "*" else j if dow == "*" else j or s
def dernier_du(cron, t0):
    """Dernière heure prévue, entre il y a RECUL_H heures et il y a 10 minutes."""
    for k in range(10, RECUL_H * 60):
        t = t0 - timedelta(minutes=k)
        if correspond(cron, t): return t
quand = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))

def main():
    t0 = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    L = json.loads(gh("api", f"repos/{TEMOIN}/actions/runs?event=workflow_dispatch&actor=lapolitiquecsip&per_page=1"))["workflow_runs"]
    muet = (t0 - quand(L[0]["created_at"])).total_seconds() / 60 if L else 1e9
    print(f"Dernier lancement par le serveur : il y a {muet:.0f} min.")
    if muet < MUET_MIN and not ESSAI: return
    if not ESSAI: print("::warning::Serveur muet : GitHub lance les tâches manquées.")
    dossier = os.path.join(os.path.dirname(os.path.abspath(__file__)), "workflows"); n = 0
    for f in sorted(os.listdir(dossier)):
        texte = open(f"{dossier}/{f}", encoding="utf-8").read(); crons = re.findall(r"^\s*#\s*lanceur:\s*['\"]([^'\"]+)['\"]", texte, re.M)
        dus = {c: d for c in crons if (d := dernier_du(c, t0))}
        if not dus: continue
        try:
            R = json.loads(gh("api", f"repos/{ICI}/actions/workflows/{f}/runs?per_page=1"))["workflow_runs"]
            vu = quand(R[0]["created_at"]) if R else t0 - timedelta(days=999)
            manques = [c for c, d in dus.items() if vu < d]
            horaire = bool(re.search(r"^\s+horaire:\s*$", texte, re.M))
            for c in manques if horaire else manques[:1]:
                n += 1; print(("à lancer " if ESSAI else "lancé ") + f, f"(prévu {dus[c]:%d/%m %H:%M} UTC)")
                if not ESSAI: gh("workflow", "run", f, "-R", ICI, "--ref", "main", *(["-f", f"horaire={c}"] if horaire else []))
        except Exception as e: print(f"::warning::{f} : {e}")
    print(n, "tâche(s)")
main()
