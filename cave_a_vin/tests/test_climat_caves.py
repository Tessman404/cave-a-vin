"""Contrat HTTP du climat par cave, avec un serveur Home Assistant local."""

import json
import os
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from test_api import BaseTest, Database


class TestClimatCaves(BaseTest):
    def setUp(self):
        super().setUp()
        env = patch.dict(os.environ, SUPERVISOR_TOKEN="")
        env.start()
        self.addCleanup(env.stop)
        self.requetes_ha = requetes = []
        etats = {"sensor.ancien": "15", "sensor.cave_a": "12", "sensor.cave_b": "18", "sensor.hum_a": "68"}

        class HomeAssistant(BaseHTTPRequestHandler):
            def do_GET(self):
                jeton = self.headers.get("Authorization")
                requetes.append((self.path, jeton))
                capteur = self.path.removeprefix("/api/states/")
                if capteur not in etats:
                    self.send_error(404)
                    return
                etat = str(int(etats[capteur]) + (1 if jeton == "Bearer second-test" else 0))
                contenu = json.dumps({"state": etat, "attributes": {"friendly_name": capteur}}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(contenu)

            def log_message(self, *args):
                pass

        ha = ThreadingHTTPServer(("127.0.0.1", 0), HomeAssistant)
        threading.Thread(target=ha.serve_forever, daemon=True).start()
        self.addCleanup(ha.server_close)
        self.addCleanup(ha.shutdown)
        self.appel("PUT", "api/reglages", {"ha_url": f"http://127.0.0.1:{ha.server_port}",
                                          "ha_token": "premier-test", "capteur_temperature": "sensor.ancien"},
                   attendu=200)

    def cave(self, nom, **champs):
        return self.appel("POST", "api/caves", {"nom": nom, "rangees": 1, "colonnes": 1, **champs},
                          attendu=201)["id"]

    def capteurs(self, cave_id, temperature="", humidite="", attendu=200):
        return self.appel("PUT", f"api/caves/{cave_id}/capteurs",
                          {"capteur_temperature": temperature, "capteur_humidite": humidite}, attendu=attendu)

    def climat(self, cave_id, attendu=200):
        return self.appel("GET", f"api/caves/{cave_id}/climat", attendu=attendu)

    def test_mesures_et_cache_isoles_par_cave_et_connexion(self):
        a, b = self.cave("A"), self.cave("B")
        self.capteurs(a, "sensor.cave_a", "sensor.hum_a")
        self.capteurs(b, "sensor.cave_b")
        climat_a = self.climat(a)
        climat_b = self.climat(b)
        self.assertTrue(climat_a["configure"])
        self.assertEqual(climat_a["temperature"]["valeur"], 12)
        self.assertEqual(climat_a["humidite"]["valeur"], 68)
        self.assertEqual(climat_b["temperature"]["valeur"], 18)
        self.assertIsNone(climat_b["humidite"])
        self.assertEqual(self.climat(a), climat_a)
        self.assertEqual(len(self.requetes_ha), 3)
        self.appel("PUT", "api/reglages", {"ha_token": "second-test"}, attendu=200)
        nouveau = self.climat(a)
        self.assertEqual(nouveau["temperature"]["valeur"], 13)
        self.assertEqual(self.requetes_ha[-1][1], "Bearer second-test")
        self.assertNotIn("second-test", json.dumps(nouveau))

    def test_repli_global_seulement_sans_affectation_et_avec_une_cave(self):
        a = self.cave("A")
        etagere = self.cave("Étagère", parent_id=a)
        global_ = self.appel("GET", "api/ha/climat", attendu=200)
        self.assertEqual(global_["temperature"]["entity_id"], "sensor.ancien")
        self.assertEqual(self.climat(a), global_)
        self.assertEqual(self.climat(etagere), global_)
        self.capteurs(a, humidite="sensor.hum_a")
        local = self.climat(a)
        self.assertIsNone(local["temperature"])
        self.assertEqual(local["humidite"]["entity_id"], "sensor.hum_a")
        self.assertEqual(self.climat(etagere), local)
        self.capteurs(etagere, "sensor.cave_b", attendu=400)
        self.assertEqual(self.climat(etagere), local)
        self.capteurs(a)
        self.assertEqual(self.climat(a), global_)

        b = self.cave("B")
        avant = list(self.requetes_ha)
        for identifiant in (a, b, etagere):
            self.assertEqual(self.climat(identifiant), {"configure": False, "temperature": None, "humidite": None})
        self.assertEqual(self.requetes_ha, avant)
        self.assertEqual(self.appel("GET", "api/ha/climat", attendu=200), global_)
        self.climat(999, attendu=404)
        self.capteurs(999, attendu=404)

    def test_affectation_invalide_ne_modifie_aucun_capteur(self):
        a = self.cave("A")
        affectation = self.capteurs(a, "sensor.cave_a", "sensor.hum_a")
        for invalide in ("switch.climat", "sensor.", "sensor.climat/../../", "sensor.climat\n", None, 1):
            with self.subTest(invalide=invalide):
                self.capteurs(a, "sensor.cave_b", invalide, attendu=400)
        detail = self.appel("GET", f"api/caves/{a}", attendu=200)
        self.assertEqual({cle: detail[cle] for cle in affectation}, affectation)
        self.assertEqual(self.requetes_ha, [])

    def test_sauvegarde_restaure_les_capteurs_et_refuse_les_affectations_invalides(self):
        a = self.cave("A")
        etagere = self.cave("Étagère", parent_id=a)
        affectation = self.capteurs(a, "sensor.cave_a", "sensor.hum_a")
        sauvegarde = self.appel("GET", "api/export.json", attendu=200)
        self.assertNotIn("premier-test", json.dumps(sauvegarde))
        cible = BaseTest()
        cible.setUp()
        self.addCleanup(cible.tearDown)
        cible.appel("POST", "api/import.json", sauvegarde, attendu=200)
        detail = cible.appel("GET", f"api/caves/{a}", attendu=200)
        self.assertEqual({cle: detail[cle] for cle in affectation}, affectation)

        for identifiant, invalide in ((a, "light.climat"), (etagere, "sensor.cave_b")):
            ligne = next(c for c in sauvegarde["caves"] if c["id"] == identifiant)
            original, ligne["capteur_temperature"] = ligne["capteur_temperature"], invalide
            cible.appel("POST", "api/import.json", sauvegarde, attendu=400)
            self.assertEqual(cible.appel("GET", f"api/caves/{a}", attendu=200), detail)
            ligne["capteur_temperature"] = original

        for ligne in sauvegarde["caves"]:
            for champ in affectation:
                del ligne[champ]
        cible.appel("POST", "api/import.json", sauvegarde, attendu=200)
        detail = cible.appel("GET", f"api/caves/{a}", attendu=200)
        self.assertTrue(all(detail[champ] == "" for champ in affectation))

    def test_migration_conserve_les_caves_existantes(self):
        ancien = Path(self.tmp.name) / "ancien.db"
        conn = sqlite3.connect(ancien)
        try:
            conn.executescript("""
                CREATE TABLE caves (id INTEGER PRIMARY KEY AUTOINCREMENT, nom TEXT NOT NULL,
                                    rangees INTEGER NOT NULL, colonnes INTEGER NOT NULL,
                                    description TEXT NOT NULL, created_at TEXT NOT NULL);
                INSERT INTO caves VALUES (7, 'Cave existante', 1, 2, '', '2025-01-01');
            """)
        finally:
            conn.close()
        for _ in range(2):
            db = Database(ancien)
            try:
                self.assertEqual(db.one("SELECT nom, capteur_temperature, capteur_humidite FROM caves WHERE id = 7"),
                                 {"nom": "Cave existante", "capteur_temperature": "", "capteur_humidite": ""})
            finally:
                db.close()
