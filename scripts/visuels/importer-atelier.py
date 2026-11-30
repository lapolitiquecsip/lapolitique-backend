"""
Importe l'« Atelier des templates LPCS » d'Hippolyte (une page HTML autonome) dans le dépôt de Rose.

L'atelier est LA référence du design : Rose l'ouvre dans Chromium et fait dessiner chaque slide par
ses propres fonctions (src/lib/visuels/atelier.ts). À l'import, une seule correction : le logo
devient le temple officiel SANS flèche (décision d'Hippolyte, 26/11 et 30/11/2026), pour les
carrousels (assets.logo, 85 px) et les posts d'actu (assets.law.mark, 70 px).

Usage : python importer-atelier.py "<atelier d'Hippolyte>.html"
Écrit assets/visuels/atelier/atelier-lpcs.html et affiche ce qui a été remplacé.
"""
import base64
import io
import json
import os
import re
import sys

from PIL import Image, ImageDraw


def logo_sans_fleche(taille):
    """Carré arrondi blanc, temple découpé (géométrie de assets/visuels/logo.svg) ; l'atelier le teinte."""
    k = 8
    W = taille * k
    f = W / 512
    masque = Image.new("L", (W, W), 0)
    d = ImageDraw.Draw(masque)
    d.rounded_rectangle([0, 0, W - 1, W - 1], radius=int(115 * f), fill=255)
    tri = [(256 * f, 150 * f), (372 * f, 232 * f), (140 * f, 232 * f)]
    r = 13 * f
    for a, b in zip(tri, tri[1:] + tri[:1]):
        d.line([a, b], fill=0, width=int(26 * f))
    for x, y in tri:
        d.ellipse([x - r, y - r, x + r, y + r], fill=0)
    for x in (165, 217, 269, 321):
        d.rounded_rectangle([x * f, 262 * f, (x + 26) * f, 380 * f], radius=int(13 * f), fill=0)
    d.rounded_rectangle([120 * f, 392 * f, 392 * f, 420 * f], radius=int(14 * f), fill=0)
    blanc = Image.new("RGBA", (taille, taille), (255, 255, 255, 255))
    blanc.putalpha(masque.resize((taille, taille), Image.LANCZOS))
    tampon = io.BytesIO()
    blanc.save(tampon, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(tampon.getvalue()).decode()


def main():
    source = sys.argv[1]
    racine = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
    sortie = os.path.join(racine, "assets", "visuels", "atelier", "atelier-lpcs.html")
    html = open(source, encoding="utf-8").read()
    m = re.search(r'(<script[^>]*id="art-assets"[^>]*>)(.*?)(</script>)', html, re.S)
    if not m:
        sys.exit("Bloc art-assets introuvable : la structure de l'atelier a changé.")
    assets = json.loads(m.group(2))
    remplaces = []
    if isinstance(assets.get("logo"), str):
        assets["logo"] = logo_sans_fleche(85)
        remplaces.append("logo des carrousels (85 px)")
    if isinstance(assets.get("law"), dict) and isinstance(assets["law"].get("mark"), str):
        assets["law"]["mark"] = logo_sans_fleche(70)
        remplaces.append("logo des posts d'actu (70 px)")
    bloc = json.dumps(assets, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    html = html[: m.start(2)] + bloc + html[m.end(2):]
    os.makedirs(os.path.dirname(sortie), exist_ok=True)
    open(sortie, "w", encoding="utf-8").write(html)
    print(f"Atelier importé ({len(html) / 1e6:.1f} Mo) -> {os.path.relpath(sortie, racine)} ; remplacé : {', '.join(remplaces) or 'rien'}")


if __name__ == "__main__":
    main()
