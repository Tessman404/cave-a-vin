"""Type suggéré sans défaut implicite et conservation dans les envies."""

from app import ia, scan
from test_api import BaseTest


class TestTypeBoissonScan(BaseTest):
    def test_catalogue(self):
        for tags, attendu in ((["en:beers", "en:india-pale-ales"], "biere"),
                              (["en:hard-liquors"], "spiritueux"), (["en:whisky"], "spiritueux"),
                              (["en:red-wines"], "vin"),
                              (["en:wine-vinegars"], None), (["en:alcoholic-beverages"], None),
                              (["en:beers", "en:spirits"], None)):
            with self.subTest(tags=tags):
                v = scan.depuis_off({"categories_tags": tags, "product_name": "Produit 2020"}, "0123456789012")["vin"]
                self.assertEqual(v.get("type_boisson"), attendu)
                if attendu != "vin":
                    self.assertNotIn("millesime", v)
                    self.assertEqual(v["nom"], "Produit 2020")

    def test_ia_confirme_uniquement_un_type_valide(self):
        self.assertIn("type_boisson", ia.structure_etiquette("EUR"))
        v = ia._nettoyer({"type_boisson": "spiritueux", "degre": 43, "millesime": 2020, "couleur": "rouge"})
        self.assertEqual(v, {"type_boisson": "spiritueux", "degre": 43.0})
        self.assertNotIn("type_boisson", ia._nettoyer({"type_boisson": "cidre"}))

    def test_envie_et_sauvegarde(self):
        ancienne = self.appel("POST", "api/envies", {"nom": "Ancienne"}, attendu=201)
        self.assertIsNone(ancienne["type_boisson"])
        biere = self.appel("POST", "api/envies", {"nom": "IPA", "type_boisson": "biere"}, attendu=201)
        uri = f"api/envies/{biere['id']}"
        self.assertEqual(self.appel("PUT", uri, {"fait": True}, attendu=200)["type_boisson"], "biere")
        self.appel("PUT", uri, {"type_boisson": "cidre"}, attendu=400)
        backup = self.appel("GET", "api/export.json", attendu=200)
        self.appel("POST", "api/import.json", backup, attendu=200)
        self.assertEqual(next(e for e in self.appel("GET", "api/envies", attendu=200) if e["nom"] == "IPA")["type_boisson"], "biere")
