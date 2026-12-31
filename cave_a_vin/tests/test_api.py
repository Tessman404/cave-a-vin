"""Tests de bout en bout de l'API : python -m unittest discover -s tests"""

import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import cave  # noqa: E402
from app.db import Database  # noqa: E402
from app.server import Application, creer_serveur  # noqa: E402

PIXEL_PNG = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"
             "YPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")


class BaseTest(unittest.TestCase):
    api_key = ""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Database(Path(self.tmp.name) / "cave.db")
        self.serveur = creer_serveur(Application(self.db, self.tmp.name, self.api_key), "127.0.0.1", 0)
        self.base = f"http://127.0.0.1:{self.serveur.server_address[1]}/"
        threading.Thread(target=self.serveur.serve_forever, daemon=True).start()

    def tearDown(self):
        self.serveur.shutdown()
        self.serveur.server_close()
        self.db.close()
        self.tmp.cleanup()

    def appel(self, methode, chemin, corps=None, brut=None, entetes=None, attendu=None):
        data = brut if brut is not None else (json.dumps(corps).encode() if corps is not None else None)
        req = urllib.request.Request(self.base + chemin, data=data, method=methode, headers=entetes or {})
        try:
            with urllib.request.urlopen(req) as rep:
                status, contenu, type_ = rep.status, rep.read(), rep.headers.get("Content-Type", "")
        except urllib.error.HTTPError as e:
            status, contenu, type_ = e.code, e.read(), e.headers.get("Content-Type", "")
        if attendu is not None:
            self.assertEqual(status, attendu, contenu[:300])
        return json.loads(contenu) if type_.startswith("application/json") else contenu


class TestCave(BaseTest):
    def creer_vin(self, **champs):
        data = {"nom": "Château Test", "couleur": "rouge", "millesime": 2018, "region": "Bordeaux",
                "garde_debut": 2022, "garde_apogee": 2026, "garde_fin": 2035, "prix_achat": 20, "quantite": 6}
        data.update(champs)
        return self.appel("POST", "api/vins", data, attendu=201)

    def test_sante_et_interface(self):
        self.assertEqual(self.appel("GET", "api/health", attendu=200)["status"], "ok")
        page = self.appel("GET", "", attendu=200)
        self.assertIn(b"<title>Tessvine", page)
        self.assertIn(b"<title>Tessvine", self.appel("GET", "vins/12", attendu=200))  # repli SPA
        self.appel("GET", "../../etc/passwd", attendu=200)  # ne sort jamais du dossier static
        self.appel("GET", "api/inconnu", attendu=404)

    def test_cycle_de_vie_d_un_vin(self):
        vin = self.creer_vin()
        self.assertEqual(vin["stock"], 6)
        self.assertEqual(vin["mouvements"][0]["type"], "entree")
        vin = self.appel("POST", f"api/vins/{vin['id']}/sortie",
                         {"quantite": 2, "raison": "bue", "note": 4.5, "commentaire": "Superbe"}, attendu=200)
        self.assertEqual(vin["stock"], 4)
        self.assertEqual(vin["note_moyenne"], 4.5)
        self.appel("POST", f"api/vins/{vin['id']}/sortie", {"quantite": 10}, attendu=409)
        vin = self.appel("PUT", f"api/vins/{vin['id']}", {"domaine": "Domaine X", "favori": True}, attendu=200)
        self.assertEqual(vin["domaine"], "Domaine X")
        self.assertTrue(vin["favori"])
        self.assertEqual(vin["nom"], "Château Test")
        self.appel("POST", "api/vins", {"nom": ""}, attendu=400)
        self.appel("POST", "api/vins", {"nom": "X", "couleur": "violet"}, attendu=400)
        self.appel("DELETE", f"api/vins/{vin['id']}", attendu=200)
        self.appel("GET", f"api/vins/{vin['id']}", attendu=404)
        # l'historique reste, même après suppression du vin
        self.assertEqual(len(self.appel("GET", "api/mouvements")), 2)

    def test_plan_de_cave(self):
        c = self.appel("POST", "api/caves", {"nom": "Cave", "rangees": 2, "colonnes": 2}, attendu=201)
        vin = self.creer_vin(quantite=3, cave_id=c["id"])
        cases = sorted((b["rangee"], b["colonne"]) for b in vin["bouteilles"])
        self.assertEqual(cases, [(1, 1), (1, 2), (2, 1)])
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 2, "cave_id": c["id"]}, attendu=409)
        self.appel("POST", f"api/vins/{vin['id']}/entree",
                   {"quantite": 1, "cave_id": c["id"], "rangee": 1, "colonne": 1}, attendu=409)
        # un vin créé depuis une case du plan y est rangé ; les bouteilles suivantes vont dans les cases libres
        neuf = self.creer_vin(nom="Depuis le plan", quantite=1, cave_id=c["id"], rangee=2, colonne=2)
        self.assertEqual([(b["rangee"], b["colonne"]) for b in neuf["bouteilles"]], [(2, 2)])
        self.appel("DELETE", f"api/vins/{neuf['id']}", attendu=200)
        grand = self.appel("POST", "api/caves", {"nom": "Grande", "rangees": 3, "colonnes": 3}, attendu=201)
        trois = self.creer_vin(nom="Trois", quantite=3, cave_id=grand["id"], rangee=3, colonne=3)
        self.assertEqual(sorted((b["rangee"], b["colonne"]) for b in trois["bouteilles"]), [(1, 1), (1, 2), (3, 3)])
        self.appel("DELETE", f"api/caves/{grand['id']}", attendu=200)
        b = vin["bouteilles"][0]
        self.appel("PUT", f"api/bouteilles/{b['id']}", {"cave_id": c["id"], "rangee": 2, "colonne": 2}, attendu=200)
        self.appel("PUT", f"api/caves/{c['id']}", {"nom": "Cave", "rangees": 1, "colonnes": 2}, attendu=409)
        detail = self.appel("GET", f"api/caves/{c['id']}", attendu=200)
        self.assertEqual(len(detail["bouteilles"]), 3)
        self.assertEqual(self.appel("GET", f"api/vins?cave_id={c['id']}")[0]["id"], vin["id"])
        self.appel("DELETE", f"api/caves/{c['id']}", attendu=200)
        vin = self.appel("GET", f"api/vins/{vin['id']}")
        self.assertTrue(all(b["cave_id"] is None for b in vin["bouteilles"]))

    def test_etageres(self):
        cave = self.appel("POST", "api/caves", {"nom": "Armoire", "rangees": 3, "colonnes": 4}, attendu=201)
        etagere = self.appel("POST", "api/caves", {"parent_id": cave["id"], "position": "bas", "rangees": 2, "colonnes": 3},
                             attendu=201)
        self.assertEqual(etagere["nom"], "")  # nom facultatif
        self.appel("POST", "api/caves", {"parent_id": cave["id"], "position": "nulle", "rangees": 2, "colonnes": 2}, attendu=400)
        self.appel("POST", "api/caves", {"parent_id": etagere["id"], "rangees": 2, "colonnes": 2}, attendu=400)
        vin = self.creer_vin(quantite=2)
        bouteilles = self.appel("GET", f"api/vins/{vin['id']}")["bouteilles"]
        self.appel("PUT", f"api/bouteilles/{bouteilles[0]['id']}", {"cave_id": etagere["id"], "rangee": 2, "colonne": 3}, attendu=200)
        complete = self.appel("GET", f"api/caves/{cave['id']}")
        self.assertEqual([e["id"] for e in complete["etageres"]], [etagere["id"]])
        caves = {c["id"]: c for c in self.appel("GET", "api/caves")}
        self.assertEqual((caves[cave["id"]]["bouteilles"], caves[cave["id"]]["capacite"]), (1, 18))
        self.assertEqual(caves[etagere["id"]]["nom_complet"], "Armoire · étagère du bas")
        self.assertEqual(len(self.appel("GET", f"api/vins?cave_id={cave['id']}")), 1)  # le filtre inclut les étagères
        b = self.appel("GET", f"api/vins/{vin['id']}")["bouteilles"]
        self.assertIn(("Armoire · étagère du bas", cave["id"]), [(x["cave_nom"], x["cave_racine"]) for x in b])
        self.assertEqual([c["id"] for c in self.appel("GET", "api/stats")["par_cave"] if c["id"]], [cave["id"]])
        # supprimer l'étagère : sa bouteille reste dans la cave, sans emplacement précis
        self.appel("DELETE", f"api/caves/{etagere['id']}", attendu=200)
        b = [x for x in self.appel("GET", f"api/vins/{vin['id']}")["bouteilles"] if x["cave_id"]]
        self.assertEqual([(x["cave_id"], x["rangee"]) for x in b], [(cave["id"], None)])

    def test_sens_des_bouteilles(self):
        disposition = {"profondeurs": [{"largeur": 3, "hauteur": 2, "empilement": "aligne", "sens": "alterne_arriere"},
                                       {"largeur": 2, "hauteur": 1, "empilement": "aligne", "sens": "allonge_gauche"}]}
        cave = self.appel("POST", "api/caves", {"nom": "Cave mixte", "disposition": disposition}, attendu=201)
        self.assertEqual(cave["profondeurs"], disposition["profondeurs"])
        self.assertEqual(cave["capacite"], 8)
        # un seul rang « avant » aligné reste une grille simple (sans disposition enregistrée)
        simple = self.appel("POST", "api/caves", {"nom": "Simple", "disposition": {"profondeurs": [
            {"largeur": 4, "hauteur": 2, "sens": "avant"}]}}, attendu=201)
        self.assertEqual(simple["profondeurs"], [{"largeur": 4, "hauteur": 2, "empilement": "aligne"}])
        # tête-bêche : l'alternance s'inverse d'un étage à l'autre
        for sens in ("tete_beche_arriere", "tete_beche_avant"):
            tete_beche = {"profondeurs": [{"largeur": 9, "hauteur": 3, "empilement": "aligne", "sens": sens}]}
            cave = self.appel("POST", "api/caves", {"nom": sens, "disposition": tete_beche}, attendu=201)
            self.assertEqual((cave["profondeurs"], cave["capacite"]), (tete_beche["profondeurs"], 27))
        self.appel("POST", "api/caves", {"nom": "Faux", "disposition": {"profondeurs": [
            {"largeur": 2, "hauteur": 1, "sens": "debout"}]}}, attendu=400)

    def test_filtre_a_charbon_api(self):
        c = self.appel("POST", "api/caves", {"nom": "Frigo", "rangees": 2, "colonnes": 2, "refrigere": 1}, attendu=201)
        r = self.appel("PUT", f"api/caves/{c['id']}/filtre", {"filtre_mois": 12, "filtre_date": "2025-01-05"}, attendu=200)
        self.assertEqual(r["filtre"]["echeance"], "2026-01-05")
        self.assertTrue(r["filtre"]["a_changer"])
        r = self.appel("POST", f"api/caves/{c['id']}/filtre", {}, attendu=200)
        self.assertEqual(len(r["historique"]), 1)
        self.assertFalse(r["filtre"]["a_changer"])
        stats = self.appel("GET", "api/stats", attendu=200)
        self.assertEqual([f["cave_id"] for f in stats["filtres"]], [c["id"]])
        self.appel("PUT", f"api/caves/{c['id']}/filtre", {"filtre_mois": 99}, attendu=400)
        self.appel("PUT", f"api/caves/{c['id']}/filtre", {"filtre_date": "2999-01-01"}, attendu=400)
        self.appel("PUT", f"api/caves/{c['id']}/filtre", {"filtre_mois": 0}, attendu=200)
        self.assertEqual(self.appel("GET", "api/stats")["filtres"], [])

    def test_emplacements_lisibles(self):
        """Chaque bouteille a un lieu en toutes lettres (assistants vocaux, scripts) et peut être sortie par son id."""
        cave = self.appel("POST", "api/caves", {"nom": "Cave électrique", "rangees": 1, "colonnes": 4}, attendu=201)
        etagere = self.appel("POST", "api/caves", {"nom": "Rangée 2", "rangees": 1, "colonnes": 4, "parent_id": cave["id"],
                                                   "position": "bas"}, attendu=201)
        armoire = self.appel("POST", "api/caves", {"nom": "Armoire", "rangees": 3, "colonnes": 3}, attendu=201)
        vin = self.creer_vin(quantite=0)
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 3, "emplacements": [
            {"cave_id": etagere["id"], "rangee": 1, "colonne": 2}, {"cave_id": armoire["id"], "rangee": 2, "colonne": 3}]},
            attendu=200)
        lieux = sorted(b["lieu"] for b in self.appel("GET", f"api/vins/{vin['id']}")["bouteilles"])
        # la 3e bouteille va dans la première place libre de la même cave
        self.assertEqual(lieux, ["Armoire · B3", "Cave électrique · Rangée 2 · place 1", "Cave électrique · Rangée 2 · place 2"])
        liste = self.appel("GET", "api/vins?emplacements=1")
        self.assertEqual(len(liste[0]["emplacements"]), 3)
        self.assertNotIn("emplacements", self.appel("GET", "api/vins")[0])
        # sortir précisément la bouteille de la rangée 2
        cible = next(e for e in liste[0]["emplacements"] if e["lieu"].endswith("place 2"))
        self.appel("POST", f"api/vins/{vin['id']}/sortie", {"bouteille_id": cible["bouteille_id"], "raison": "bue"}, attendu=200)
        restants = sorted(b["lieu"] for b in self.appel("GET", f"api/vins/{vin['id']}")["bouteilles"])
        self.assertEqual(restants, ["Armoire · B3", "Cave électrique · Rangée 2 · place 1"])
        vin2 = self.creer_vin(nom="Hors cave", quantite=1)
        self.assertEqual([b["lieu"] for b in self.appel("GET", f"api/vins/{vin2['id']}")["bouteilles"]], ["non rangée"])

    def test_autre_millesime(self):
        """Même vin, autre année : la fiche est reprise, la garde se décale, aucune bouteille n'est ajoutée."""
        vin = self.appel("POST", "api/vins", {"nom": "Muscadet Clos X", "domaine": "Dom. Y", "couleur": "blanc",
                                               "millesime": 2025, "garde_debut": 2026, "garde_apogee": 2028,
                                               "garde_fin": 2030, "prix_achat": 9, "quantite": 2}, attendu=201)
        copie = self.appel("POST", f"api/vins/{vin['id']}/autre-millesime", {"millesime": "2026", "prix_achat": "10"}, attendu=201)
        self.assertNotEqual(copie["id"], vin["id"])
        self.assertEqual((copie["nom"], copie["domaine"], copie["couleur"], copie["millesime"]), ("Muscadet Clos X", "Dom. Y", "blanc", 2026))
        self.assertEqual((copie["garde_debut"], copie["garde_apogee"], copie["garde_fin"]), (2027, 2029, 2031))
        self.assertEqual((copie["prix_achat"], copie["stock"]), (10.0, 0))
        self.appel("POST", f"api/vins/{vin['id']}/autre-millesime", {"millesime": "2025"}, attendu=400)

    def test_capteurs_par_cave(self):
        """Une deuxième cave (frigo) peut avoir ses propres capteurs et sa température idéale."""
        c = self.appel("POST", "api/caves", {"nom": "Frigo", "rangees": 2, "colonnes": 3, "capteur_temperature": "sensor.frigo_temp",
                                              "temp_min": "4", "temp_max": "8"}, attendu=201)
        self.assertEqual((c["capteur_temperature"], c["temp_min"], c["temp_max"]), ("sensor.frigo_temp", 4.0, 8.0))
        c = self.appel("PUT", f"api/caves/{c['id']}", {"nom": "Frigo", "capteur_temperature": "", "capteur_humidite": "sensor.frigo_hum", "temp_min": ""}, attendu=200)
        self.assertEqual((c["capteur_temperature"], c["capteur_humidite"], c["temp_min"]), ("", "sensor.frigo_hum", None))
        self.appel("PUT", f"api/caves/{c['id']}", {"nom": "Frigo", "capteur_temperature": "rm -rf"}, attendu=400)

    def test_noter_une_sortie_apres_coup(self):
        """#29 : une sortie peut être notée (ou sa note corrigée) plus tard, depuis l'historique."""
        vin = self.creer_vin(quantite=2)
        r = self.appel("POST", f"api/vins/{vin['id']}/sortie", {"quantite": 1, "raison": "bue"}, attendu=200)
        mid = r["mouvement_id"]
        self.appel("PUT", f"api/mouvements/{mid}", {"note": "4", "commentaire": "Très bon"}, attendu=200)
        m = next(x for x in self.appel("GET", f"api/vins/{vin['id']}")["mouvements"] if x["id"] == mid)
        self.assertEqual((m["note"], m["commentaire"]), (4.0, "Très bon"))
        self.assertEqual(self.appel("GET", f"api/vins/{vin['id']}")["note_moyenne"], 4.0)
        self.appel("PUT", f"api/mouvements/{mid}", {"note": "9"}, attendu=400)
        entree = next(x for x in self.appel("GET", f"api/vins/{vin['id']}")["mouvements"] if x["type"] == "entree")
        self.appel("PUT", f"api/mouvements/{entree['id']}", {"note": "3"}, attendu=404)

    def test_retirer_un_etage_vide(self):
        """#15 : passer de 5 à 4 étages alors que l'étage du bas est occupé retire un étage vide (le plus bas des vides)."""
        cave = self.appel("POST", "api/caves", {"nom": "Casier", "rangees": 5, "colonnes": 3}, attendu=201)
        vin = self.creer_vin(quantite=0)
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 2, "emplacements": [
            {"cave_id": cave["id"], "rangee": 5, "colonne": 1}, {"cave_id": cave["id"], "rangee": 2, "colonne": 3}]}, attendu=200)
        cave = self.appel("PUT", f"api/caves/{cave['id']}", {"nom": "Casier", "rangees": 4, "colonnes": 3}, attendu=200)
        places = sorted((b["rangee"], b["colonne"]) for b in self.appel("GET", f"api/vins/{vin['id']}")["bouteilles"])
        self.assertEqual(places, [(2, 3), (4, 1)])  # l'étage 4 (vide) est parti, l'étage 5 prend sa place
        # une colonne vide au milieu : 3 → 2 colonnes retire la colonne 2
        self.appel("PUT", f"api/caves/{cave['id']}", {"nom": "Casier", "rangees": 4, "colonnes": 2}, attendu=200)
        places = sorted((b["rangee"], b["colonne"]) for b in self.appel("GET", f"api/vins/{vin['id']}")["bouteilles"])
        self.assertEqual(places, [(2, 2), (4, 1)])
        # plus aucune ligne vide à retirer : refus, rien ne bouge
        self.appel("PUT", f"api/caves/{cave['id']}", {"nom": "Casier", "rangees": 4, "colonnes": 1}, attendu=409)
        self.appel("PUT", f"api/caves/{cave['id']}", {"nom": "Casier", "rangees": 2, "colonnes": 2}, attendu=200)
        self.appel("PUT", f"api/caves/{cave['id']}", {"nom": "Casier", "rangees": 1, "colonnes": 2}, attendu=409)
        places = sorted((b["rangee"], b["colonne"]) for b in self.appel("GET", f"api/vins/{vin['id']}")["bouteilles"])
        self.assertEqual(places, [(1, 2), (2, 1)])  # les étages 1 et 3 (vides) sont partis

    def test_emplacements_retires(self):
        """Casier en diagonale : les coins n'existent pas."""
        disposition = {"profondeurs": [{"largeur": 3, "hauteur": 3, "sans": [[1, 1], [1, 3], [3, 1], [3, 3], [1, 1], [9, 9]]}]}
        cave = self.appel("POST", "api/caves", {"nom": "Diagonale", "disposition": disposition}, attendu=201)
        self.assertEqual(cave["profondeurs"][0]["sans"], [[1, 1], [1, 3], [3, 1], [3, 3]])  # doublon et hors casier ignorés
        self.assertEqual(cave["capacite"], 5)
        vin = self.creer_vin(quantite=0)
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 1, "emplacements": [
            {"cave_id": cave["id"], "rangee": 1, "colonne": 1}]}, attendu=400)  # un coin retiré
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 1, "emplacements": [
            {"cave_id": cave["id"], "rangee": 2, "colonne": 2}]}, attendu=200)
        # on ne peut pas retirer un emplacement occupé
        r = self.appel("PUT", f"api/caves/{cave['id']}", {"nom": "Diagonale", "disposition": {"profondeurs": [
            {"largeur": 3, "hauteur": 3, "sans": [[2, 2]]}]}})
        self.assertIn("erreur", r)
        self.appel("POST", "api/caves", {"nom": "Vide", "disposition": {"profondeurs": [
            {"largeur": 1, "hauteur": 1, "sans": [[1, 1]]}]}}, attendu=400)

    def test_renommer_une_cave_garde_sa_disposition(self):
        disposition = {"profondeurs": [{"largeur": 3, "hauteur": 2, "empilement": "gauche"},
                                       {"largeur": 3, "hauteur": 2, "empilement": "aligne"}]}
        cave = self.appel("POST", "api/caves", {"nom": "Armoire", "disposition": disposition}, attendu=201)
        vin = self.creer_vin(quantite=0)
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 1, "emplacements": [
            {"cave_id": cave["id"], "rangee": 102, "colonne": 3}]}, attendu=200)
        self.appel("PUT", f"api/caves/{cave['id']}", {"nom": "Armoire du garage", "description": "12 °C"}, attendu=200)
        relue = self.appel("GET", f"api/caves/{cave['id']}")
        self.assertEqual(relue["nom"], "Armoire du garage")
        self.assertEqual(relue["profondeurs"], disposition["profondeurs"])
        self.assertEqual(relue["capacite"], 12)

    def test_disposition_profondeurs_et_empilement(self):
        """Un casier avec un rang de devant (4 × 3, en quinconce) et un rang derrière (4 × 1)."""
        disposition = {"profondeurs": [{"largeur": 4, "hauteur": 3, "empilement": "droite"},
                                       {"largeur": 4, "hauteur": 1, "empilement": "aligne"}]}
        cave = self.appel("POST", "api/caves", {"nom": "Frigo à vin", "disposition": disposition}, attendu=201)
        self.assertEqual(cave["capacite"], 16)
        self.assertEqual(cave["profondeurs"], disposition["profondeurs"])
        self.assertEqual([c["capacite"] for c in self.appel("GET", "api/caves") if c["id"] == cave["id"]], [16])
        vin = self.creer_vin(quantite=0)
        # une bouteille au fond (profondeur 2 : rangée 101), une devant en haut à droite
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 2, "emplacements": [
            {"cave_id": cave["id"], "rangee": 101, "colonne": 4}, {"cave_id": cave["id"], "rangee": 1, "colonne": 4}]}, attendu=200)
        # hors plan : 2e étage du fond (le fond n'a qu'un étage), 5e colonne
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 1, "cave_id": cave["id"], "rangee": 102, "colonne": 1}, attendu=400)
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 1, "cave_id": cave["id"], "rangee": 1, "colonne": 5}, attendu=400)
        # les places libres se remplissent devant d'abord
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 1, "cave_id": cave["id"]}, attendu=200)
        places = sorted((b["rangee"], b["colonne"]) for b in self.appel("GET", f"api/caves/{cave['id']}")["bouteilles"])
        self.assertEqual(places, [(1, 1), (1, 4), (101, 4)])
        # supprimer le rang du fond alors qu'une bouteille y est : refusé, rien ne bouge
        self.appel("PUT", f"api/caves/{cave['id']}", {"nom": "Frigo à vin", "disposition": {"profondeurs": disposition["profondeurs"][:1]}},
                   attendu=409)
        # une disposition simple (1 profondeur alignée) redevient une grille ordinaire
        autre = self.appel("POST", "api/caves", {"nom": "Grille", "disposition": [{"largeur": 3, "hauteur": 2}]}, attendu=201)
        self.assertEqual((autre["rangees"], autre["colonnes"], autre["disposition"], autre["capacite"]), (2, 3, None, 6))
        # valeurs refusées
        self.appel("POST", "api/caves", {"nom": "X", "disposition": [{"largeur": 0, "hauteur": 2}]}, attendu=400)
        self.appel("POST", "api/caves", {"nom": "X", "disposition": [{"largeur": 2, "hauteur": 2, "empilement": "biais"}]}, attendu=400)
        self.appel("POST", "api/caves", {"nom": "X", "disposition": [{"largeur": 1, "hauteur": 1}] * 5}, attendu=400)

    def test_ranger_sur_les_emplacements_choisis(self):
        cave = self.appel("POST", "api/caves", {"nom": "Casier", "rangees": 2, "colonnes": 3}, attendu=201)
        etagere = self.appel("POST", "api/caves", {"parent_id": cave["id"], "position": "droite", "rangees": 2, "colonnes": 2},
                             attendu=201)
        choix = [{"cave_id": cave["id"], "rangee": 2, "colonne": 3}, {"cave_id": etagere["id"], "rangee": 1, "colonne": 2}]
        vin = self.creer_vin(quantite=3, cave_id=cave["id"], emplacements=choix)
        places = sorted((b["cave_id"], b["rangee"], b["colonne"]) for b in self.appel("GET", f"api/vins/{vin['id']}")["bouteilles"])
        # les deux choisies, et la troisième dans la première place libre du casier du premier choix
        self.assertEqual(places, sorted([(cave["id"], 2, 3), (etagere["id"], 1, 2), (cave["id"], 1, 1)]))
        # emplacement déjà occupé, trop d'emplacements, doublon
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 1, "emplacements": choix[:1]}, attendu=409)
        libres = [{"cave_id": etagere["id"], "rangee": 2, "colonne": c} for c in (1, 2)]
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 1, "emplacements": libres}, attendu=400)
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 2, "emplacements": [libres[0], libres[0]]}, attendu=400)
        self.appel("POST", f"api/vins/{vin['id']}/entree", {"quantite": 2, "emplacements": libres}, attendu=200)
        self.assertEqual(self.appel("GET", f"api/vins/{vin['id']}")["stock"], 5)

    def test_place_libre_seulement_dans_une_cave_electrique(self):
        cave = self.appel("POST", "api/caves", {"nom": "Armoire", "rangees": 1, "colonnes": 2, "refrigere": "0"}, attendu=201)
        etagere = self.appel("POST", "api/caves", {"parent_id": cave["id"], "position": "droite", "rangees": 1, "colonnes": 2,
                                                   "refrigere": "1"}, attendu=201)
        self.creer_vin(nom="Petit vin", quantite=1, valeur=8)
        self.creer_vin(nom="Grand cru", quantite=1, valeur=120)
        place = self.appel("GET", "api/stats")["place_libre"]
        self.assertEqual((place["casier_id"], place["libres"], place["suggestion"]["nom"]), (etagere["id"], 2, "Grand cru"))
        self.appel("PUT", f"api/caves/{etagere['id']}", {"nom": "", "rangees": 1, "colonnes": 2, "refrigere": "0"}, attendu=200)
        self.assertIsNone(self.appel("GET", "api/stats")["place_libre"])  # plus aucune cave électrique

    def test_place_libre_propose_de_deplacer_depuis_une_etagere(self):
        cave = self.appel("POST", "api/caves", {"nom": "Cave", "rangees": 1, "colonnes": 2, "refrigere": "1"}, attendu=201)
        etagere = self.appel("POST", "api/caves", {"parent_id": cave["id"], "position": "bas", "rangees": 1, "colonnes": 3}, attendu=201)
        frigo = self.appel("POST", "api/caves", {"parent_id": cave["id"], "position": "bas", "ref_id": etagere["id"],
                                                 "nom": "Frigo", "rangees": 1, "colonnes": 2}, attendu=201)
        place = lambda k, r, c: [{"cave_id": k, "rangee": r, "colonne": c}]
        self.creer_vin(nom="Dans la cave", quantite=1, valeur=300, emplacements=place(cave["id"], 1, 1))
        self.creer_vin(nom="Au frigo", quantite=1, valeur=200, emplacements=place(frigo["id"], 1, 1))
        self.creer_vin(nom="Sur l'étagère", quantite=1, valeur=50, emplacements=place(etagere["id"], 1, 2))
        p = self.appel("GET", "api/stats")["place_libre"]
        self.assertEqual((p["libres"], p["suggestion"]["nom"], p["suggestion"]["a_deplacer"]), (1, "Sur l'étagère", True))
        self.assertIn("étagère", p["suggestion"]["depuis"])

    def test_candidats_cave_par_priorite_de_garde(self):
        annee = self.appel("GET", "api/referentiel")["annee"]
        self.creer_vin(nom="Blanc frais", couleur="blanc", quantite=1, valeur=40, garde_debut=annee - 1, garde_fin=annee + 1)
        self.creer_vin(nom="Grand de garde", couleur="rouge", quantite=1, valeur=30, garde_debut=annee - 2, garde_fin=annee + 15)
        self.creer_vin(nom="Trop tard", couleur="rouge", quantite=1, valeur=90, garde_debut=annee - 9, garde_fin=annee - 1)
        noms = [c["nom"] for c in self.appel("GET", "api/candidats-cave")]
        self.assertEqual(noms[:2], ["Grand de garde", "Blanc frais"])  # la garde restante prime sur la valeur
        self.assertNotIn("Trop tard", noms)  # garde dépassée : à boire, pas à ranger

    def test_couleurs_prevues_par_casier(self):
        # #26 : un frigo réglé pour les blancs ne se voit plus proposer de rouges
        frigo = self.appel("POST", "api/caves", {"nom": "Frigo à blancs", "rangees": 1, "colonnes": 2, "refrigere": "1",
                                                 "couleurs": ["blanc", "rose", "inconnue"]}, attendu=201)
        self.assertEqual(frigo["couleurs"], "blanc,rose")
        self.creer_vin(nom="Grand rouge", couleur="rouge", quantite=1, valeur=200)
        self.creer_vin(nom="Petit blanc", couleur="blanc", quantite=1, valeur=10)
        p = self.appel("GET", "api/stats")["place_libre"]
        self.assertEqual(p["suggestion"]["nom"], "Petit blanc")
        self.assertEqual([c["nom"] for c in self.appel("GET", f"api/candidats-cave?casier={frigo['id']}")], ["Petit blanc"])
        self.assertEqual(len(self.appel("GET", "api/candidats-cave")), 2)  # sans casier : tous les vins
        # une étagère rouge dans la même cave reçoit le rouge
        etagere = self.appel("POST", "api/caves", {"parent_id": frigo["id"], "position": "bas", "rangees": 1, "colonnes": 1,
                                                   "refrigere": "1", "couleurs": "rouge"}, attendu=201)
        self.assertEqual(self.appel("GET", f"api/candidats-cave?casier={etagere['id']}")[0]["nom"], "Grand rouge")
        # plus de blanc à ranger : le frigo à blancs n'a rien à proposer, l'étagère à rouges oui
        blanc = [v for v in self.appel("GET", "api/vins") if v["nom"] == "Petit blanc"][0]
        self.appel("POST", f"api/vins/{blanc['id']}/sortie", {"quantite": 1, "raison": "bue"}, attendu=200)
        p = self.appel("GET", "api/stats")["place_libre"]
        self.assertEqual((p["casier_id"], p["suggestion"]["nom"]), (etagere["id"], "Grand rouge"))
        # tout coché (ou rien) = tous les vins
        self.appel("PUT", f"api/caves/{frigo['id']}", {"nom": "Frigo", "couleurs": list(cave.COULEURS)}, attendu=200)
        self.assertEqual(self.appel("GET", f"api/caves/{frigo['id']}")["couleurs"], "")
        # un changement de nom seul ne touche pas au réglage
        self.appel("PUT", f"api/caves/{etagere['id']}", {"nom": "Bas"}, attendu=200)
        self.assertEqual(self.appel("GET", f"api/caves/{frigo['id']}")["etageres"][0]["couleurs"], "rouge")

    def test_annuler_une_sortie(self):
        cave = self.appel("POST", "api/caves", {"nom": "Casier", "rangees": 2, "colonnes": 2}, attendu=201)
        vin = self.creer_vin(quantite=1, emplacements=[{"cave_id": cave["id"], "rangee": 2, "colonne": 1}],
                             note_perso="Anniversaire de mariage", note_date="2027-03-12")
        r = self.appel("POST", f"api/vins/{vin['id']}/sortie", {"quantite": 1, "raison": "bue", "effacer_note": True}, attendu=200)
        self.assertEqual((r["stock"], r["note_perso"]), (0, ""))
        r = self.appel("POST", f"api/mouvements/{r['mouvement_id']}/annuler", attendu=200)
        self.assertEqual((r["stock"], r["note_perso"], r["note_date"]), (1, "Anniversaire de mariage", "2027-03-12"))
        self.assertEqual([(b["cave_id"], b["rangee"], b["colonne"]) for b in r["bouteilles"]], [(cave["id"], 2, 1)])
        self.assertFalse([m for m in r["mouvements"] if m["type"] == "sortie"])  # la sortie a disparu de l'historique
        self.appel("POST", f"api/mouvements/999/annuler", attendu=404)
        self.appel("PUT", f"api/vins/{vin['id']}", {"note_date": "12/03/2027"}, attendu=400)

    def test_valeur_payee(self):
        self.creer_vin(nom="A", quantite=2, prix_achat=10, valeur=25)
        self.creer_vin(nom="B", quantite=1, prix_achat=None, valeur=40)
        s = self.appel("GET", "api/stats")
        self.assertEqual((s["valeur"], s["valeur_payee"], s["sans_prix_achat"]), (90, 20, 1))

    def test_garde_et_statuts(self):
        self.assertEqual(cave.statut_garde({"garde_debut": 2030, "garde_fin": 2040}, 2026), "trop_jeune")
        self.assertEqual(cave.statut_garde({"garde_debut": 2020, "garde_fin": 2030}, 2026), "a_boire")
        self.assertEqual(cave.statut_garde({"garde_debut": 2020, "garde_apogee": 2025, "garde_fin": 2030}, 2026), "apogee")
        self.assertEqual(cave.statut_garde({"garde_debut": 2020, "garde_fin": 2026}, 2026), "urgent")
        self.assertEqual(cave.statut_garde({"garde_debut": 2020, "garde_fin": 2024}, 2026), "depasse")
        self.assertEqual(cave.statut_garde({}, 2026), "inconnu")
        fenetre = lambda g: (g["garde_debut"], g["garde_apogee"], g["garde_fin"])
        # le prix l'emporte : un Médoc à 5 € n'est pas un vin de garde, un Pauillac à 120 € si
        g = self.appel("GET", "api/garde?couleur=rouge&millesime=2023&region=Bordeaux&appellation=M%C3%A9doc&prix_achat=4,69")
        self.assertEqual((fenetre(g), g["niveau"]), ((2024, 2025, 2028), "courant"))
        g = self.appel("GET", "api/garde?couleur=rouge&millesime=2015&appellation=Pauillac&valeur=120")
        self.assertEqual(fenetre(g), (2023, 2030, 2045))
        # sans prix : l'appellation décide, prudemment
        self.assertEqual(self.appel("GET", "api/garde?couleur=rouge&millesime=2015&appellation=Pauillac")["niveau"], "garde")
        self.assertEqual(self.appel("GET", "api/garde?couleur=rouge&millesime=2022&appellation=Bordeaux")["niveau"], "courant")
        self.assertEqual(self.appel("GET", "api/garde?couleur=rouge&millesime=2021&appellation=Haut-M%C3%A9doc")["niveau"], "moyen")
        # non millésimé : garde comptée à partir de l'achat, avec le même potentiel qu'un millésimé
        annee = cave.annee_courante()
        g = self.appel("GET", "api/garde?couleur=effervescent&appellation=Champagne&valeur=60")
        self.assertEqual((fenetre(g), g["reference"]), ((annee, annee + 4, annee + 9), "achat"))
        g = self.appel("GET", "api/garde?couleur=effervescent&appellation=Champagne&annee_achat=2020")
        self.assertEqual(fenetre(g), (2020, 2022, 2025))
        g = self.appel("GET", "api/garde?couleur=rose&prix_achat=6")
        self.assertEqual(fenetre(g), (annee, annee + 1, annee + 2))

    def test_suggestions_et_statistiques(self):
        annee = cave.annee_courante()
        self.creer_vin(nom="Vieux Bordeaux", garde_debut=annee - 10, garde_apogee=annee - 3, garde_fin=annee)
        self.creer_vin(nom="Chablis", couleur="blanc", region="Bourgogne", appellation="Chablis",
                       garde_debut=annee - 1, garde_apogee=None, garde_fin=annee + 3, quantite=2)
        self.creer_vin(nom="Trop jeune", garde_debut=annee + 5, garde_fin=annee + 20)
        noms = [s["vin"]["nom"] for s in self.appel("GET", "api/suggestion?plat=fruits_de_mer")]
        self.assertEqual(noms, ["Chablis"])
        noms = [s["vin"]["nom"] for s in self.appel("GET", "api/suggestion?plat=viande_rouge")]
        self.assertEqual(noms[0], "Vieux Bordeaux")
        self.assertNotIn("Trop jeune", noms)
        stats = self.appel("GET", "api/stats", attendu=200)
        self.assertEqual(stats["bouteilles"], 14)
        self.assertEqual(stats["references"], 3)
        self.assertEqual(stats["valeur"], 280)
        self.assertEqual([v["nom"] for v in stats["urgents"]], ["Vieux Bordeaux"])
        resume = self.appel("GET", "api/ha/resume", attendu=200)
        self.assertEqual(resume["climat"], {"configure": False})

    def test_recherche_et_filtres(self):
        self.creer_vin(nom="Pommard", region="Bourgogne", cepages="Pinot noir")
        self.creer_vin(nom="Sancerre", couleur="blanc", region="Loire", quantite=0)
        self.assertEqual([v["nom"] for v in self.appel("GET", "api/vins?q=pinot")], ["Pommard"])
        self.assertEqual(self.appel("GET", "api/vins"), self.appel("GET", "api/vins?stock=1"))
        self.assertEqual([v["nom"] for v in self.appel("GET", "api/vins?stock=0")], ["Sancerre"])
        self.assertEqual(len(self.appel("GET", "api/vins?stock=all&couleur=blanc")), 1)
        self.assertIn("Bourgogne", self.appel("GET", "api/referentiel")["autocompletion"]["regions"])

    def test_photo(self):
        vin = self.creer_vin()
        self.appel("PUT", f"api/vins/{vin['id']}/photo", {"image": "pas une image"}, attendu=400)
        self.appel("PUT", f"api/vins/{vin['id']}/photo", {"image": PIXEL_PNG}, attendu=200)
        self.assertTrue(self.appel("GET", f"api/vins/{vin['id']}")["a_photo"])
        self.assertTrue(self.appel("GET", f"api/vins/{vin['id']}/photo", attendu=200)[:2] in (b"\x89P", b"\xff\xd8"))
        self.appel("DELETE", f"api/vins/{vin['id']}/photo", attendu=200)
        self.appel("GET", f"api/vins/{vin['id']}/photo", attendu=404)

    def test_envies(self):
        e = self.appel("POST", "api/envies", {"nom": "Meursault 2020"}, attendu=201)
        self.appel("PUT", f"api/envies/{e['id']}", {"fait": True}, attendu=200)
        self.assertTrue(self.appel("GET", "api/envies")[0]["fait"])
        self.appel("DELETE", f"api/envies/{e['id']}", attendu=200)
        self.assertEqual(self.appel("GET", "api/envies"), [])

    def test_verso_du_vin(self):
        # #31 : la contre-étiquette est gardée, consultable et remplaçable sans toucher à l'étiquette
        vin = self.creer_vin()
        self.assertFalse(vin["a_photo_verso"])
        self.appel("GET", f"api/vins/{vin['id']}/photo?face=verso", attendu=404)
        self.appel("PUT", f"api/vins/{vin['id']}/verso", {"image": "pas une image"}, attendu=400)
        self.appel("PUT", f"api/vins/{vin['id']}/photo", {"image": PIXEL_PNG}, attendu=200)
        self.appel("PUT", f"api/vins/{vin['id']}/verso", {"image": PIXEL_PNG}, attendu=200)
        fiche = self.appel("GET", f"api/vins/{vin['id']}")
        self.assertTrue(fiche["a_photo"] and fiche["a_photo_verso"])
        self.assertNotIn("photo_verso", fiche)
        self.appel("GET", f"api/vins/{vin['id']}/photo?face=verso", attendu=200)
        # remplacer le verso efface l'ancien fichier
        self.appel("PUT", f"api/vins/{vin['id']}/verso", {"image": PIXEL_PNG}, attendu=200)
        self.assertEqual(len(list(Path(self.tmp.name).rglob("*verso*"))), 1)
        # retirer l'étiquette garde le verso, et inversement
        self.appel("DELETE", f"api/vins/{vin['id']}/photo", attendu=200)
        self.assertTrue(self.appel("GET", f"api/vins/{vin['id']}")["a_photo_verso"])
        self.appel("DELETE", f"api/vins/{vin['id']}/verso", attendu=200)
        self.assertFalse(self.appel("GET", f"api/vins/{vin['id']}")["a_photo_verso"])
        self.assertEqual([f for f in Path(self.tmp.name).rglob("*verso*")], [])

    def test_verso_garde_a_la_creation(self):
        brouillon = self.appel("POST", "api/brouillons", {"image": PIXEL_PNG}, attendu=201)["id"]
        vin = self.creer_vin(photo={"brouillon": brouillon, "verso": PIXEL_PNG})
        self.assertTrue(vin["a_photo"] and vin["a_photo_verso"])
        self.appel("DELETE", f"api/vins/{vin['id']}", attendu=200)
        self.assertEqual([f for f in Path(self.tmp.name).rglob("vin-*")], [])

    def test_envie_avec_photos(self):
        brouillon = self.appel("POST", "api/brouillons", {"image": PIXEL_PNG}, attendu=201)["id"]
        e = self.appel("POST", "api/envies", {"nom": "Vin du resto", "brouillon": brouillon, "verso": PIXEL_PNG}, attendu=201)
        self.assertTrue(e["a_photo"] and e["a_photo_verso"])
        self.assertNotIn("photo", e)
        self.appel("GET", f"api/envies/{e['id']}/photo", attendu=200)
        self.appel("GET", f"api/envies/{e['id']}/photo?face=verso", attendu=200)
        # brouillon consommé : il ne peut plus servir
        self.appel("POST", "api/envies", {"nom": "Autre", "brouillon": brouillon}, attendu=400)
        self.appel("POST", "api/envies", {"nom": "Autre", "verso": "pas une image"}, attendu=400)
        self.assertEqual(len(self.appel("GET", "api/envies")), 1)
        # une envie sans photo reste possible
        sans = self.appel("POST", "api/envies", {"nom": "Sans photo"}, attendu=201)
        self.assertFalse(sans["a_photo"])
        self.appel("GET", f"api/envies/{sans['id']}/photo", attendu=404)
        # fiche du vin gardée avec l'envie (champs inconnus ou vides ignorés), modifiable
        f = self.appel("POST", "api/envies", {"nom": "Sancerre", "fiche": {"domaine": "Vacheron", "millesime": 2022,
                                                                         "valeur": 32.5, "pirate": "x", "region": ""}}, attendu=201)
        self.assertEqual(f["fiche"], {"domaine": "Vacheron", "millesime": 2022, "valeur": 32.5})
        f = self.appel("PUT", f"api/envies/{f['id']}", {"fiche": {"couleur": "blanc"}}, attendu=200)
        self.assertEqual(f["fiche"], {"couleur": "blanc"})
        self.assertEqual(self.appel("PUT", f"api/envies/{f['id']}", {"fait": True})["fiche"], {"couleur": "blanc"})
        # photos ajoutées ou changées après coup, l'ancienne est effacée
        self.appel("PUT", f"api/envies/{sans['id']}/photo", {"image": PIXEL_PNG, "face": "verso"}, attendu=200)
        self.appel("PUT", f"api/envies/{sans['id']}/photo", {"image": PIXEL_PNG, "face": "verso"}, attendu=200)
        self.assertEqual(len(list(Path(self.tmp.name).rglob(f"envie-{sans['id']}-verso*"))), 1)
        self.appel("DELETE", f"api/envies/{e['id']}", attendu=200)
        self.assertEqual([f for f in Path(self.tmp.name).rglob(f"envie-{e['id']}-*")], [])

    def test_import_export(self):
        self.creer_vin(nom="Vin ; avec point-virgule", quantite=3)
        csv_texte = self.appel("GET", "api/export.csv", attendu=200).decode("utf-8-sig")
        sauvegarde = self.appel("GET", "api/export.json", attendu=200)
        res = self.appel("POST", "api/import.csv", brut=csv_texte.encode(), attendu=200)
        self.assertEqual(res, {"vins_crees": 1, "erreurs": []})
        self.assertEqual(self.appel("GET", "api/stats")["bouteilles"], 6)
        virgules = "nom,couleur,millesime,quantite\nTest virgule,blanc,2020,2\n"
        self.assertEqual(self.appel("POST", "api/import.csv", brut=virgules.encode())["vins_crees"], 1)
        self.appel("POST", "api/import.json", sauvegarde, attendu=200)
        self.assertEqual(self.appel("GET", "api/stats")["bouteilles"], 3)
        self.appel("POST", "api/import.json", {"autre": 1}, attendu=400)

    def test_sauvegarde_piegee(self):
        vin = self.creer_vin()
        sauvegarde = self.appel("GET", "api/export.json")
        sauvegarde["vins"][0]["photo"] = "../cave.db"
        self.appel("POST", "api/import.json", sauvegarde, attendu=200)
        self.appel("GET", f"api/vins/{vin['id']}/photo", attendu=404)
        self.appel("DELETE", f"api/vins/{vin['id']}", attendu=200)
        self.assertTrue((Path(self.tmp.name) / "cave.db").exists())

    def test_reglages(self):
        r = self.appel("PUT", "api/reglages", {"ha_url": "http://ha.local:8123", "ha_token": "secret",
                                               "capteur_temperature": "sensor.cave"}, attendu=200)
        self.assertTrue(r["ha_token_defini"])
        self.assertNotIn("ha_token", r)
        # un jeton vide ne remplace pas le jeton existant
        self.appel("PUT", "api/reglages", {"ha_token": ""}, attendu=200)
        self.assertTrue(self.appel("GET", "api/reglages")["ha_token_defini"])


class TestCleAPI(BaseTest):
    api_key = "s3cret"

    def test_cle_obligatoire(self):
        self.appel("GET", "api/stats", attendu=401)
        self.appel("GET", "api/stats", entetes={"X-API-Key": "mauvaise"}, attendu=401)
        self.appel("GET", "api/stats", entetes={"X-API-Key": "s3cret"}, attendu=200)
        self.appel("GET", "api/stats", entetes={"Authorization": "Bearer s3cret"}, attendu=200)
        self.appel("GET", "", attendu=200)  # l'interface elle-même reste accessible
        self.appel("GET", "api/health", attendu=200)  # healthcheck de Docker, sans clé


if __name__ == "__main__":
    unittest.main()
