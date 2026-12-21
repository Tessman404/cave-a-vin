"""Serveur HTTP : API JSON + interface web. Uniquement la bibliothèque standard Python."""

import base64
import binascii
import hmac
import json
import logging
import mimetypes
import os
import re
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import __version__, alertes, cave, garde_ia, ha, ia, photo, scan
from .cave import ErreurAPI
from .db import maintenant

log = logging.getLogger("cave_a_vin")

STATIC = Path(__file__).parent / "static"
mimetypes.add_type("font/woff2", ".woff2")
INGRESS_IP = "172.30.32.2"  # adresse du proxy « ingress » de Home Assistant
TAILLE_MAX = 15 * 1024 * 1024
ROUTES = []


def route(methode, motif):
    def deco(fn):
        ROUTES.append((methode, re.compile("^" + motif + "$"), fn))
        return fn
    return deco


class Reponse:
    def __init__(self, corps, type_="application/json; charset=utf-8", status=200, entetes=None):
        self.corps, self.type, self.status, self.entetes = corps, type_, status, entetes or {}


# --------------------------------------------------------------------------- routes

def _fichier_photo(app, nom):
    """Chemin d'une photo, uniquement dans le dossier des photos (une sauvegarde importée n'est pas fiable)."""
    if not nom or Path(nom).name != nom:
        return None
    return app.photos / nom


@route("GET", "api/health")
def _sante(app, req):
    return {"status": "ok", "version": __version__, "addon": ha.mode_addon()}


_derniere_version = {"quand": 0.0, "valeur": None}
DEPOT = "https://github.com/Tessman404/cave-a-vin"


def _version_tuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", v or "")[:3])


@route("GET", "api/version")
def _version(app, req):
    """Version installée et dernière version publiée sur GitHub (vérifiée au plus toutes les 6 heures)."""
    import time
    import urllib.request
    if time.time() - _derniere_version["quand"] > 6 * 3600:
        _derniere_version["quand"] = time.time()
        try:
            with urllib.request.urlopen("https://raw.githubusercontent.com/Tessman404/cave-a-vin/main/cave_a_vin/config.yaml",
                                        timeout=8) as rep:
                m = re.search(r'^version:\s*"?([\d.]+)', rep.read().decode(errors="replace"), re.M)
                _derniere_version["valeur"] = m.group(1) if m else None
        except Exception as e:  # pas d'internet, GitHub injoignable : on ne bloque rien
            log.info("Vérification de mise à jour impossible : %s", e)
            _derniere_version["quand"] = time.time() - 5 * 3600  # nouvel essai dans une heure
    derniere = _derniere_version["valeur"]
    return {"version": __version__, "latest_version": derniere,
            "update_available": bool(derniere) and _version_tuple(derniere) > _version_tuple(__version__),
            "changelog_url": f"{DEPOT}/blob/main/cave_a_vin/CHANGELOG.md"}


@route("GET", "api/stats")
def _stats(app, req):
    return cave.statistiques(app.db)


@route("GET", "api/referentiel")
def _referentiel(app, req):
    return {
        "couleurs": cave.COULEURS, "statuts": cave.STATUTS, "plats": {k: v["label"] for k, v in cave.PLATS.items()},
        "plats_icones": {k: v["icone"] for k, v in cave.PLATS.items()},
        "raisons_entree": cave.RAISONS_ENTREE, "raisons_sortie": cave.RAISONS_SORTIE,
        "autocompletion": cave.autocompletion(app.db), "annee": cave.annee_courante(),
        "addon": ha.mode_addon(), "version": __version__,
        "nom_cave": app.reglages().get("nom_cave") or "Tessvine",
        "langue": app.reglages().get("langue") or "fr",
        "devise": app.reglages().get("devise") or "",
        "retour": {k: app.reglages().get(f"retour_{k}") for k in ("actif", "libelle", "lien")},
        "ha_url": (app.reglages().get("ha_url") or "").rstrip("/"),
    }


@route("GET", "api/vins")
def _vins(app, req):
    return cave.lister_vins(app.db, req.query)


@route("POST", "api/vins")
def _creer_vin(app, req):
    data = req.json()
    vin = cave.creer_vin(app.db, data)
    photo_demandee = data.get("photo") or {}
    if photo_demandee.get("brouillon"):
        ident = str(photo_demandee["brouillon"])
        original = app.brouillons.original(ident).read_bytes()
        rendu = None
        if photo_demandee.get("fond"):
            rendu = app.brouillons.rendu(ident, photo_demandee["fond"],
                                         _cadrage(app, photo_demandee.get("cadrage"))).read_bytes()
        _enregistrer_photos(app, vin["id"], original, rendu)
        app.brouillons.supprimer(ident)
        vin = cave.lire_vin(app.db, vin["id"])
    if photo_demandee.get("verso"):
        _enregistrer_verso(app, vin["id"], _decoder_image(photo_demandee["verso"]))
        vin = cave.lire_vin(app.db, vin["id"])
    if vin["garde_source"] != "manuel":
        app.planificateur.estimer_en_arriere_plan(vin["id"])
    return vin, 201


@route("POST", r"api/vins/(\d+)/autre-millesime")
def _autre_millesime(app, req, vin_id):
    """Même vin, autre année : la fiche et les photos sont reprises, la garde est réestimée pour ce millésime."""
    vin = cave.autre_millesime(app.db, int(vin_id), req.json())
    source = app.db.one("SELECT photo, photo_originale, photo_verso FROM vins WHERE id = ?", (int(vin_id),))
    noms = {}
    for champ in ("photo", "photo_originale", "photo_verso"):
        chemin = _fichier_photo(app, source[champ])
        if chemin and chemin.exists():
            noms[champ] = noms.get(source[champ]) or f"vin-{vin['id']}-{os.urandom(4).hex()}{'-verso' if champ == 'photo_verso' else ''}.jpg"
            if not (app.photos / noms[champ]).exists():
                (app.photos / noms[champ]).write_bytes(chemin.read_bytes())
            noms[source[champ]] = noms[champ]  # photo affichée = photo d'origine : un seul fichier
    if any(c in noms for c in ("photo", "photo_originale", "photo_verso")):
        with app.db.transaction() as conn:
            conn.execute("UPDATE vins SET photo = ?, photo_originale = ?, photo_verso = ? WHERE id = ?",
                         (noms.get("photo"), noms.get("photo_originale"), noms.get("photo_verso"), vin["id"]))
        vin = cave.lire_vin(app.db, vin["id"])
    app.planificateur.estimer_en_arriere_plan(vin["id"])
    return vin, 201


@route("GET", r"api/vins/(\d+)")
def _vin(app, req, vin_id):
    return cave.lire_vin(app.db, int(vin_id))


@route("PUT", r"api/vins/(\d+)")
def _modifier_vin(app, req, vin_id):
    return cave.modifier_vin(app.db, int(vin_id), req.json())


@route("POST", r"api/vins/(\d+)/entree")
def _entree(app, req, vin_id):
    return cave.ajouter_bouteilles(app.db, int(vin_id), req.json())


@route("POST", r"api/mouvements/(\d+)/annuler")
def _annuler_sortie(app, req, mouvement_id):
    return cave.annuler_sortie(app.db, int(mouvement_id))


@route("PUT", r"api/mouvements/(\d+)")
def _noter_mouvement(app, req, mouvement_id):
    return cave.noter_mouvement(app.db, int(mouvement_id), req.json())


@route("POST", r"api/vins/(\d+)/sortie")
def _sortie(app, req, vin_id):
    return cave.sortir_bouteilles(app.db, int(vin_id), req.json())


@route("DELETE", r"api/vins/(\d+)")
def _supprimer_vin(app, req, vin_id):
    for nom in cave.supprimer_vin(app.db, int(vin_id)):
        _effacer_photo(app, nom)
    return {"ok": True}


def _cadrage(app, demande):
    """Cadrage demandé, sinon celui des réglages (gros plan sur l'étiquette par défaut)."""
    if demande in photo.CADRAGES:
        return demande
    defaut = app.reglages().get("cadrage_defaut")
    return defaut if defaut in photo.CADRAGES else "etiquette"


def _decoder_image(image):
    m = re.match(r"^data:image/(jpeg|png|webp);base64,(.+)$", image or "", re.S)
    if not m:
        raise ErreurAPI("Image invalide (JPEG, PNG ou WebP attendu)")
    try:
        return base64.b64decode(m.group(2), validate=True)
    except (binascii.Error, ValueError):
        raise ErreurAPI("Image illisible")


def _effacer_photo(app, nom):
    chemin = _fichier_photo(app, nom)
    if chemin:
        chemin.unlink(missing_ok=True)
        chemin.with_name(chemin.name + ".detour.png").unlink(missing_ok=True)


def _enregistrer_photos(app, vin_id, original, rendu=None):
    """Enregistre la photo affichée (rendu sur fond, ou l'original) et garde l'original pour changer de fond."""
    anciens = app.db.one("SELECT photo, photo_originale FROM vins WHERE id = ?", (vin_id,))
    if photo.pil_disponible():
        original = photo.jpeg(photo.ouvrir(original), 90)
    jeton = os.urandom(4).hex()
    nom_original = f"vin-{vin_id}-{jeton}-original.jpg"
    nom_affiche = f"vin-{vin_id}-{jeton}.jpg"
    (app.photos / nom_original).write_bytes(original)
    (app.photos / nom_affiche).write_bytes(rendu or original)
    with app.db.transaction() as conn:
        conn.execute("UPDATE vins SET photo = ?, photo_originale = ?, updated_at = ? WHERE id = ?",
                     (nom_affiche, nom_original, maintenant(), vin_id))
    for nom in (anciens or {}).values():
        _effacer_photo(app, nom)


def _ecrire_jpeg(app, prefixe, contenu):
    """Enregistre une photo (recompressée en JPEG si possible) dans le dossier des photos et renvoie son nom."""
    if photo.pil_disponible():
        contenu = photo.jpeg(photo.ouvrir(contenu), 90)
    nom = f"{prefixe}-{os.urandom(4).hex()}.jpg"
    (app.photos / nom).write_bytes(contenu)
    return nom


def _enregistrer_verso(app, vin_id, contenu):
    """Garde la photo de la contre-étiquette d'un vin (remplace la précédente)."""
    ancien = app.db.one("SELECT photo_verso FROM vins WHERE id = ?", (vin_id,))
    nom = _ecrire_jpeg(app, f"vin-{vin_id}-verso", contenu)
    with app.db.transaction() as conn:
        conn.execute("UPDATE vins SET photo_verso = ?, updated_at = ? WHERE id = ?", (nom, maintenant(), vin_id))
    if ancien:
        _effacer_photo(app, ancien["photo_verso"])


def _reponse_photo(app, nom):
    chemin = _fichier_photo(app, nom)
    if not chemin or not chemin.exists():
        raise ErreurAPI("Pas de photo", 404)
    return Reponse(chemin.read_bytes(), "image/jpeg", entetes={"Cache-Control": "no-cache"})


@route("GET", r"api/vins/(\d+)/photo")
def _photo(app, req, vin_id):
    vin = app.db.one("SELECT photo, photo_originale, photo_verso FROM vins WHERE id = ?", (int(vin_id),))
    if req.query.get("face") == "verso":
        return _reponse_photo(app, vin and vin["photo_verso"])
    champ = "photo_originale" if req.query.get("original") == "1" else "photo"
    chemin = _fichier_photo(app, vin[champ]) if vin else None
    if not chemin or not chemin.exists():
        raise ErreurAPI("Pas de photo", 404)
    return Reponse(chemin.read_bytes(), "image/jpeg", entetes={"Cache-Control": "no-cache"})


@route("PUT", r"api/vins/(\d+)/photo")
def _envoyer_photo(app, req, vin_id):
    vin_id = int(vin_id)
    cave.lire_vin(app.db, vin_id, details=False)
    data = req.json()
    original = _decoder_image(data.get("image"))
    rendu, avertissement = None, None
    if data.get("fond"):
        try:
            rendu = photo.jpeg(app.atelier.composer(app.atelier.detourer(photo.ouvrir(original)), data["fond"],
                                                    _cadrage(app, data.get("cadrage"))))
        except photo.PhotoErreur as e:
            avertissement = f"Photo enregistrée sans détourage : {e}"
    _enregistrer_photos(app, vin_id, original, rendu)
    return {"ok": True, "avertissement": avertissement}


@route("POST", r"api/vins/(\d+)/photo/fond")
def _changer_fond(app, req, vin_id):
    """Remet la bouteille sur un autre fond (ou sur sa photo d'origine si le fond est vide)."""
    vin_id = int(vin_id)
    vin = app.db.one("SELECT photo, photo_originale FROM vins WHERE id = ?", (vin_id,))
    if not vin:
        raise ErreurAPI("Vin introuvable", 404)
    if not vin["photo_originale"] and vin["photo"]:
        # photo ajoutée avant la version 1.2 : elle devient la photo d'origine
        with app.db.transaction() as conn:
            conn.execute("UPDATE vins SET photo_originale = photo WHERE id = ?", (vin_id,))
        vin["photo_originale"] = vin["photo"]
    original = _fichier_photo(app, vin["photo_originale"])
    if not original or not original.exists():
        raise ErreurAPI("Ce vin n'a pas de photo : prenez-en une d'abord", 409)
    fond = req.json().get("fond") or ""
    cadrage = _cadrage(app, req.json().get("cadrage"))
    if fond:
        cache = original.with_name(original.name + ".detour.png")
        if cache.exists():
            sujet = photo.Image.open(cache).convert("RGBA")
        else:
            sujet = app.atelier.detourer(photo.ouvrir(original.read_bytes()))
            sujet.save(cache)
        contenu = photo.jpeg(app.atelier.composer(sujet, fond, cadrage))
    else:
        contenu = original.read_bytes()
    nom = f"vin-{vin_id}-{os.urandom(4).hex()}.jpg"
    (app.photos / nom).write_bytes(contenu)
    with app.db.transaction() as conn:
        conn.execute("UPDATE vins SET photo = ?, updated_at = ? WHERE id = ?", (nom, maintenant(), vin_id))
    if vin["photo"] != vin["photo_originale"]:
        chemin = _fichier_photo(app, vin["photo"])
        if chemin:
            chemin.unlink(missing_ok=True)
    return {"ok": True}


@route("DELETE", r"api/vins/(\d+)/photo")
def _supprimer_photo(app, req, vin_id):
    vin = app.db.one("SELECT photo, photo_originale FROM vins WHERE id = ?", (int(vin_id),))
    if vin:
        for nom in vin.values():
            _effacer_photo(app, nom)
        with app.db.transaction() as conn:
            conn.execute("UPDATE vins SET photo = NULL, photo_originale = NULL WHERE id = ?", (int(vin_id),))
    return {"ok": True}


@route("PUT", r"api/vins/(\d+)/verso")
def _envoyer_verso(app, req, vin_id):
    vin_id = int(vin_id)
    cave.lire_vin(app.db, vin_id, details=False)
    _enregistrer_verso(app, vin_id, _decoder_image(req.json().get("image")))
    return {"ok": True}


@route("DELETE", r"api/vins/(\d+)/verso")
def _supprimer_verso(app, req, vin_id):
    vin = app.db.one("SELECT photo_verso FROM vins WHERE id = ?", (int(vin_id),))
    if vin and vin["photo_verso"]:
        _effacer_photo(app, vin["photo_verso"])
        with app.db.transaction() as conn:
            conn.execute("UPDATE vins SET photo_verso = NULL, updated_at = ? WHERE id = ?", (maintenant(), int(vin_id)))
    return {"ok": True}


# --------------------------------------------------------------------------- ajout assisté : scan, photo, IA

@route("GET", "api/capacites")
def _capacites(app, req):
    reglages = app.reglages()
    return {
        "detourage": photo.detourage_disponible(),
        "detourage_raison": photo.RAISON_SANS_DETOURAGE,
        "qualite_detourage": reglages.get("detourage_qualite"),
        "fonds": [{"id": k, "label": v} for k, v in photo.FONDS.items()],
        "fond_defaut": reglages.get("fond_defaut") or "cave-voutee",
        "cadrages": [{"id": k, "label": v} for k, v in photo.CADRAGES.items()],
        "cadrage_defaut": _cadrage(app, None),
        "ia": ia.etat(reglages),
        "ia_texte": ia.etat(reglages, image=False),
    }


@route("GET", r"api/scan/(\w+)")
def _scan(app, req, code):
    try:
        code = scan.nettoyer_code(code)
    except scan.ScanErreur as e:
        raise ErreurAPI(str(e))
    resultat = {"code": code, "local": cave.vin_par_code_barre(app.db, code), "externe": None, "erreur": None}
    if not resultat["local"]:
        try:
            resultat["externe"] = scan.chercher(code)
        except scan.ScanErreur as e:
            resultat["erreur"] = str(e)
    return resultat


@route("POST", "api/brouillons")
def _creer_brouillon(app, req):
    data = req.json()
    if data.get("url"):
        contenu = scan.telecharger_image(data["url"])
    else:
        contenu = _decoder_image(data.get("image"))
    return {"id": app.brouillons.creer(contenu)}, 201


@route("POST", r"api/brouillons/(\w+)/rendu")
def _rendu_brouillon(app, req, ident):
    fond = req.json().get("fond") or ""
    cadrage = _cadrage(app, req.json().get("cadrage"))
    app.brouillons.rendu(ident, fond, cadrage)
    return {"ok": True, "fond": fond, "cadrage": cadrage}


@route("GET", r"api/brouillons/(\w+)/image")
def _image_brouillon(app, req, ident):
    chemin = app.brouillons.rendu(ident, req.query.get("fond") or "", _cadrage(app, req.query.get("cadrage")))
    return Reponse(chemin.read_bytes(), "image/jpeg", entetes={"Cache-Control": "no-cache"})


@route("POST", r"api/brouillons/(\w+)/lire")
def _lire_brouillon(app, req, ident):
    # le verso (contre-étiquette) est facultatif : il aide l'IA mais n'est jamais conservé
    verso = req.json().get("verso")
    verso_jpeg = photo.jpeg(photo.ouvrir(_decoder_image(verso)), 85) if verso else None
    return {"champs": ia.lire_etiquette(app.reglages(), app.brouillons.original(ident).read_bytes(),
                                         verso_jpeg=verso_jpeg)}


@route("POST", r"api/vins/(\d+)/garde-ia")
def _garde_ia(app, req, vin_id):
    """Demande explicite : l'estimation de l'IA remplace la garde actuelle (sauf « appliquer »: false)."""
    appliquer = "forcer" if req.json().get("appliquer", True) is not False else False
    return garde_ia.estimer_vin(app.db, app.reglages(), int(vin_id), appliquer=appliquer)


@route("GET", "api/ia/gardes")
def _etat_gardes(app, req):
    reglages = app.reglages()
    return {**app.planificateur.etat, "auto": reglages.get("ia_garde_auto") == "1",
            "derniere": reglages.get("ia_garde_derniere") or None, "ia": ia.etat(reglages, image=False)}


@route("POST", "api/ia/gardes")
def _lancer_gardes(app, req):
    possible = ia.etat(app.reglages(), image=False)
    if not possible["possible"]:
        raise ErreurAPI(possible["raison"], 409)
    app.planificateur.lancer()
    return _etat_gardes(app, req), 202


@route("GET", "api/ia/valeurs")
def _etat_valeurs(app, req):
    return {**app.planificateur.etat_valeurs, "ia": ia.etat(app.reglages(), image=False)}


@route("POST", "api/ia/valeurs")
def _lancer_valeurs(app, req):
    """Réestime la valeur de tous les vins dans la devise des réglages (après un changement de devise)."""
    possible = ia.etat(app.reglages(), image=False)
    if not possible["possible"]:
        raise ErreurAPI(possible["raison"], 409)
    app.planificateur.lancer_valeurs()
    return _etat_valeurs(app, req), 202


@route("GET", "api/ia/diagnostic")
def _diagnostic_ia(app, req):
    return ia.diagnostic(app.reglages())


@route("GET", "api/ia/entites")
def _entites_ia(app, req):
    return ia.entites(app.reglages())


@route("GET", "api/garde")
def _garde(app, req):
    q = req.query
    prix = q.get("valeur") or q.get("prix_achat") or None
    try:
        prix = float(prix.replace(",", ".")) if prix else None
    except ValueError:
        prix = None
    annee_achat = q.get("annee_achat") if (q.get("annee_achat") or "").isdigit() else None
    return cave.estimer_garde(q.get("couleur", "rouge"), q.get("millesime") or None, q.get("region", ""),
                              q.get("appellation", ""), prix, annee_achat, ia.devise_code(app.reglages()))


@route("GET", "api/candidats-cave")
def _candidats_cave(app, req):
    # ?casier=ID : seulement les vins prévus pour ce casier (#26)
    casier = req.query.get("casier")
    couleurs = ""
    if casier:
        ligne = app.db.one("SELECT couleurs FROM caves WHERE id = ?", (int(casier) if casier.isdigit() else 0,))
        couleurs = ligne["couleurs"] if ligne else ""
    return cave.candidats_cave(app.db, couleurs=couleurs)


@route("GET", "api/bouteilles/non-rangees")
def _non_rangees(app, req):
    return cave.bouteilles_sans_emplacement(app.db)


@route("PUT", r"api/bouteilles/(\d+)")
def _deplacer(app, req, bouteille_id):
    return cave.deplacer_bouteille(app.db, int(bouteille_id), req.json())


@route("GET", "api/caves")
def _caves(app, req):
    return cave.lister_caves(app.db)


@route("POST", "api/caves")
def _creer_cave(app, req):
    return cave.creer_cave(app.db, req.json()), 201


@route("GET", r"api/caves/(\d+)")
def _cave(app, req, cave_id):
    return cave.lire_cave(app.db, int(cave_id))


@route("PUT", r"api/caves/(\d+)")
def _modifier_cave(app, req, cave_id):
    return cave.modifier_cave(app.db, int(cave_id), req.json())


@route("DELETE", r"api/caves/(\d+)")
def _supprimer_cave(app, req, cave_id):
    cave.supprimer_cave(app.db, int(cave_id))
    return {"ok": True}


@route("GET", "api/mouvements")
def _mouvements(app, req):
    try:
        limite = int(req.query.get("limite", 200))
    except ValueError:
        raise ErreurAPI("Limite invalide")
    return cave.lister_mouvements(app.db, limite, req.query.get("type"))


@route("GET", "api/envies")
def _envies(app, req):
    return cave.lister_envies(app.db)


@route("POST", "api/envies")
def _creer_envie(app, req):
    """Crée une envie ; avec les photos de l'ajout (brouillon de l'étiquette, verso en image), elles sont gardées."""
    data = req.json()
    # les images sont lues avant la création, pour ne pas laisser une envie à moitié créée si elles sont invalides
    etiquette = verso = None
    if data.get("brouillon"):
        ident = str(data["brouillon"])
        if not app.brouillons.existe(ident):
            raise ErreurAPI("Photo expirée : reprenez la photo de l'étiquette")
        etiquette = app.brouillons.original(ident).read_bytes()
    if data.get("verso"):
        verso = _decoder_image(data["verso"])
    envie = cave.creer_envie(app.db, data)
    noms = {}
    if etiquette:
        noms["photo"] = _ecrire_jpeg(app, f"envie-{envie['id']}", etiquette)
        app.brouillons.supprimer(str(data["brouillon"]))
    if verso:
        noms["photo_verso"] = _ecrire_jpeg(app, f"envie-{envie['id']}-verso", verso)
    if noms:
        with app.db.transaction() as conn:
            conn.execute(f"UPDATE envies SET {', '.join(k + ' = ?' for k in noms)} WHERE id = ?",
                         [*noms.values(), envie["id"]])
        envie = cave.lire_envie(app.db, envie["id"])
    return envie, 201


@route("PUT", r"api/envies/(\d+)/photo")
def _changer_photo_envie(app, req, envie_id):
    """Ajoute ou remplace l'étiquette (ou le verso, avec "face": "verso") d'une envie."""
    envie_id = int(envie_id)
    data = req.json()
    champ = "photo_verso" if data.get("face") == "verso" else "photo"
    ancienne = cave.photos_envie(app.db, envie_id)[champ]
    nom = _ecrire_jpeg(app, f"envie-{envie_id}{'-verso' if champ == 'photo_verso' else ''}", _decoder_image(data.get("image")))
    with app.db.transaction() as conn:
        conn.execute(f"UPDATE envies SET {champ} = ? WHERE id = ?", (nom, envie_id))
    _effacer_photo(app, ancienne)
    return cave.lire_envie(app.db, envie_id)


@route("GET", r"api/envies/(\d+)/photo")
def _photo_envie(app, req, envie_id):
    photos = cave.photos_envie(app.db, int(envie_id))
    return _reponse_photo(app, photos["photo_verso" if req.query.get("face") == "verso" else "photo"])


@route("PUT", r"api/envies/(\d+)")
def _modifier_envie(app, req, envie_id):
    return cave.modifier_envie(app.db, int(envie_id), req.json())


@route("DELETE", r"api/envies/(\d+)")
def _supprimer_envie(app, req, envie_id):
    for nom in cave.supprimer_envie(app.db, int(envie_id)):
        _effacer_photo(app, nom)
    return {"ok": True}


@route("GET", "api/suggestion")
def _suggestion(app, req):
    try:
        limite = int(req.query.get("limite", 5))
    except ValueError:
        raise ErreurAPI("Limite invalide")
    texte = " ".join((req.query.get("texte") or "").split())[:200]
    repli, statut = None, req.query.get("statut") or None
    if texte:
        res, repli = _suggestion_libre(app, texte, req.query.get("couleur") or None, limite, statut)
    else:
        res = cave.suggerer(app.db, req.query.get("plat") or None, req.query.get("couleur") or None, limite, statut)
    lieux = cave.emplacements(app.db, [r["vin"]["id"] for r in res])
    for r in res:
        r["vin"]["emplacements"] = lieux.get(r["vin"]["id"], [])
    # « details=1 » (interface) : la liste et, si l'IA n'a pas pu répondre, pourquoi ; sinon la liste seule (scripts, HA)
    return {"suggestions": res, "repli": repli} if req.query.get("details") == "1" else res


def _suggestion_libre(app, texte, couleur, limite, statut=None):
    """Accords pour un plat tapé librement : l'IA de Home Assistant choisit parmi les vins de la cave ; sans IA (ou si
    elle échoue), recherche par mots-clés. Chaque résultat indique sa « source » : « ia » ou « mots ».
    Renvoie (résultats, repli) : repli = pourquoi l'IA n'a pas servi, None si elle a répondu (ou s'il n'y a aucun vin)."""
    vins = cave.vins_buvables(app.db, couleur, statut)
    # les vins à boire en priorité d'abord : ce sont eux que l'IA voit si la cave est très grande
    vins.sort(key=lambda v: (-cave.BONUS_MATURITE.get(v["statut"], 0), v["garde_fin"] or 9999))
    reglages = app.reglages()
    possible = ia.etat(reglages, image=False)
    repli = None
    if vins and possible["possible"]:
        try:
            choix = ia.accords_libres(reglages, texte, vins, nombre=min(max(limite, 1), ia.ACCORDS_MAX))
        except ia.IAErreur as e:
            log.warning("Accord mets-vins par l'IA impossible, recherche par mots-clés : %s", e)
            detail = str(e)
            repli = ("quota de l'IA dépassé, réessayez plus tard" if "429" in detail or "quota" in detail.lower()
                     else detail[:160])
        else:
            par_id = {v["id"]: v for v in vins}
            return [{"score": len(choix) - i, "accord": None, "rang": i + 1, "source": "ia",
                     "raisons": [r for r in (raison, par_id[vin_id]["statut_label"]) if r], "vin": par_id[vin_id]}
                    for i, (vin_id, raison) in enumerate(choix)], None
    elif vins:
        repli = possible["raison"]
    return cave.suggerer_texte(app.db, texte, limite=limite, vins=vins), repli


@route("GET", "api/reglages")
def _reglages(app, req):
    r = app.reglages()
    r["ha_token_defini"] = bool(r.pop("ha_token"))
    r["addon"] = ha.mode_addon()
    return r


@route("PUT", "api/reglages")
def _modifier_reglages(app, req):
    data = req.json()
    if data.get("devise") and data["devise"] not in ia.DEVISES:
        raise ErreurAPI("Devise inconnue", 400)
    with app.db.transaction() as conn:
        for cle in ha.REGLAGES_DEFAUT:
            if cle in data and (cle != "ha_token" or data[cle]):
                conn.execute("INSERT INTO reglages (cle, valeur) VALUES (?, ?) "
                             "ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
                             (cle, str(data[cle] or "").strip()))
    return _reglages(app, req)


@route("GET", "api/notifications/services")
def _services_notification(app, req):
    return alertes.services_notification(app.reglages())


@route("POST", "api/notifications/test")
def _test_notification(app, req):
    service = req.json().get("service") or app.reglages().get("notif_service")
    if not service:
        raise ErreurAPI("Choisissez d'abord où envoyer les notifications")
    try:
        r = app.reglages()
        alertes.envoyer(r, service, "🍷 Tessvine", {"en": "End-of-window notifications will arrive here.",
                                                   "it": "Le notifiche di fine periodo arriveranno qui."}.get(
                        r.get("langue"), "Les notifications de fin de garde arriveront ici."))
    except Exception as e:  # noqa: BLE001
        raise ErreurAPI(f"Envoi impossible : {e}", 502)
    return {"ok": True}


@route("GET", "api/ha/climat")
def _climat(app, req):
    return ha.climat(app.reglages(), cave.caves_avec_capteurs(app.db))


@route("GET", "api/ha/capteurs")
def _capteurs(app, req):
    return ha.capteurs_disponibles(app.reglages())


@route("PUT", r"api/caves/(\d+)/filtre")
def _regler_filtre(app, req, cave_id):
    cave.regler_filtre(app.db, int(cave_id), req.json())
    return {"filtre": next((f for f in cave.etat_filtres(app.db) if f["cave_id"] == int(cave_id)), None),
            "historique": cave.historique_filtre(app.db, int(cave_id))}


@route("POST", r"api/caves/(\d+)/filtre")
def _filtre_remplace(app, req, cave_id):
    filtre = cave.remplacer_filtre(app.db, int(cave_id), (req.json() or {}).get("date"))
    return {"filtre": filtre, "historique": cave.historique_filtre(app.db, int(cave_id))}


@route("GET", r"api/caves/(\d+)/filtre")
def _filtre(app, req, cave_id):
    return {"filtre": next((f for f in cave.etat_filtres(app.db) if f["cave_id"] == int(cave_id)), None),
            "historique": cave.historique_filtre(app.db, int(cave_id))}


@route("GET", "api/ha/resume")
def _resume_ha(app, req):
    """Tout ce dont l'intégration Home Assistant a besoin, en un seul appel."""
    stats = cave.statistiques(app.db)
    stats["climat"] = ha.climat(app.reglages(), cave.caves_avec_capteurs(app.db))
    stats["version"] = __version__
    return stats


@route("GET", "api/export.csv")
def _export_csv(app, req):
    return Reponse(cave.exporter_csv(app.db).encode(), "text/csv; charset=utf-8",
                   entetes={"Content-Disposition": 'attachment; filename="cave-a-vin.csv"'})


@route("GET", "api/export.json")
def _export_json(app, req):
    return Reponse(json.dumps(cave.exporter_json(app.db), ensure_ascii=False, indent=1).encode(),
                   entetes={"Content-Disposition": 'attachment; filename="cave-a-vin-sauvegarde.json"'})


@route("POST", "api/import.csv")
def _import_csv(app, req):
    return cave.importer_csv(app.db, req.corps.decode("utf-8-sig", errors="replace"))


@route("POST", "api/import.json")
def _import_json(app, req):
    return cave.importer_json(app.db, req.json())


# --------------------------------------------------------------------------- serveur

class Requete:
    def __init__(self, query, corps):
        self.query = {k: v[-1] for k, v in query.items()}
        self.corps = corps

    def json(self):
        if not self.corps:
            return {}
        try:
            data = json.loads(self.corps)
        except ValueError:
            raise ErreurAPI("JSON invalide")
        if not isinstance(data, dict):
            raise ErreurAPI("Un objet JSON est attendu")
        return data


class Handler(BaseHTTPRequestHandler):
    server_version = f"CaveAVin/{__version__}"
    app = None  # renseigné par creer_serveur()

    def log_message(self, fmt, *args):
        log.debug("%s - %s", self.address_string(), fmt % args)

    def do_GET(self):
        self._traiter("GET")

    def do_POST(self):
        self._traiter("POST")

    def do_PUT(self):
        self._traiter("PUT")

    def do_DELETE(self):
        self._traiter("DELETE")

    def _autorise(self, query):
        cle = self.app.api_key
        if not cle or self.client_address[0] == INGRESS_IP:
            return True
        fournie = self.headers.get("X-API-Key") or (query.get("cle") or [""])[-1]
        auth = self.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            fournie = auth[7:]
        return hmac.compare_digest(fournie.encode(), cle.encode())

    def _traiter(self, methode):
        url = urlparse(self.path)
        chemin = url.path.lstrip("/")
        try:
            if not chemin.startswith("api/"):
                if methode != "GET":
                    raise ErreurAPI("Méthode non autorisée", 405)
                return self._fichier_statique(chemin)
            query = parse_qs(url.query)
            # api/health (simple « ok », sans données) reste accessible sans clé : healthcheck de Docker
            if chemin != "api/health" and not self._autorise(query):
                raise ErreurAPI("Clé d'API manquante ou invalide", 401)
            longueur = int(self.headers.get("Content-Length") or 0)
            if longueur > TAILLE_MAX:
                raise ErreurAPI("Requête trop volumineuse", 413)
            req = Requete(query, self.rfile.read(longueur) if longueur else b"")
            for m, motif, fn in ROUTES:
                trouve = motif.match(chemin)
                if trouve and m == methode:
                    resultat = fn(self.app, req, *trouve.groups())
                    break
            else:
                existe = any(motif.match(chemin) for _, motif, _ in ROUTES)
                raise ErreurAPI("Méthode non autorisée" if existe else "Introuvable", 405 if existe else 404)
            status = 200
            if isinstance(resultat, tuple):
                resultat, status = resultat
            if not isinstance(resultat, Reponse):
                resultat = Reponse(json.dumps(resultat, ensure_ascii=False).encode(), status=status)
            self._envoyer(resultat)
        except ErreurAPI as e:
            self._envoyer(Reponse(json.dumps({"erreur": e.message}, ensure_ascii=False).encode(), status=e.status))
        except (photo.PhotoErreur, scan.ScanErreur, ia.IAErreur) as e:
            self._envoyer(Reponse(json.dumps({"erreur": str(e)}, ensure_ascii=False).encode(), status=422))
        except Exception:  # noqa: BLE001 - on renvoie toujours une réponse propre
            log.exception("Erreur sur %s %s", methode, self.path)
            self._envoyer(Reponse(json.dumps({"erreur": "Erreur interne"}).encode(), status=500))

    def _fichier_statique(self, chemin):
        chemin = chemin or "index.html"
        cible = (STATIC / chemin).resolve()
        if STATIC.resolve() not in cible.parents or not cible.is_file():
            cible = STATIC / "index.html"  # application monopage
        type_ = mimetypes.guess_type(cible.name)[0] or "application/octet-stream"
        if type_.startswith("text/") or type_ in ("application/javascript", "image/svg+xml"):
            type_ += "; charset=utf-8"
        contenu = cible.read_bytes()
        if cible.name == "index.html":
            # force le navigateur (et l'appli Home Assistant) à recharger styles et script à chaque version
            contenu = contenu.replace(b"__VERSION__", __version__.encode())
        cache = "no-store" if cible.name == "index.html" else "no-cache"
        self._envoyer(Reponse(contenu, type_, entetes={"Cache-Control": cache}))

    def _envoyer(self, rep):
        try:
            self.send_response(rep.status, HTTPStatus(rep.status).phrase)
            self.send_header("Content-Type", rep.type)
            self.send_header("Content-Length", str(len(rep.corps)))
            for k, v in rep.entetes.items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(rep.corps)
        except (BrokenPipeError, ConnectionResetError):
            pass


class Application:
    def __init__(self, db, dossier_donnees, api_key=""):
        self.db = db
        self.api_key = api_key
        self.photos = Path(dossier_donnees) / "photos"
        self.photos.mkdir(parents=True, exist_ok=True)
        self.atelier = photo.Atelier(dossier_donnees, STATIC / "fonds",
                                     qualite=lambda: self.reglages().get("detourage_qualite") or "standard")
        self.brouillons = photo.Brouillons(Path(dossier_donnees) / "brouillons", self.atelier)
        self.planificateur = garde_ia.Planificateur(self)
        self.surveillance = alertes.Surveillance(self)

    def ecrire_reglage(self, cle, valeur):
        with self.db.transaction() as conn:
            conn.execute("INSERT INTO reglages (cle, valeur) VALUES (?, ?) "
                         "ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur", (cle, str(valeur)))

    def reglages(self):
        r = dict(ha.REGLAGES_DEFAUT)
        r.update({l["cle"]: l["valeur"] for l in self.db.all("SELECT cle, valeur FROM reglages")})
        return r


def creer_serveur(app, hote="0.0.0.0", port=8099):
    handler = type("CaveHandler", (Handler,), {"app": app})
    serveur = ThreadingHTTPServer((hote, port), handler)
    serveur.daemon_threads = True
    return serveur
