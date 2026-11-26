"""Contrat des références de bière dans l'API existante."""

import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from test_api import BaseTest

from app import alertes, cave, garde_ia, ia
from app.db import Database, SCHEMA


class TestBieres(BaseTest):
    def creer_biere(self, **champs):
        return self.appel("POST", "api/vins", {
            "nom": "Brume", "type_boisson": "biere", "style_biere": "IPA",
            "date_limite": "2028-02-29", "domaine": "Brasserie Test", "format": "33 cl",
            "degre": 6.5, "quantite": 2, **champs,
        }, attendu=201)

    def test_creation_modification_et_filtre(self):
        vin = self.appel("POST", "api/vins", {"nom": "Vin", "quantite": 1}, attendu=201)
        biere = self.creer_biere()
        self.assertEqual(vin.get("type_boisson"), "vin")
        self.assertEqual([biere[k] for k in ("type_boisson", "style_biere", "date_limite", "domaine", "format", "degre")],
                         ["biere", "IPA", "2028-02-29", "Brasserie Test", "33 cl", 6.5])
        for reference in (vin, biere):
            liste = self.appel("GET", f"api/vins?type_boisson={reference['type_boisson']}", attendu=200)
            self.assertEqual([ref["id"] for ref in liste], [reference["id"]])
        self.assertEqual(len(self.appel("GET", "api/vins", attendu=200)), 2)
        self.appel("GET", "api/vins?type_boisson=cidre", attendu=400)
        chemin = f"api/vins/{biere['id']}"
        corrigee = self.appel("PUT", chemin, {"style_biere": "Stout", "date_limite": None}, attendu=200)
        self.assertEqual((corrigee["type_boisson"], corrigee["style_biere"], corrigee["date_limite"]),
                         ("biere", "Stout", None))
        for mauvais in ({"type_boisson": "cidre"}, {"date_limite": "2027-02-29"},
                        {"date_limite": "20280101"}, {"style_biere": ["IPA"]}):
            with self.subTest(mauvais=mauvais):
                self.appel("PUT", chemin, mauvais, attendu=400)
        self.appel("POST", "api/vins", {"nom": "Cidre", "type_boisson": "cidre"}, attendu=400)

    def test_sauvegardes_csv_et_json(self):
        champs = ("type_boisson", "style_biere", "date_limite", "domaine", "format", "degre", "stock")
        original = self.creer_biere()
        attendu = {k: original[k] for k in champs}
        csv = self.appel("GET", "api/export.csv", attendu=200)
        sauvegarde = self.appel("GET", "api/export.json", attendu=200)
        self.assertEqual(self.appel("POST", "api/import.csv", brut=csv, attendu=200), {"vins_crees": 1, "erreurs": []})
        self.assertEqual([{k: v[k] for k in champs} for v in self.appel("GET", "api/vins?type_boisson=biere")],
                         [attendu, attendu])
        self.appel("POST", "api/import.json", sauvegarde, attendu=200)
        chemin = f"api/vins/{original['id']}"
        restaure = self.appel("GET", chemin, attendu=200)
        self.assertEqual({k: restaure[k] for k in champs}, attendu)
        for mauvais in ({"type_boisson": "cidre"}, {"date_limite": "2028-02-30"}, {"style_biere": 123}):
            invalide = {**sauvegarde, "vins": [{**sauvegarde["vins"][0], **mauvais}]}
            self.appel("POST", "api/import.json", invalide, attendu=400)
            self.assertEqual(self.appel("GET", chemin), restaure)  # restauration atomique

    def test_formats_d_import_historiques(self):
        for ancien_csv in (b"nom;quantite\nVin ancien;3\n", b"nom;quantite;type_boisson\nVin ancien;3;\n"):
            self.assertEqual(self.appel("POST", "api/import.csv", brut=ancien_csv, attendu=200)["vins_crees"], 1)
        sauvegarde = self.appel("GET", "api/export.json")
        for vin in sauvegarde["vins"]:
            for k in ("type_boisson", "style_biere", "date_limite"):
                del vin[k]
        self.appel("POST", "api/import.json", sauvegarde, attendu=200)
        vins = self.appel("GET", "api/vins?type_boisson=vin")
        self.assertEqual([(v["nom"], v["stock"], v["type_boisson"]) for v in vins], [("Vin ancien", 3, "vin")] * 2)

    def test_stock_et_resume_ha(self):
        self.appel("POST", "api/vins", {"nom": "Vin", "quantite": 3}, attendu=201)
        self.creer_biere(nom="Épuisée", quantite=0)
        self.assertEqual(self.appel("GET", "api/ha/resume", attendu=200).get("bieres"), 0)
        biere = self.creer_biere()
        chemin = f"api/vins/{biere['id']}"
        cave = self.appel("POST", "api/caves", {"nom": "Cellier", "rangees": 1, "colonnes": 3}, attendu=201)
        self.appel("POST", chemin + "/entree", {"quantite": 2, "cave_id": cave["id"]}, attendu=200)
        self.appel("PUT", f"api/bouteilles/{biere['bouteilles'][0]['id']}",
                   {"cave_id": cave["id"], "rangee": 1, "colonne": 1}, attendu=409)
        deplacee = self.appel("PUT", f"api/bouteilles/{biere['bouteilles'][0]['id']}",
                             {"cave_id": cave["id"], "rangee": 1, "colonne": 3}, attendu=200)
        self.assertEqual((deplacee["cave_id"], deplacee["colonne"]), (cave["id"], 3))
        sortie = self.appel("POST", chemin + "/sortie", {"quantite": 1, "raison": "bue"}, attendu=200)
        self.assertEqual(sortie["stock"], 3)
        resume = self.appel("GET", "api/ha/resume", attendu=200)
        self.assertIs(type(resume["bieres"]), int)
        self.assertEqual((resume["bouteilles"], resume["bieres"]), (6, 3))

    def test_scan_local(self):
        biere = self.creer_biere(code_barre="3263-2801-22573")
        scan = self.appel("GET", "api/scan/3263280122573", attendu=200)
        self.assertEqual((scan["local"]["id"], scan["local"]["type_boisson"], scan["local"]["stock"]),
                         (biere["id"], "biere", 2))
        self.assertIsNone(scan["externe"])

    def test_biere_exclue_des_conseils_et_rappels_de_garde(self):
        annee = cave.annee_courante()
        vin = self.appel("POST", "api/vins", {"nom": "Vin", "quantite": 1, "garde_fin": annee}, attendu=201)
        casier = self.appel("POST", "api/caves", {"nom": "Casier", "rangees": 1, "colonnes": 2}, attendu=201)
        biere = self.creer_biere(couleur="rouge", garde_fin=annee, cave_id=casier["id"])
        self.assertEqual(biere["statut"], "inconnu")
        bouteilles = self.appel("GET", f"api/caves/{casier['id']}")["bouteilles"]
        self.assertEqual({b["statut"] for b in bouteilles}, {"inconnu"})
        for query in ("", "?plat=boeuf"):
            suggestions = self.appel("GET", "api/suggestion" + query, attendu=200)
            self.assertEqual([s["vin"]["id"] for s in suggestions], [vin["id"]])
        self.assertEqual([v["vin_id"] for v in self.appel("GET", "api/candidats-cave")], [vin["id"]])
        self.assertEqual([v["id"] for v, _ in alertes.vins_a_rappeler(self.db)], [vin["id"]])
        stats = self.appel("GET", "api/stats")
        self.assertEqual([v["id"] for v in stats["urgents"]], [vin["id"]])
        self.assertEqual(sum(g["bouteilles"] for g in stats["par_statut"]), 1)

    def test_pas_de_garde_automatique_pour_une_biere(self):
        r = self.appel("GET", "api/garde?type_boisson=biere&millesime=2024", attendu=200)
        self.assertTrue(all(r[k] is None for k in (*cave.CHAMPS_GARDE, "niveau")))
        app = self.serveur.RequestHandlerClass.app
        with mock.patch.object(app.planificateur, "estimer_en_arriere_plan") as lancer:
            self.creer_biere()
            lancer.assert_not_called()
            self.appel("POST", "api/vins", {"nom": "Vin"}, attendu=201)
            lancer.assert_called_once()

    def test_biere_exclue_de_l_ia_a_la_demande(self):
        biere = self.creer_biere()
        with mock.patch.object(ia, "estimer_garde") as garde, mock.patch.object(ia, "estimer_valeur") as valeur:
            self.appel("POST", f"api/vins/{biere['id']}/garde-ia", {}, attendu=409)
            with self.assertRaises(cave.ErreurAPI):
                garde_ia.estimer_valeur_vin(self.db, {}, biere["id"])
            self.assertIsNone(garde_ia.completer_valeur(self.db, {}, biere["id"]))
            garde.assert_not_called()
            valeur.assert_not_called()

    def test_biere_exclue_des_taches_de_l_ia(self):
        app = self.serveur.RequestHandlerClass.app
        app.planificateur.pause = 0
        app.ecrire_reglage("ia_garde_auto", "0")
        vin = self.appel("POST", "api/vins", {"nom": "Vin", "quantite": 1}, attendu=201)
        biere = self.creer_biere()
        fini = threading.Event()
        reevaluer = app.planificateur.toutes_les_valeurs

        def signaler(ids):
            try:
                reevaluer(ids)
            finally:
                fini.set()

        with mock.patch.object(ia, "estimer_garde", return_value={
            "garde_debut": 2026, "garde_apogee": 2028, "garde_fin": 2030, "note": "Test",
        }) as garde, mock.patch.object(ia, "estimer_valeur", return_value={
            "valeur": 25, "min": 20, "max": 30,
        }) as valeur, \
                mock.patch.object(app.planificateur, "toutes_les_valeurs", side_effect=signaler):
            app.planificateur.tout_estimer()
            self.assertTrue(app.planificateur.lancer_valeurs())
            self.assertTrue(fini.wait(5))
        self.assertEqual(app.planificateur.etat["total"], 1)
        self.assertEqual(app.planificateur.etat_valeurs["total"], 1)
        self.assertEqual([appel.args[1]["id"] for appel in garde.call_args_list], [vin["id"]])
        self.assertEqual([appel.args[1]["id"] for appel in valeur.call_args_list], [vin["id"], vin["id"]])
        self.assertIsNone(self.appel("GET", f"api/vins/{biere['id']}")["valeur"])


class TestMigrationBieres(unittest.TestCase):
    def test_base_historique(self):
        with tempfile.TemporaryDirectory() as dossier:
            chemin = Path(dossier) / "cave.db"
            conn = sqlite3.connect(chemin)
            conn.executescript(SCHEMA + """
                INSERT INTO vins (id, nom, created_at, updated_at) VALUES (42, 'Vin ancien', '2024-01-01', '2024-01-01');
                INSERT INTO bouteilles (vin_id, date_entree) VALUES (42, '2024-01-01');
            """)
            conn.close()
            for _ in range(2):
                db = Database(chemin)
                try:
                    self.assertEqual(db.one("SELECT id, nom, type_boisson FROM vins"),
                                     {"id": 42, "nom": "Vin ancien", "type_boisson": "vin"})
                    self.assertEqual(db.scalar("SELECT vin_id FROM bouteilles"), 42)
                    with self.assertRaises(sqlite3.IntegrityError), db.transaction() as conn:
                        conn.execute("UPDATE vins SET type_boisson = 'cidre'")
                finally:
                    db.close()
