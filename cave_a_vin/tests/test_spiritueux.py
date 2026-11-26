"""Contrat des spiritueux et du suivi des volumes par bouteille."""

import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

from test_api import BaseTest

from app import cave
from app.db import Database, SCHEMA


class TestSpiritueux(BaseTest):
    def creer_spiritueux(self, **champs):
        return self.appel("POST", "api/vins", {
            "nom": "Tourbe", "type_boisson": "spiritueux", "categorie_spiritueux": " Whisky ",
            "contenance_ml": 700, "domaine": "Distillerie Test", "pays": "Écosse", "degre": 46,
            "format": "70 cl", "quantite": 2, **champs,
        }, attendu=201)

    def test_reference_spiritueux_csv_et_validation(self):
        vin = self.creer_spiritueux()
        champs = ("type_boisson", "categorie_spiritueux", "contenance_ml", "domaine", "pays", "degre", "format")
        attendu = ("spiritueux", "Whisky", 700, "Distillerie Test", "Écosse", 46, "70 cl")
        self.assertEqual(tuple(vin[k] for k in champs), attendu)
        self.assertEqual([v["id"] for v in self.appel("GET", "api/vins?type_boisson=spiritueux")], [vin["id"]])
        for volume in (0, -1, 700.1, True, "700", 2**63):
            self.appel("PUT", f"api/vins/{vin['id']}", {"contenance_ml": volume}, attendu=400)
        self.appel("PUT", f"api/vins/{vin['id']}", {"categorie_spiritueux": []}, attendu=400)
        export = self.appel("GET", "api/export.csv")
        self.assertEqual(self.appel("POST", "api/import.csv", brut=export)["erreurs"], [])
        for ref in self.appel("GET", "api/vins?type_boisson=spiritueux"):
            self.assertEqual(tuple(ref[k] for k in champs), attendu)

    def test_ouvrir_et_servir_sans_sortir_du_stock(self):
        vin = self.creer_spiritueux()
        bouteille, fermee = vin["bouteilles"]
        self.assertIsNone(bouteille["date_ouverture"])
        self.assertIsNone(bouteille["volume_restant_ml"])
        api = f"api/bouteilles/{bouteille['id']}"
        self.appel("POST", api + "/servir", {"volume_ml": 25}, attendu=409)
        ouverte = self.appel("POST", api + "/ouvrir", {}, attendu=200)
        self.assertEqual((ouverte["date_ouverture"], ouverte["volume_restant_ml"]), (date.today().isoformat(), 700))
        self.appel("PUT", f"api/vins/{vin['id']}", {"contenance_ml": 500}, attendu=200)
        self.appel("POST", api + "/ouvrir", {}, attendu=409)
        for ml in (None, 0, -1, 20.5, True, "20", 2**63):
            self.appel("POST", api + "/servir", {"volume_ml": ml}, attendu=400)
        self.appel("POST", api + "/servir", {"volume_ml": 701}, attendu=409)
        for ml, restant in ((30, 670), (670, 0)):
            service = self.appel("POST", api + "/servir", {"volume_ml": ml}, attendu=200)
            self.assertEqual(service["volume_restant_ml"], restant)
        self.appel("POST", api + "/servir", {"volume_ml": 1}, attendu=409)
        detail = self.appel("GET", f"api/vins/{vin['id']}")
        self.assertEqual(detail["stock"], 2)
        self.assertEqual(detail["bouteilles"][0]["volume_restant_ml"], 0)
        self.assertEqual(detail["bouteilles"][1], fermee)
        self.assertEqual([m["type"] for m in detail["mouvements"]], ["entree"])

    def test_ouvrir_exige_un_spiritueux_de_contenance_connue(self):
        for type_ in ("vin", "biere", "spiritueux"):
            vin = self.creer_spiritueux(type_boisson=type_, contenance_ml=None, quantite=1)
            api = f"api/bouteilles/{vin['bouteilles'][0]['id']}"
            self.appel("POST", api + "/ouvrir", {}, attendu=409)
            self.appel("POST", api + "/servir", {"volume_ml": 10}, attendu=409)
        self.appel("POST", "api/bouteilles/999/ouvrir", {}, attendu=404)

    def test_services_concurrents_ne_depassent_pas_le_volume_disponible(self):
        vin = self.creer_spiritueux(contenance_ml=50, quantite=1)
        api = f"api/bouteilles/{vin['bouteilles'][0]['id']}"
        self.appel("POST", api + "/ouvrir", {}, attendu=200)
        with ThreadPoolExecutor(max_workers=2) as pool:
            resultats = list(pool.map(lambda _: self.appel("POST", api + "/servir", {"volume_ml": 40}), range(2)))
        self.assertEqual(sum(r.get("volume_restant_ml") == 10 for r in resultats), 1)
        self.assertEqual(sum("erreur" in r for r in resultats), 1)

    def test_sortie_ciblee_retire_la_bouteille_vide_et_non_la_bouteille_fermee(self):
        vin = self.creer_spiritueux(contenance_ml=50)
        vide, fermee = vin["bouteilles"]
        self.assertTrue(all(b["cave_id"] is None for b in (vide, fermee)))
        self.assertLess(vide["id"], fermee["id"])
        api = f"api/bouteilles/{vide['id']}"
        self.appel("POST", api + "/ouvrir", {}, attendu=200)
        self.assertEqual(self.appel("POST", api + "/servir", {"volume_ml": 50}, attendu=200)["volume_restant_ml"], 0)
        sorti = self.appel("POST", f"api/vins/{vin['id']}/sortie", {"bouteille_id": vide["id"]}, attendu=200)
        self.assertEqual(sorti["stock"], 1)
        self.assertEqual(sorti["bouteilles"], [fermee])
        annule = self.appel("POST", f"api/mouvements/{sorti['mouvement_id']}/annuler", {}, attendu=200)
        self.assertEqual([(b["id"], b["volume_restant_ml"]) for b in annule["bouteilles"]],
                         [(vide["id"], 0), (fermee["id"], None)])

    def test_spiritueux_absent_des_conseils_de_garde_et_de_rangement(self):
        # Force des données qui rendraient la référence candidate si elle était un vin.
        vin = self.creer_spiritueux(millesime=date.today().year, garde_fin=date.today().year)
        self.assertEqual(vin["statut"], "inconnu")
        self.assertEqual(cave.suggerer(self.db, plat="boeuf"), [])
        self.assertEqual(cave.candidats_cave(self.db), [])
        self.appel("POST", f"api/vins/{vin['id']}/garde-ia", {}, attendu=409)

    def test_un_service_non_enregistre_ne_change_pas_le_volume(self):
        vin = self.creer_spiritueux(quantite=1)
        bouteille = vin["bouteilles"][0]["id"]
        cave.ouvrir_bouteille(self.db, bouteille)
        with self.db.transaction() as conn:
            conn.execute("""CREATE TRIGGER service_refuse BEFORE INSERT ON services_spiritueux
                            BEGIN SELECT RAISE(ABORT, 'service refusé'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            cave.servir_bouteille(self.db, bouteille, {"volume_ml": 10})
        self.assertEqual(cave.lire_vin(self.db, vin["id"])["bouteilles"][0]["volume_restant_ml"], 700)

    def test_ne_convertit_pas_une_reference_avec_bouteille_ouverte(self):
        vin = self.creer_spiritueux(quantite=1)
        bouteille_id = vin["bouteilles"][0]["id"]
        chemin = f"api/vins/{vin['id']}"
        self.appel("POST", f"api/bouteilles/{bouteille_id}/ouvrir", {}, attendu=200)
        self.appel("PUT", chemin, {"type_boisson": "vin"}, attendu=409)
        sortie = self.appel("POST", chemin + "/sortie", {}, attendu=200)
        self.appel("PUT", chemin, {"type_boisson": "vin"}, attendu=200)
        self.appel("POST", f"api/mouvements/{sortie['mouvement_id']}/annuler", {}, attendu=409)

    def test_refuse_un_volume_restant_invalide_dans_une_sauvegarde(self):
        vin = self.creer_spiritueux(quantite=1)
        cave.ouvrir_bouteille(self.db, vin["bouteilles"][0]["id"])
        sauvegarde = self.appel("GET", "api/export.json")
        sauvegarde["bouteilles"][0]["volume_restant_ml"] = -1
        self.appel("POST", "api/import.json", sauvegarde, attendu=400)
        self.assertEqual(cave.lire_vin(self.db, vin["id"])["bouteilles"][0]["volume_restant_ml"], 700)

    def test_resume_services_et_sauvegarde_apres_sortie(self):
        def resume():
            stats = self.appel("GET", "api/ha/resume", attendu=200)
            return tuple(stats[k] for k in ("spiritueux", "spiritueux_ouverts", "spiritueux_volume_servi_ml"))

        self.assertEqual(resume(), (0, 0, 0))
        vin = self.creer_spiritueux(contenance_ml=50)
        premier, second = (b["id"] for b in vin["bouteilles"])
        chemin = f"api/vins/{vin['id']}"
        for bouteille, services in ((premier, (20, 30)), (second, (10,))):
            api = f"api/bouteilles/{bouteille}"
            self.appel("POST", api + "/ouvrir", {}, attendu=200)
            for ml in services:
                self.appel("POST", api + "/servir", {"volume_ml": ml}, attendu=200)
        self.assertEqual(resume(), (2, 2, 60))
        sorti = self.appel("POST", chemin + "/sortie", {"bouteille_id": premier}, attendu=200)
        self.assertEqual(resume(), (1, 1, 60))
        sauvegarde = self.appel("GET", "api/export.json")
        self.assertEqual([(s["bouteille_id"], s["volume_ml"]) for s in sauvegarde["services_spiritueux"]],
                         [(premier, 20), (premier, 30), (second, 10)])
        self.appel("POST", "api/import.json", sauvegarde, attendu=200)
        self.assertEqual(self.appel("GET", chemin)["bouteilles"][0]["volume_restant_ml"], 40)
        annule = self.appel("POST", f"api/mouvements/{sorti['mouvement_id']}/annuler", {}, attendu=200)
        self.assertEqual([(b["id"], b["volume_restant_ml"]) for b in annule["bouteilles"]], [(premier, 0), (second, 40)])
        self.assertEqual(resume(), (2, 2, 60))
        self.appel("DELETE", chemin, attendu=200)
        self.assertEqual(resume(), (0, 0, 60))
        self.assertTrue(all(s["vin_id"] is None for s in self.appel("GET", "api/export.json")["services_spiritueux"]))
        self.appel("POST", "api/import.json", {"format": "cave-a-vin"}, attendu=200)
        self.assertEqual(resume(), (0, 0, 0))

    def test_restauration_ne_reutilise_pas_les_ids_des_bouteilles_sorties(self):
        vin = self.creer_spiritueux(quantite=1)
        bouteille_id = vin["bouteilles"][0]["id"]
        api = f"api/bouteilles/{bouteille_id}"
        self.appel("POST", api + "/ouvrir", {}, attendu=200)
        vin = self.appel("POST", f"api/vins/{vin['id']}/sortie", {"bouteille_id": bouteille_id}, attendu=200)
        sauvegarde = self.appel("GET", "api/export.json")
        db = Database(":memory:")
        try:
            cave.importer_json(db, sauvegarde)
            ajout = cave.ajouter_bouteilles(db, vin["id"], {"quantite": 1})
            self.assertGreater(ajout["bouteilles"][0]["id"], bouteille_id)
            self.assertEqual(cave.annuler_sortie(db, vin["mouvement_id"])["stock"], 2)
        finally:
            db.close()


class TestMigrationSpiritueux(unittest.TestCase):
    def test_ancienne_contrainte_conserve_stock_relations_et_sequence(self):
        with tempfile.TemporaryDirectory() as dossier:
            chemin = Path(dossier) / "ancienne.sqlite"
            with sqlite3.connect(chemin) as conn:
                conn.executescript(SCHEMA)
                conn.executescript("""
                    ALTER TABLE vins ADD COLUMN type_boisson TEXT NOT NULL DEFAULT 'vin'
                        CHECK (type_boisson IN ('vin', 'biere'));
                    INSERT INTO caves (id, nom, created_at) VALUES (3, 'Cellier', '2025-01-01');
                    INSERT INTO vins (id, nom, created_at, updated_at, type_boisson) VALUES
                        (7, 'Bière', '2025-01-01', '2025-01-01', 'biere'),
                        (19, 'Supprimé', '2025-01-01', '2025-01-01', 'vin');
                    DELETE FROM vins WHERE id = 19;
                    INSERT INTO bouteilles (id, vin_id, cave_id, rangee, colonne, date_entree)
                        VALUES (4, 7, 3, 1, 2, '2025-01-01');
                    INSERT INTO mouvements (vin_id, vin_nom, type, quantite, date)
                        VALUES (7, 'Bière', 'entree', 1, '2025-01-01');
                    INSERT INTO rappels_fin (vin_id, dernier) VALUES (7, '2025-01-01');
                """)
            conn.close()
            db = Database(chemin)
            try:
                self.assertEqual(cave.lire_vin(db, 7)["stock"], 1)
                self.assertEqual(db.scalar("SELECT cave_id FROM bouteilles WHERE id = 4"), 3)
                self.assertEqual(db.scalar("SELECT vin_id FROM mouvements"), 7)
                self.assertEqual(db.scalar("SELECT vin_id FROM rappels_fin"), 7)
                self.assertEqual(db.all("PRAGMA foreign_key_check"), [])
                self.assertEqual(db.scalar("PRAGMA foreign_keys"), 1)
                spiritueux = cave.creer_vin(db, {"nom": "Rhum", "type_boisson": "spiritueux"})
                self.assertGreater(spiritueux["id"], 19)
                with self.assertRaises(sqlite3.IntegrityError), db.transaction() as conn:
                    conn.execute("UPDATE vins SET type_boisson = 'inconnu' WHERE id = 7")
            finally:
                db.close()
            db = Database(chemin)
            try:
                self.assertEqual(cave.lire_vin(db, spiritueux["id"])["type_boisson"], "spiritueux")
            finally:
                db.close()
