"""
Prépare l'illustration qu'Hippolyte envoie sur WhatsApp pour une actu (28/11/2026).

- Image déjà détourée (PNG avec une vraie transparence) : gardée telle quelle, recadrée au sujet.
- Sinon : fond retiré avec IS-Net général (rembg « isnet-general-use », Apache 2.0) ; masque dur,
  trous fermés bouchés (entre des colonnes, des fenêtres), petits morceaux isolés retirés, bas posé
  net. Les couleurs de son image sont GARDÉES (un drapeau en couleur sur un bâtiment noir et blanc).

Usage : illustration.py --modele isnet-general-use.onnx entree sortie.png
Affiche une ligne JSON : {"ratio": largeur/hauteur, "detoure": true|false}.
"""
import argparse
import json

import cv2
import numpy as np
from PIL import Image, ImageFilter, ImageOps


def masque(session, img):
    x = np.asarray(img.convert("RGB").resize((1024, 1024), Image.BILINEAR), dtype=np.float32) / 255.0 - 0.5
    y = session.run(None, {session.get_inputs()[0].name: x.transpose(2, 0, 1)[None]})[0][0, 0]
    y = (y - y.min()) / (y.max() - y.min() + 1e-8)
    return np.asarray(Image.fromarray((y * 255).astype(np.uint8)).resize(img.size, Image.BICUBIC), dtype=np.float32)


def nettoyer(A):
    b = (A > 110).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(b)
    if n <= 1:
        return b * 255
    plus = stats[1:, cv2.CC_STAT_AREA].max()
    garde = np.zeros_like(b)
    for k in range(1, n):
        if stats[k, cv2.CC_STAT_AREA] >= 0.03 * plus:
            garde[lab == k] = 1
    # Trous : le vide relié au haut ou aux côtés (70 % supérieurs) est le fond ; le reste est bouché.
    vide = (1 - garde).astype(np.uint8)
    h, w = vide.shape
    marque = np.zeros((h + 2, w + 2), np.uint8)
    for x in range(w):
        if vide[0, x] == 1:
            cv2.floodFill(vide, marque, (x, 0), 2)
    for y in range(int(h * 0.7)):
        for x in (0, w - 1):
            if vide[y, x] == 1:
                cv2.floodFill(vide, marque, (x, y), 2)
    garde[vide == 1] = 1
    return garde * 255


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--modele", required=True)
    a.add_argument("entree")
    a.add_argument("sortie")
    o = a.parse_args()
    img = ImageOps.exif_transpose(Image.open(o.entree))
    if max(img.size) > 2000:
        img.thumbnail((2000, 2000), Image.LANCZOS)
    rgba = img.convert("RGBA")
    alpha = np.asarray(rgba)[:, :, 3]
    detoure = False
    if (alpha < 20).mean() < 0.05:   # pas (ou presque pas) de transparence : on retire le fond
        import onnxruntime as ort
        session = ort.InferenceSession(o.modele, providers=["CPUExecutionProvider"])
        m = Image.fromarray(nettoyer(masque(session, img)).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.7))
        rgba.putalpha(m)
        detoure = True
    boite = rgba.getchannel("A").point(lambda v: 255 if v > 128 else 0).getbbox()
    if boite:
        g, h, d, b = boite
        A = np.asarray(rgba.getchannel("A"), dtype=np.float32)[h:b, g:d]
        lignes = (A > 128).mean(axis=1)
        pleines = np.where(lignes > 0.5 * lignes.max())[0]
        b2 = h + (pleines.max() + 1 if len(pleines) else b - h)
        rgba = rgba.crop((g, h, d, min(b, b2 + 4)))
    rgba.save(o.sortie, optimize=True)
    print(json.dumps({"ratio": round(rgba.width / max(1, rgba.height), 4), "detoure": detoure}))


if __name__ == "__main__":
    main()
