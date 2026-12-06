"""Cave de démonstration pour les captures d'écran de présentation (README, boutique des modules).
Usage : python3 cave_demo.py DOSSIER_DU_DEPOT DOSSIER_DES_DONNEES"""
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(sys.argv[1]) / "cave_a_vin"))
from app import cave  # noqa: E402
from app.db import Database  # noqa: E402

dossier = Path(sys.argv[2])
dossier.mkdir(parents=True, exist_ok=True)
(dossier / "cave.db").unlink(missing_ok=True)
db = Database(dossier / "cave.db")
random.seed(7)
A = cave.annee_courante()

# --- caves : une cave électrique, avec un casier bois et un réfrigérateur réglé pour les blancs (#26)
principale = cave.creer_cave(db, {"nom": "Cave du sous-sol", "description": "12 °C · 70 %", "refrigere": 1,
                                  "disposition": {"profondeurs": [{"largeur": 6, "hauteur": 8, "empilement": "aligne"}]}})
cave.modifier_cave(db, principale["id"], {"nom": "Cave du sous-sol", "nom_casier": "Cave électrique"})
P = principale["id"]
bois = cave.creer_cave(db, {"parent_id": P, "position": "droite", "ref_id": P, "nom": "Casier bois", "refrigere": 0,
                            "disposition": {"profondeurs": [{"largeur": 4, "hauteur": 5, "empilement": "aligne"}]}})
rangee5 = cave.creer_cave(db, {"parent_id": P, "position": "bas", "ref_id": bois["id"], "nom": "", "refrigere": 0,
                               "disposition": {"profondeurs": [{"largeur": 4, "hauteur": 4, "empilement": "droite"}]}})
frigo = cave.creer_cave(db, {"parent_id": P, "position": "bas", "ref_id": P, "nom": "Réfrigérateur", "refrigere": 0,
                             "couleurs": ["blanc", "rose", "effervescent", "liquoreux"],
                             "disposition": {"profondeurs": [{"largeur": 4, "hauteur": 2, "empilement": "aligne"},
                                                             {"largeur": 4, "hauteur": 3, "empilement": "aligne"}]}})
grands = cave.creer_cave(db, {"parent_id": P, "position": "bas", "ref_id": frigo["id"], "nom": "Grands formats", "refrigere": 0,
                              "disposition": {"profondeurs": [{"largeur": 2, "hauteur": 2, "empilement": "aligne",
                                                               "sens": "allonge_droite"}]}})

libres = {}


def place(casier, n):
    if casier["id"] not in libres:
        k = db.one("SELECT * FROM caves WHERE id = ?", (casier["id"],))
        cases = cave.cases(cave._Ligne(k))
        random.shuffle(cases)
        libres[casier["id"]] = cases
    return [{"cave_id": casier["id"], "rangee": r, "colonne": c} for r, c in
            (libres[casier["id"]].pop() for _ in range(n))]


VINS = [
    # nom, millésime, couleur, appellation, région, domaine, cépages, prix, valeur, garde (début, apogée, fin), [(casier, n)], format
    ("Château Margaux", 2010, "rouge", "Margaux", "Bordeaux", "Château Margaux", "Cabernet sauvignon, Merlot", 520, 780,
     (A - 1, A + 9, A + 34), [(principale, 5), (None, 2)], "75 cl"),
    ("Château d'Yquem", 2009, "liquoreux", "Sauternes", "Bordeaux", "Château d'Yquem", "Sémillon, Sauvignon blanc", 350, 420,
     (A - 6, A + 14, A + 44), [(principale, 1), (frigo, 1)], "75 cl"),
    ("Crémant d'Alsace Brut", 2022, "effervescent", "Crémant d'Alsace", "Alsace", "Domaine Zinck", "Pinot blanc, Auxerrois", 14, 16,
     (A - 3, A - 1, A), [(frigo, 3)], "75 cl"),
    ("Côte-Rôtie La Landonne", 2015, "rouge", "Côte-Rôtie", "Vallée du Rhône", "E. Guigal", "Syrah", 280, 340,
     (A - 6, A - 2, A), [(bois, 2)], "75 cl"),
    ("Bandol rosé", 2024, "rose", "Bandol", "Provence", "Domaine Tempier", "Mourvèdre, Grenache, Cinsault", 32, 34,
     (A - 1, A, A + 1), [(frigo, 3), (None, 3)], "75 cl"),
    ("Sancerre Les Romains", 2022, "blanc", "Sancerre", "Loire", "Domaine Vacheron", "Sauvignon blanc", 45, 48,
     (A - 2, A + 1, A), [(frigo, 2), (None, 1)], "75 cl"),
    ("Brut Réserve", None, "effervescent", "Champagne", "Champagne", "Charles Heidsieck", "Chardonnay, Pinot noir, Pinot meunier", 55, 58,
     (A - 2, A + 1, A + 4), [(principale, 4), (frigo, 2), (None, 3)], "75 cl"),
    ("Chablis Premier Cru Vaillons", 2021, "blanc", "Chablis Premier Cru", "Bourgogne", "William Fèvre", "Chardonnay", 38, 42,
     (A - 2, A + 1, A + 5), [(principale, 3), (None, 2)], "75 cl"),
    ("Châteauneuf-du-Pape", 2019, "rouge", "Châteauneuf-du-Pape", "Vallée du Rhône", "Château de Beaucastel",
     "Mourvèdre, Grenache, Syrah", 75, 85, (A - 2, A + 4, A + 14), [(principale, 4), (bois, 2)], "75 cl"),
    ("Château Léoville Las Cases", 2016, "rouge", "Saint-Julien", "Bordeaux", "Château Léoville Las Cases",
     "Cabernet sauvignon, Merlot, Cabernet franc", 230, 260, (A + 2, A + 12, A + 29), [(principale, 4)], "75 cl"),
    ("Château Pichon Baron", 2018, "rouge", "Pauillac", "Bordeaux", "Château Pichon Baron", "Cabernet sauvignon, Merlot",
     140, 155, (A + 1, A + 10, A + 24), [(principale, 4), (grands, 2)], "150 cl"),
    ("Gevrey-Chambertin", 2020, "rouge", "Gevrey-Chambertin", "Bourgogne", "Domaine Rossignol-Trapet", "Pinot noir",
     60, 66, (A - 2, A + 3, A + 9), [(bois, 3), (rangee5, 1), (None, 1)], "75 cl"),
    ("Morgon Côte du Py", 2022, "rouge", "Morgon", "Beaujolais", "Jean Foillard", "Gamay", 28, 30,
     (A - 2, A + 1, A + 4), [(principale, 2), (bois, 1), (None, 5)], "75 cl"),
    ("Meursault", 2020, "blanc", "Meursault", "Bourgogne", "Domaine Roulot", "Chardonnay", 110, 150,
     (A - 2, A + 2, A + 6), [(rangee5, 2), (None, 1)], "75 cl"),
    ("Riesling Grand Cru Schlossberg", 2019, "blanc", "Alsace Grand Cru", "Alsace", "Domaine Weinbach", "Riesling", 55, 60,
     (A - 3, A + 3, A + 9), [(rangee5, 1), (None, 1)], "75 cl"),
    ("Blanc de Blancs", None, "effervescent", "Champagne", "Champagne", "Ruinart", "Chardonnay", 85, 90,
     (A - 1, A + 1, A + 3), [(principale, 1)], "75 cl"),
    ("Château Montus", 2017, "rouge", "Madiran", "Sud-Ouest", "Alain Brumont", "Tannat", 45, 50,
     (A - 3, A + 2, A + 9), [(bois, 1), (None, 3)], "75 cl"),
]

ids = {}
for (nom, mil, couleur, app, region, domaine, cep, prix, valeur, (d, apo, f), rangement, fmt) in VINS:
    emplacements, vrac = [], 0
    for casier, n in rangement:
        if casier is None:
            vrac += n
        else:
            emplacements += place(casier, n)
    data = {"nom": nom, "millesime": mil, "couleur": couleur, "appellation": app, "region": region, "domaine": domaine,
            "cepages": cep, "prix_achat": prix, "valeur": valeur, "garde_debut": d, "garde_apogee": apo, "garde_fin": f,
            "format": fmt, "pays": "France", "fournisseur": "Caviste", "quantite": len(emplacements),
            "emplacements": emplacements, "date": f"{A - 1}-{random.randint(1, 12):02d}-{random.randint(1, 28):02d}"}
    v = cave.creer_vin(db, data)
    if vrac:
        cave.ajouter_bouteilles(db, v["id"], {"quantite": vrac, "date": f"{A}-{random.randint(1, 11):02d}-{random.randint(1, 28):02d}"})
    ids[nom] = v["id"]

cave.modifier_vin(db, ids["Château Margaux"], {"favori": True, "note_perso": "Pour les 40 ans de Julie", "note_date": f"{A + 1}-06-14"})
cave.modifier_vin(db, ids["Brut Réserve"], {"favori": True})

# --- quelques dégustations pour l'historique et les statistiques
for nom, note, com, jour in [
    ("Morgon Côte du Py", 4, "Fruité, parfait avec la planche de charcuterie", f"{A}-11-22"),
    ("Brut Réserve", 4.5, "Apéritif d'anniversaire", f"{A}-10-05"),
    ("Bandol rosé", 4, "Barbecue entre amis", f"{A}-08-15"),
    ("Châteauneuf-du-Pape", 5, "Avec l'agneau de Pâques", f"{A}-04-20"),
]:
    cave.ajouter_bouteilles(db, ids[nom], {"quantite": 1, "date": jour})
    cave.sortir_bouteilles(db, ids[nom], {"quantite": 1, "raison": "bue", "note": note, "commentaire": com, "date": jour})

cave.creer_envie(db, {"nom": "Clos Rougeard Saumur-Champigny", "details": "Le Bistrot du Port · bu le 12 octobre"})
cave.creer_envie(db, {"nom": "Vieux Télégraphe 2019", "details": "Chez le caviste, autour de 70 €"})

stock = db.scalar("SELECT COUNT(*) FROM bouteilles")
print(f"{len(VINS)} vins, {stock} bouteilles")
