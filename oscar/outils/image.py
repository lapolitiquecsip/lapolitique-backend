#!/usr/bin/env python3
"""
Images de la DA V5 « Affiche » (carrousels ET reels) : photo réelle, détourée, noir et blanc, contour blanc.

  python3 image.py commons "<recherche>" <dossier> [--n 8]
      (ou "File:<nom exact>" pour un fichier précis). Cherche sur Wikimedia Commons des photos sous licence libre (CC0, domaine public, CC BY, CC BY-SA),
      télécharge les candidates (2400 px) dans <dossier>/brut/ et une planche <dossier>/brut/planche.jpg
      pour choisir. Chaque fichier a son crédit dans <dossier>/credits.json.

  python3 image.py preparer <source> <sortie.png> [--type portrait|objet|batiment|logo] [--deja-detoure]
      Fabrication V5, dans l'ordre : détourage (rembg), noir et blanc, contraste +15 %, contour blanc de 8 px,
      PNG transparent. Un logo n'est ni détouré ni passé en N&B (seule image en couleur autorisée).
      Le crédit de la source est recopié pour la sortie dans credits.json (même dossier).

  python3 image.py verifier <image.png> [--type portrait|objet|batiment|logo]
      Contrôles V5 : transparente (détourée), N&B (sauf logo), contour blanc présent, 1200 px de haut pour un portrait.
      Code de sortie 2 si un contrôle bloque.

Interdits (consignes V5 § 1.3) : image générée par IA d'une personne réelle, photo en couleur (hors logo de parti),
extrait TV ou INA, banque d'images payante, vidéo ou photo de stock pour une personne politique.
"""
import sys, os, json, re, argparse, pathlib, urllib.parse, urllib.request, io

CONTOUR = 8          # px de contour blanc (V5 : 5 à 8 px)
CONTRASTE = 1.15     # +15 %
UA = {"User-Agent": "LPCS-carrousels/5.0 (images sous licence libre ; contact via le site)"}
LICENCES_OK = re.compile(r"^(cc0|public domain|pd|cc[ -]by(-sa)?[ -]?\d(\.\d)?( [a-z]{2,})?|cc[ -]by(-sa)?)$", re.I)


def _credits(dossier):
    f = pathlib.Path(dossier) / "credits.json"
    return f, (json.loads(f.read_text(encoding="utf-8")) if f.exists() else {})


def _ecrire_credit(dossier, nom, credit):
    f, c = _credits(dossier)
    c[nom] = credit
    f.write_text(json.dumps(c, ensure_ascii=False, indent=1), encoding="utf-8")


def _texte(h):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", h or "")).strip()


# ───────────────────────── Commons ─────────────────────────
def commons(recherche, dossier, n=8):
    from PIL import Image
    d = pathlib.Path(dossier); brut = d / "brut"; brut.mkdir(parents=True, exist_ok=True)
    base = {"action": "query", "format": "json", "prop": "imageinfo", "iiprop": "url|size|extmetadata|mime", "iiurlwidth": 2400}
    if recherche.startswith("File:"):   # un fichier précis : « File:Dominique de Villepin 2010.jpg »
        base["titles"] = recherche
    else:
        base.update({"generator": "search", "gsrnamespace": 6, "gsrlimit": 40, "gsrsearch": f"filetype:bitmap {recherche}"})
    q = urllib.parse.urlencode(base)
    r = json.load(urllib.request.urlopen(urllib.request.Request(f"https://commons.wikimedia.org/w/api.php?{q}", headers=UA), timeout=60))
    pages = sorted((r.get("query") or {}).get("pages", {}).values(), key=lambda p: p.get("index", 99))
    gardees = []
    for p in pages:
        ii = (p.get("imageinfo") or [{}])[0]
        md = ii.get("extmetadata") or {}
        lic = _texte((md.get("LicenseShortName") or {}).get("value"))
        if not LICENCES_OK.match(lic) or ii.get("mime") not in ("image/jpeg", "image/png", "image/webp"):
            continue
        if min(ii.get("width", 0), ii.get("height", 0)) < 900:
            continue
        gardees.append((p["title"], ii, lic, _texte((md.get("Artist") or {}).get("value")) or "auteur inconnu"))
        if len(gardees) >= n:
            break
    import time
    vignettes = []
    for k, (titre, ii, lic, auteur) in enumerate(gardees, 1):
        url = ii.get("thumburl") or ii["url"]
        nom = f"{k:02d}-" + re.sub(r"[^a-z0-9]+", "-", titre.lower().replace("file:", ""))[:50].strip("-") + ".jpg"
        for essai in range(4):
            try:
                data = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90).read()
                break
            except Exception as e:  # Commons répond 429 si on enchaîne
                time.sleep(1.5 * (essai + 1))
        else:
            continue
        Image.open(io.BytesIO(data)).convert("RGB").save(brut / nom, quality=94)
        _ecrire_credit(d, f"brut/{nom}", {"auteur": auteur, "licence": lic, "page": ii.get("descriptionurl"), "titre": titre})
        vignettes.append(brut / nom)
        print(f"{nom}  ·  {lic}  ·  {auteur[:60]}")
        time.sleep(0.6)
    if vignettes:
        from PIL import ImageDraw
        T = 300; cols = 4; rows = (len(vignettes) + cols - 1) // cols
        pl = Image.new("RGB", (cols * T, rows * (T + 22)), (40, 40, 40)); dr = ImageDraw.Draw(pl)
        for k, f in enumerate(vignettes):
            im = Image.open(f); im.thumbnail((T - 8, T - 8))
            x, y = (k % cols) * T, (k // cols) * (T + 22)
            pl.paste(im, (x + 4, y + 4)); dr.text((x + 6, y + T + 3), f.name[:40], fill=(240, 240, 240))
        pl.save(brut / "planche.jpg", quality=85)
        print(f"planche : {brut / 'planche.jpg'}")
    else:
        print("Aucune photo libre assez grande : change la recherche (en anglais souvent mieux), ou pas d'image.")


# ───────────────────────── fabrication ─────────────────────────
def preparer(source, sortie, typ="objet", deja=False, agrandir=1.0):
    from PIL import Image, ImageOps, ImageEnhance, ImageFilter, ImageChops
    src = pathlib.Path(source); out = pathlib.Path(sortie)
    im = ImageOps.exif_transpose(Image.open(src)).convert("RGBA")
    if agrandir and agrandir != 1.0:
        # petit objet de banque : agrandissement Lanczos + léger renforcement, AVANT le contour (qui reste à 8 px)
        im = im.resize((round(im.size[0] * agrandir), round(im.size[1] * agrandir)), Image.LANCZOS)
        r, g, b, a0 = im.split()
        im = Image.merge("RGB", (r, g, b)).filter(ImageFilter.UnsharpMask(radius=1.6, percent=60, threshold=2))
        im.putalpha(a0)
    if typ == "logo":
        # Logo officiel : jamais modifié (ni N&B, ni contour) ; seulement recadré sur son contenu.
        bb = im.getchannel("A").getbbox() if im.getchannel("A").getextrema()[0] < 250 else None
        (im.crop(bb) if bb else im).save(out)
        _copier_credit(src, out)
        print(f"logo -> {out} ({im.size[0]}×{im.size[1]})")
        return
    if not deja:
        im = detourer(im, os.environ.get("REMBG_MODELE", "u2net_human_seg" if typ == "portrait" else "silueta"))
    a = im.getchannel("A")
    # bords nets : on durcit l'alpha (les restes de fond à 10-30 % d'opacité font un halo gris)
    a = a.point(lambda v: 0 if v < 40 else (255 if v > 215 else v))
    # taches isolées (miettes de détourage) : ouverture morphologique, puis on ne garde que l'alpha près du sujet
    masque = a.point(lambda v: 255 if v > 60 else 0).filter(ImageFilter.MinFilter(7)).filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.MaxFilter(9))
    a = ImageChops.multiply(a, masque)
    bb = a.getbbox()
    if not bb:
        sys.exit("Détourage vide : la photo n'a pas de sujet net. Choisis une autre photo.")
    im, a = im.crop(bb), a.crop(bb)
    # taille normalisée : le contour doit faire 5 à 8 px UNE FOIS AFFICHÉ (portrait de couverture ≈ 1 000 px de haut,
    # objet ≈ 330-420 px de large) → portrait 1 400 px de haut + contour 11 px ; objet / bâtiment 560 px + contour 8 px
    cible = 1400 if typ == "portrait" else 560
    cote = im.size[1] if typ == "portrait" else max(im.size)
    if cote > cible:
        f = cible / cote
        im = im.resize((round(im.size[0] * f), round(im.size[1] * f)), Image.LANCZOS); a = im.getchannel("A")
    contour_px = 11 if typ == "portrait" else CONTOUR
    # 3. N&B + contraste +15 %
    gris = ImageOps.grayscale(im.convert("RGB"))
    gris = ImageEnhance.Contrast(gris).enhance(CONTRASTE)
    # 4. contour blanc de 8 px
    pad = contour_px + 4
    W, H = im.size[0] + 2 * pad, im.size[1] + 2 * pad
    a2 = Image.new("L", (W, H), 0); a2.paste(a, (pad, pad))
    contour = a2.point(lambda v: 255 if v > 90 else 0).filter(ImageFilter.MaxFilter(2 * contour_px + 1)).filter(ImageFilter.GaussianBlur(1.1))
    fond = Image.new("RGBA", (W, H), (255, 255, 255, 0)); fond.putalpha(contour)
    sujet = Image.new("RGBA", (W, H), (0, 0, 0, 0)); sujet.paste(Image.merge("RGBA", (gris, gris, gris, a)), (pad, pad))
    fin = Image.alpha_composite(fond, sujet)
    out.parent.mkdir(parents=True, exist_ok=True)
    fin.save(out)
    _copier_credit(src, out)
    print(f"{typ} -> {out} ({W}×{H})")
    verifier(out, typ, sortir=False)


MODELES = {"silueta": "https://github.com/danielgatis/rembg/releases/download/v0.0.0/silueta.onnx",
           "u2net_human_seg": "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net_human_seg.onnx"}


def detourer(im, modele="silueta"):
    """Détourage : rembg s'il est installé ; sinon le même réseau (famille U²-Net) lancé directement avec onnxruntime
    (serveur au disque plein : onnxruntime + numpy suffisent, pas de scipy / numba)."""
    try:
        from rembg import remove, new_session
        try:
            return remove(im, session=new_session(modele))
        except Exception:
            return remove(im, session=new_session("silueta"))
    except ImportError:
        pass
    import numpy as np, onnxruntime as ort
    from PIL import Image
    d = pathlib.Path(os.environ.get("U2NET_HOME", pathlib.Path.home() / ".u2net")); d.mkdir(parents=True, exist_ok=True)
    f = d / f"{modele}.onnx"
    if not f.exists() and modele != "silueta":
        import shutil
        if shutil.disk_usage(d).free < 1_000_000_000:   # le modèle portrait pèse 176 Mo : pas sur un disque presque plein
            print(f"disque presque plein : détourage avec silueta (43 Mo) au lieu de {modele}")
            modele, f = "silueta", d / "silueta.onnx"
    if not f.exists():
        print(f"téléchargement du modèle {modele}…")
        urllib.request.urlretrieve(MODELES[modele], f)
    sess = ort.InferenceSession(str(f), providers=["CPUExecutionProvider"])
    rgb = im.convert("RGB")
    x = np.asarray(rgb.resize((320, 320), Image.LANCZOS), dtype=np.float32) / 255.0
    x = x / max(x.max(), 1e-6)
    x = (x - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array([0.229, 0.224, 0.225], dtype=np.float32)
    x = x.transpose(2, 0, 1)[None].astype(np.float32)
    y = sess.run(None, {sess.get_inputs()[0].name: x})[0][:, 0, :, :]
    y = (y - y.min()) / max(float(y.max() - y.min()), 1e-6)
    masque = Image.fromarray((np.squeeze(y) * 255).astype("uint8"), "L").resize(rgb.size, Image.LANCZOS)
    out = rgb.convert("RGBA")
    out.putalpha(masque)
    return out


def _copier_credit(src, out):
    """Le crédit de la photo source suit l'image fabriquée (même dossier credits.json)."""
    for d in (src.parent, src.parent.parent):
        f, c = _credits(d)
        cle = next((k for k in c if pathlib.Path(k).name == src.name), None)
        if cle:
            f2, c2 = _credits(out.parent)
            c2[out.name] = c[cle]
            f2.write_text(json.dumps(c2, ensure_ascii=False, indent=1), encoding="utf-8")
            return


# ───────────────────────── contrôles ─────────────────────────
def mesures(path):
    """Saturation moyenne des pixels opaques, part transparente, présence d'un liseré blanc."""
    from PIL import Image
    im = Image.open(path).convert("RGBA")
    im.thumbnail((400, 400))
    px = list(im.get_flattened_data()) if hasattr(im, "get_flattened_data") else list(im.getdata())
    opaques = [p for p in px if p[3] > 200]
    if not opaques:
        return {"vide": True}
    sat = sum(max(p[:3]) - min(p[:3]) for p in opaques) / len(opaques)
    transp = sum(1 for p in px if p[3] < 20) / len(px)
    # liseré : la bande extérieure du sujet est quasi blanche
    from PIL import ImageFilter
    a = im.getchannel("A").point(lambda v: 255 if v > 128 else 0)
    er = a.filter(ImageFilter.MinFilter(3))
    rgb = im.convert("RGB")
    bande = [rgb.getpixel((x, y)) for y in range(0, im.size[1], 2) for x in range(0, im.size[0], 2)
             if a.getpixel((x, y)) and not er.getpixel((x, y))]
    blanc = (sum(1 for p in bande if min(p) > 225) / len(bande)) if bande else 0
    return {"vide": False, "saturation": sat, "transparent": transp, "liseré_blanc": blanc}


def verifier(path, typ="objet", sortir=True):
    from PIL import Image
    pb = []
    m = mesures(path)
    h = Image.open(path).size[1]
    if m.get("vide"):
        pb.append((True, "image vide"))
    else:
        if typ != "logo":
            if m["saturation"] > 6:
                pb.append((True, f"photo en COULEUR (saturation {m['saturation']:.0f}) : passe-la par « image.py preparer » (N&B obligatoire, seul un logo de parti reste en couleur)"))
            if m["transparent"] < 0.03:
                pb.append((True, "image non détourée (aucune transparence) : passe-la par « image.py preparer »"))
            elif m["liseré_blanc"] < 0.5:
                pb.append((False, "pas de contour blanc net autour du sujet : passe-la par « image.py preparer »"))
        if typ == "portrait" and h < 1200:
            pb.append((h < 700, f"portrait de {h} px de haut (V5 : 1200 px au moins) : cherche une photo plus grande"))
    for grave, q in pb:
        print(("BLOQUANT " if grave else "à voir   ") + f"{pathlib.Path(path).name} : {q}")
    if sortir:
        sys.exit(2 if any(g for g, _ in pb) else 0)
    return pb


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sp = ap.add_subparsers(dest="cmd", required=True)
    c = sp.add_parser("commons"); c.add_argument("recherche"); c.add_argument("dossier"); c.add_argument("--n", type=int, default=8)
    p = sp.add_parser("preparer"); p.add_argument("source"); p.add_argument("sortie")
    p.add_argument("--type", default="objet", choices=["portrait", "objet", "batiment", "logo"]); p.add_argument("--deja-detoure", action="store_true")
    p.add_argument("--agrandir", type=float, default=1.0, help="facteur d'agrandissement (petits objets de banque)")
    v = sp.add_parser("verifier"); v.add_argument("image"); v.add_argument("--type", default="objet", choices=["portrait", "objet", "batiment", "logo"])
    a = ap.parse_args()
    if a.cmd == "commons":
        commons(a.recherche, a.dossier, a.n)
    elif a.cmd == "preparer":
        preparer(a.source, a.sortie, a.type, a.deja_detoure, a.agrandir)
    else:
        verifier(a.image, a.type)
