"""Accords mets-vins pour un plat tapé librement : par l'IA de Home Assistant, et sans IA (mots-clés)."""
import unittest
from unittest import mock

from test_api import BaseTest

from app import cave, ia, server


class TestAccordsLibres(BaseTest):
    def creer_vin(self, **champs):
        annee = cave.annee_courante()
        data = {"nom": "Château Test", "couleur": "rouge", "region": "Bordeaux", "garde_debut": annee - 5,
                "garde_apogee": annee - 1, "garde_fin": annee + 8, "prix_achat": 20, "quantite": 2}
        data.update(champs)
        return self.appel("POST", "api/vins", data, attendu=201)

    def creer_cave_test(self):
        annee = cave.annee_courante()
        self.madiran = self.creer_vin(nom="Madiran", appellation="Madiran", cepages="Tannat",
                                      accords="Magret, confit de canard, cassoulet")
        self.pinot = self.creer_vin(nom="Pinot d'Alsace", appellation="Alsace", region="Alsace", cepages="Pinot noir",
                                    accords="Volaille, plats aux cerises, charcuterie")
        self.chablis = self.creer_vin(nom="Chablis", couleur="blanc", region="Bourgogne", appellation="Chablis",
                                      accords="Huîtres, poisson grillé")
        self.jeune = self.creer_vin(nom="Trop jeune", garde_debut=annee + 5, garde_fin=annee + 20, accords="Canard")

    # -------------------------------------------------------------- sans IA
    def test_mots_cles_plat_connu_et_accords_de_la_fiche(self):
        self.creer_cave_test()
        res = self.appel("GET", "api/suggestion?texte=Magret%20aux%20cerises", attendu=200)
        noms = [s["vin"]["nom"] for s in res]
        self.assertEqual(set(noms[:2]), {"Madiran", "Pinot d'Alsace"})
        self.assertNotIn("Trop jeune", noms)
        self.assertNotIn("Chablis", noms)
        self.assertTrue(all(s["source"] == "mots" for s in res))
        pinot = next(s for s in res if s["vin"]["nom"] == "Pinot d'Alsace")
        self.assertIn("conseillé avec : cerise", pinot["raisons"])
        self.assertIn("emplacements", res[0]["vin"])

    def test_mots_cles_plat_inconnu(self):
        self.creer_cave_test()
        self.assertEqual(self.appel("GET", "api/suggestion?texte=tajine%20marocain", attendu=200), [])

    def test_mots_du_plat(self):
        self.assertEqual(cave._mots_du_plat("raclette avec pommes de terre et cerises"),
                         ["raclette", "pomme", "terre", "cerise"])

    # -------------------------------------------------------------- avec l'IA
    def test_ia_choisit_parmi_les_vins_de_la_cave(self):
        self.creer_cave_test()
        vus = {}

        def fausse_ia(reglages, plat, vins, nombre=5, timeout=60):
            vus["plat"], vus["ids"] = plat, [v["id"] for v in vins]
            return [(self.pinot["id"], "Le fruit du pinot répond aux cerises"), (self.madiran["id"], "Le tannat tient le gras")]

        with mock.patch.object(server.ia, "etat", return_value={"possible": True}), \
             mock.patch.object(server.ia, "accords_libres", fausse_ia):
            res = self.appel("GET", "api/suggestion?texte=magret%20aux%20cerises", attendu=200)
        self.assertEqual(vus["plat"], "magret aux cerises")
        self.assertNotIn(self.jeune["id"], vus["ids"])  # un vin trop jeune n'est jamais proposé à l'IA
        self.assertEqual([s["vin"]["nom"] for s in res], ["Pinot d'Alsace", "Madiran"])
        self.assertEqual([s["rang"] for s in res], [1, 2])
        self.assertEqual(res[0]["source"], "ia")
        self.assertEqual(res[0]["raisons"][0], "Le fruit du pinot répond aux cerises")

    def test_ia_en_echec_repli_sur_les_mots_cles(self):
        self.creer_cave_test()
        with mock.patch.object(server.ia, "etat", return_value={"possible": True}), \
             mock.patch.object(server.ia, "accords_libres", side_effect=ia.IAErreur("Home Assistant injoignable")):
            res = self.appel("GET", "api/suggestion?texte=magret", attendu=200)
        self.assertEqual(res[0]["vin"]["nom"], "Madiran")
        self.assertEqual(res[0]["source"], "mots")

    def test_repli_signale_a_l_interface(self):
        self.creer_cave_test()
        quota = ia.IAErreur("L'IA de Home Assistant a refusé la demande (500) : {\"code\": 429, \"message\": \"quota\"}")
        with mock.patch.object(server.ia, "etat", return_value={"possible": True}), \
             mock.patch.object(server.ia, "accords_libres", side_effect=quota):
            rep = self.appel("GET", "api/suggestion?texte=tajine&details=1", attendu=200)
        self.assertEqual(rep, {"suggestions": [], "repli": "quota de l'IA dépassé, réessayez plus tard"})
        with mock.patch.object(server.ia, "etat", return_value={"possible": False, "raison": "IA désactivée dans les réglages"}):
            rep = self.appel("GET", "api/suggestion?texte=magret&details=1", attendu=200)
        self.assertEqual(rep["repli"], "IA désactivée dans les réglages")
        self.assertEqual(rep["suggestions"][0]["vin"]["nom"], "Madiran")
        with mock.patch.object(server.ia, "etat", return_value={"possible": True}), \
             mock.patch.object(server.ia, "accords_libres", return_value=[(self.madiran["id"], "Tannat et gras")]):
            rep = self.appel("GET", "api/suggestion?texte=magret&details=1", attendu=200)
        self.assertIsNone(rep["repli"])

    def test_filtre_de_maturite(self):
        self.creer_cave_test()
        annee = cave.annee_courante()
        self.creer_vin(nom="Vieux Cahors", appellation="Cahors", accords="Magret", garde_debut=annee - 15,
                       garde_apogee=annee - 8, garde_fin=annee - 1)
        statuts = {s["vin"]["nom"]: s["vin"]["statut"] for s in self.appel("GET", "api/suggestion?texte=magret", attendu=200)}
        self.assertIn("Vieux Cahors", statuts)
        filtre = ",".join(v for v in statuts.values() if v != statuts["Vieux Cahors"])
        noms = [s["vin"]["nom"] for s in self.appel("GET", f"api/suggestion?texte=magret&statut={filtre}", attendu=200)]
        self.assertNotIn("Vieux Cahors", noms)
        self.assertIn("Madiran", noms)
        noms = [s["vin"]["nom"] for s in self.appel("GET", f"api/suggestion?plat=canard&statut={statuts['Vieux Cahors']}", attendu=200)]
        self.assertEqual(noms, ["Vieux Cahors"])

    def test_le_plat_de_la_liste_marche_toujours(self):
        self.creer_cave_test()
        noms = [s["vin"]["nom"] for s in self.appel("GET", "api/suggestion?plat=fruits_de_mer", attendu=200)]
        self.assertEqual(noms, ["Chablis"])


class TestReponseIA(unittest.TestCase):
    VINS = [{"id": 3, "nom": "Madiran", "millesime": 2018, "couleur_label": "Rouge", "statut_label": "À boire",
             "accords": "Magret"},
            {"id": 7, "nom": "Chablis", "couleur_label": "Blanc", "statut_label": "Apogée"}]

    def demander(self, reponse):
        with mock.patch.object(ia, "etat", return_value={"possible": True}), \
             mock.patch.object(ia, "_appeler", return_value=reponse) as appel:
            choix = ia.accords_libres({}, "  magret   aux cerises ", self.VINS)
        return choix, appel.call_args[0][1]

    def test_numeros_inventes_ou_en_double_ecartes(self):
        choix, corps = self.demander({"vin_1": 3, "raison_1": "Tannat et gras", "vin_2": "42", "raison_2": "inventé",
                                      "vin_3": "7.0", "raison_3": "Fraîcheur", "vin_4": 3, "raison_4": "doublon",
                                      "vin_5": None})
        self.assertEqual(choix, [(3, "Tannat et gras"), (7, "Fraîcheur")])
        self.assertIn("« magret aux cerises »", corps["instructions"])
        self.assertIn("3. Madiran 2018 · Rouge · maturité : À boire · accords conseillés : Magret", corps["instructions"])
        self.assertTrue(corps["structure"]["vin_1"]["required"])
        self.assertFalse(corps["structure"]["vin_2"]["required"])

    def test_aucun_vin_valable(self):
        with self.assertRaises(ia.IAErreur):
            self.demander({"vin_1": 99, "raison_1": "?"})

    def test_ia_indisponible(self):
        with mock.patch.object(ia, "etat", return_value={"possible": False, "raison": "IA désactivée dans les réglages"}):
            with self.assertRaises(ia.IAErreur):
                ia.accords_libres({}, "magret", self.VINS)


if __name__ == "__main__":
    unittest.main()
