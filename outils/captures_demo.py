"""Captures de présentation (FR et EN) sur la cave de démonstration servie sur localhost:8099.
Usage : python3 outils/cave_demo.py . /tmp/demo, lancer l'appli sur ce dossier, puis python3 outils/captures_demo.py docs"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

SORTIE = Path(sys.argv[1])
B = "http://localhost:8099/"
NOMS = {  # français, anglais
    "dashboard": ("tableau-de-bord.png", "en/dashboard.png"),
    "mobile": ("mobile.png", "en/mobile.png"),
    "plan": ("plan-de-cave.png", "en/cellar-map.png"),
    "fiche": ("fiche-vin.png", "en/wine-page.png"),
    "eclatee": ("vue-eclatee.png", "en/exploded-view.png"),
    "reglage": ("reglage-rangee.png", "en/shelf-settings.png"),
    "plan_sombre": ("plan-mobile-sombre.png", "en/map-mobile-dark.png"),
    "bouteille": ("bouteille-mobile-sombre.png", "en/bottle-mobile-dark.png"),
    "ce_soir": ("ce-soir-mobile.png", "en/food-wine-mobile.png"),
    "ajout": ("ajout-assiste.png", None),
}


def page(nav, langue, mobile, sombre):
    # ordinateur : 1280 × 860 en ×1,5 (1920 × 1290, comme les anciennes captures), menu latéral complet
    taille = {"width": 390, "height": 800} if mobile else {"width": 1280, "height": 860}
    ctx = nav.new_context(viewport=taille, device_scale_factor=2 if mobile else 1.5, color_scheme="dark" if sombre else "light",
                          locale="fr-FR" if langue == "fr" else "en-GB", is_mobile=mobile, has_touch=mobile)
    ctx.add_init_script(f"localStorage.setItem('tessvine-langue', '{langue}');")
    p = ctx.new_page()
    return ctx, p


def aller(p, chemin, attente=1500):
    p.goto(B + "#/" + chemin)
    p.wait_for_timeout(attente)


def casier(p, nom):
    """Bouton de sélection d'un casier par son nom (« Réfrigérateur »…)."""
    return p.locator(".choisir-casier", has_text=nom).first


def capturer(langue):
    i = 0 if langue == "fr" else 1
    nom = lambda k: SORTIE / NOMS[k][i]
    frigo = "Réfrigérateur" if langue == "fr" else "Fridge"
    with sync_playwright() as pw:
        nav = pw.chromium.launch()
        # ordinateur, clair
        ctx, p = page(nav, langue, False, False)
        aller(p, "")
        p.screenshot(path=nom("dashboard"))
        aller(p, "vins/1")
        p.screenshot(path=nom("fiche"))
        aller(p, "caves/1", 2500)
        p.mouse.wheel(0, 330)
        p.wait_for_timeout(500)
        p.screenshot(path=nom("plan"))
        if NOMS["ajout"][i]:
            ctx.close()
            ctx = nav.new_context(viewport={"width": 783, "height": 250}, device_scale_factor=2, locale="fr-FR")
            ctx.add_init_script("localStorage.setItem('tessvine-langue', 'fr');")
            p = ctx.new_page()
            aller(p, "ajouter")
            p.screenshot(path=nom("ajout"))
        ctx.close()
        # téléphone, clair
        ctx, p = page(nav, langue, True, False)
        aller(p, "vins")
        p.screenshot(path=nom("mobile"))
        aller(p, "ce-soir")
        p.screenshot(path=nom("ce_soir"))
        aller(p, "caves/1", 2500)
        p.locator('[data-modifier-etagere][aria-label*="Réfrigérateur"]').click()  # deux rangs, vins prévus
        p.wait_for_timeout(800)
        p.locator("#dialogue .champ-couleurs").scroll_into_view_if_needed()
        p.wait_for_timeout(400)
        p.screenshot(path=nom("reglage"))
        ctx.close()
        # téléphone, sombre
        ctx, p = page(nav, langue, True, True)
        aller(p, "caves/1", 2500)
        p.mouse.wheel(0, 420)
        p.wait_for_timeout(600)
        p.screenshot(path=nom("plan_sombre"))
        p.locator(".case-cave.pleine").nth(3).click()
        p.wait_for_timeout(900)
        p.screenshot(path=nom("bouteille"))
        p.keyboard.press("Escape")
        p.wait_for_timeout(400)
        b = casier(p, frigo)
        if b.count():
            b.click()
            p.wait_for_timeout(1200)
        p.screenshot(path=nom("eclatee"))
        ctx.close()
        nav.close()


for langue in sys.argv[2:] or ["fr", "en"]:
    capturer(langue)
print("ok")
