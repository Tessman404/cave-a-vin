"""Contrat HTTP des lots de bière par contenant."""

import sqlite3
from datetime import date, timedelta
from pathlib import Path

from test_api import BaseTest

from app import cave
from app.db import Database, SCHEMA


class TestLotsBiere(BaseTest):
    def creer_biere(self, **champs):
        return self.appel("POST", "api/vins", {
            "nom": "Brume", "type_boisson": "biere", "quantite": 1, **champs,
        }, attendu=201)

    def test_deux_dates_sur_la_meme_reference(self):
        biere = self.creer_biere(date_limite="2027-02-01", ddm_lot="2027-03-01", lot_biere="  A-01  ")
        url = f"api/vins/{biere['id']}"
        self.appel("POST", url + "/entree", {"quantite": 2, "ddm_lot": "2027-04-01"}, attendu=200)
        detail = self.appel("GET", url, attendu=200)
        self.assertEqual(detail["date_limite"], "2027-02-01")
        self.assertEqual([(b.get("lot_biere"), b.get("ddm_lot")) for b in detail["bouteilles"]],
                         [("A-01", "2027-03-01"), (None, "2027-04-01"), (None, "2027-04-01")])

    def test_validation_des_lots_a_la_creation_et_a_l_entree(self):
        biere = self.creer_biere()
        url = f"api/vins/{biere['id']}"
        for champs in ({"ddm_lot": "2027-02-29"}, {"ddm_lot": "20270301"}, {"ddm_lot": ""},
                       {"lot_biere": 42}):
            with self.subTest(champs=champs):
                self.appel("POST", "api/vins", {"nom": "Invalide", "type_boisson": "biere", **champs}, attendu=400)
                self.appel("POST", url + "/entree", champs, attendu=400)
        for type_ in ("vin", "spiritueux"):
            ref = self.appel("POST", "api/vins", {"nom": type_, "type_boisson": type_}, attendu=201)
            for champs in ({"lot_biere": "A"}, {"ddm_lot": "2027-03-01"}):
                with self.subTest(type_=type_, champs=champs):
                    self.appel("POST", "api/vins", {"nom": type_, "type_boisson": type_, **champs}, attendu=400)
                    self.appel("POST", f"api/vins/{ref['id']}/entree", champs, attendu=400)
        casier = self.appel("POST", "api/caves", {"nom": "Cellier", "rangees": 1, "colonnes": 2}, attendu=201)
        entree = self.appel("POST", url + "/entree", {"lot_biere": "  B  ", "ddm_lot": None,
                            "emplacements": [{"cave_id": casier["id"], "rangee": 1, "colonne": 2}]}, attendu=200)
        self.assertEqual(entree["stock"], 2)
        placee = next(b for b in entree["bouteilles"] if b["cave_id"] == casier["id"])
        self.assertEqual((placee["lot_biere"], placee["ddm_lot"]), ("B", None))

    def test_creation_sans_contenant_ne_perd_pas_un_lot_silencieusement(self):
        self.appel("POST", "api/vins", {"nom": "Brume", "type_boisson": "biere", "quantite": 0,
                   "ddm_lot": "2027-03-01"}, attendu=400)
        self.assertEqual(self.appel("GET", "api/vins?stock=all", attendu=200), [])
        self.creer_biere(quantite=0, lot_biere="  ", ddm_lot=None)

    def test_statistiques_par_ddm_effective_et_non_par_reference(self):
        passe = (date.today() - timedelta(days=2)).isoformat()
        proche = (date.today() + timedelta(days=3)).isoformat()
        futur = (date.today() + timedelta(days=90)).isoformat()
        biere = self.creer_biere(date_limite=passe, ddm_lot=proche, quantite=2)
        entree = f"api/vins/{biere['id']}/entree"
        self.appel("POST", entree, {"quantite": 1}, attendu=200)
        self.appel("POST", entree, {"quantite": 3, "ddm_lot": futur}, attendu=200)
        self.creer_biere(nom="Sans date", date_limite=None)
        for url in ("api/stats", "api/ha/resume"):
            ddm = self.appel("GET", url, attendu=200)["ddm_bieres"]
            self.assertEqual((ddm["depassees"], ddm["proches"], ddm["sans_date"]), (1, 2, 1))
            self.assertEqual([(b["id"], b["date_limite"], b["stock"]) for b in ddm["a_surveiller"]],
                             [(biere["id"], passe, 1), (biere["id"], proche, 2)])

    def test_filtre_ddm_affiche_la_date_correspondante_sans_reduire_le_stock(self):
        passe = (date.today() - timedelta(days=2)).isoformat()
        proche = (date.today() + timedelta(days=3)).isoformat()
        futur = (date.today() + timedelta(days=90)).isoformat()
        biere = self.creer_biere(date_limite=futur, ddm_lot=passe)
        entree = f"api/vins/{biere['id']}/entree"
        self.appel("POST", entree, {"ddm_lot": proche}, attendu=200)
        sans_date = self.creer_biere(nom="Mixte", ddm_lot=proche)
        self.appel("POST", f"api/vins/{sans_date['id']}/entree", {}, attendu=200)
        self.creer_biere(nom="Date écrasée", date_limite=passe, ddm_lot=futur)
        for filtre, ids, dates in (("depassee", [biere["id"]], [passe]),
                                  ("proche", [biere["id"], sans_date["id"]], [proche, proche]),
                                  ("sans_date", [sans_date["id"]], [None]),
                                  ("a_surveiller", [biere["id"], sans_date["id"]], [passe, proche])):
            with self.subTest(filtre=filtre):
                livres = self.appel("GET", f"api/vins?ddm={filtre}&tri=date_limite", attendu=200)
                self.assertEqual([(b["id"], b["date_limite"], b["stock"]) for b in livres],
                                 list(zip(ids, dates, [2] * len(ids))))
        detail = self.appel("GET", f"api/vins/{biere['id']}", attendu=200)
        self.assertEqual(detail["date_limite"], futur)

    def test_transfert_et_annulation_conservent_identifiant_et_lot(self):
        biere = self.creer_biere(lot_biere="X", ddm_lot="2027-03-01")
        url = f"api/vins/{biere['id']}"
        bouteille_id = biere["bouteilles"][0]["id"]
        casier = self.appel("POST", "api/caves", {"nom": "Cellier", "rangees": 1, "colonnes": 1}, attendu=201)
        destination = {"cave_id": casier["id"], "rangee": 1, "colonne": 1}
        deplacee = self.appel("PUT", f"api/bouteilles/{bouteille_id}", destination, attendu=200)
        attendu = (bouteille_id, "X", "2027-03-01", casier["id"], 1)
        champs = ("id", "lot_biere", "ddm_lot", "cave_id", "colonne")
        self.assertEqual(tuple(deplacee[k] for k in champs), attendu)
        sortie = self.appel("POST", url + "/sortie", {"bouteille_id": bouteille_id}, attendu=200)
        self.appel("POST", url + "/entree", {}, attendu=200)
        annulee = self.appel("POST", f"api/mouvements/{sortie['mouvement_id']}/annuler", {}, attendu=200)
        self.assertIn(attendu, [tuple(b[k] for k in champs) for b in annulee["bouteilles"]])

    def test_sauvegarde_json_restaure_un_lot_actif_et_un_lot_sorti(self):
        biere = self.creer_biere(lot_biere="A", ddm_lot="2027-02-01")
        url = f"api/vins/{biere['id']}"
        entree = self.appel("POST", url + "/entree", {"ddm_lot": "2027-03-01"}, attendu=200)
        actif, sorti = entree["bouteilles"]
        sortie = self.appel("POST", url + "/sortie", {"bouteille_id": sorti["id"]}, attendu=200)
        backup = self.appel("GET", "api/export.json", attendu=200)
        cible = BaseTest()
        cible.setUp()
        self.addCleanup(cible.tearDown)
        cible.appel("POST", "api/import.json", backup, attendu=200)
        self.assertEqual(cible.appel("GET", url, attendu=200)["bouteilles"], [actif])
        ajout = cible.appel("POST", url + "/entree", {}, attendu=200)
        self.assertGreater(ajout["bouteilles"][-1]["id"], sorti["id"])
        annulee = cible.appel("POST", f"api/mouvements/{sortie['mouvement_id']}/annuler", {}, attendu=200)
        self.assertIn(sorti, annulee["bouteilles"])

    def test_import_json_invalide_ne_change_pas_le_stock(self):
        biere = self.creer_biere(ddm_lot="2027-03-01")
        url = f"api/vins/{biere['id']}"
        backup = self.appel("GET", "api/export.json", attendu=200)
        invalide = {**backup, "bouteilles": [{**backup["bouteilles"][0], "ddm_lot": "2027-02-29"}]}
        self.appel("POST", "api/import.json", invalide, attendu=400)
        self.assertEqual(self.appel("GET", url, attendu=200), biere)
        invalide = {**backup, "vins": [{**backup["vins"][0], "type_boisson": "vin"}]}
        self.appel("POST", "api/import.json", invalide, attendu=400)
        self.assertEqual(self.appel("GET", url, attendu=200), biere)

    def test_ancien_json_sans_colonnes_de_lot(self):
        biere = self.creer_biere(date_limite="2000-01-01")
        backup = self.appel("GET", "api/export.json", attendu=200)
        for bouteille in backup["bouteilles"]:
            bouteille.pop("lot_biere", None)
            bouteille.pop("ddm_lot", None)
        self.appel("POST", "api/import.json", backup, attendu=200)
        bouteille, = self.appel("GET", f"api/vins/{biere['id']}", attendu=200)["bouteilles"]
        self.assertEqual((bouteille["id"], bouteille["lot_biere"], bouteille["ddm_lot"]),
                         (biere["bouteilles"][0]["id"], None, None))
        self.assertEqual(self.appel("GET", "api/stats", attendu=200)["ddm_bieres"]["depassees"], 1)

    def test_base_historique_preserve_id_et_ddm_de_reference(self):
        chemin = Path(self.tmp.name) / "ancienne.sqlite"
        with sqlite3.connect(chemin) as conn:
            conn.executescript(SCHEMA + """
                ALTER TABLE vins ADD COLUMN type_boisson TEXT NOT NULL DEFAULT 'vin'
                    CHECK (type_boisson IN ('vin', 'biere'));
                ALTER TABLE vins ADD COLUMN date_limite TEXT;
                INSERT INTO vins (id, nom, created_at, updated_at, type_boisson, date_limite)
                    VALUES (7, 'Ancienne', '2025-01-01', '2025-01-01', 'biere', '2000-01-01');
                INSERT INTO bouteilles (id, vin_id, date_entree) VALUES (42, 7, '2025-01-01');
            """)
        conn.close()
        for _ in range(2):
            db = Database(chemin)
            try:
                bouteille, = cave.lire_vin(db, 7)["bouteilles"]
                self.assertEqual((bouteille["id"], bouteille["lot_biere"], bouteille["ddm_lot"]), (42, None, None))
                self.assertEqual(cave.statistiques(db)["ddm_bieres"]["depassees"], 1)
                self.assertEqual(db.all("PRAGMA foreign_key_check"), [])
            finally:
                db.close()

    def test_changement_de_type_ne_peut_pas_detourner_un_lot(self):
        biere = self.creer_biere(lot_biere="X")
        url = f"api/vins/{biere['id']}"
        self.appel("PUT", url, {"type_boisson": "vin"}, attendu=409)
        self.assertEqual(self.appel("GET", url, attendu=200), biere)
        sortie = self.appel("POST", url + "/sortie", {}, attendu=200)
        self.appel("PUT", url, {"type_boisson": "vin"}, attendu=200)
        self.appel("POST", f"api/mouvements/{sortie['mouvement_id']}/annuler", {}, attendu=409)
        ref = self.appel("GET", url, attendu=200)
        self.assertEqual((ref["type_boisson"], ref["stock"]), ("vin", 0))
