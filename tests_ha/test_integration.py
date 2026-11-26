"""Tests de l'intégration Home Assistant, contre une vraie instance de l'application."""

from datetime import date, timedelta
from unittest.mock import patch

from homeassistant import config_entries
from homeassistant.components.todo import DOMAIN as TODO_DOMAIN
from homeassistant.const import CONF_URL
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.service_info.hassio import HassioServiceInfo

from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.cave_a_vin.const import CONF_API_KEY, DOMAIN
from custom_components.cave_a_vin.config_flow import _normaliser


async def _installer(hass: HomeAssistant, url: str) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN, title="Cave à vin", unique_id=url, data={CONF_URL: url, CONF_API_KEY: ""})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def _etat(hass: HomeAssistant, cle: str):
    reg = er.async_get(hass)
    entity_id = next(e.entity_id for e in reg.entities.values() if e.unique_id.endswith("_" + cle))
    return hass.states.get(entity_id)


def test_adresse_courte_et_proxy():
    assert _normaliser("local-cave-a-vin") == "http://local-cave-a-vin:8099"
    assert _normaliser("[fd00::1]") == "http://[fd00::1]:8099"
    assert _normaliser("https://tessvine.example/cave/") == "https://tessvine.example/cave"


async def test_ajout_manuel(hass: HomeAssistant, cave_url: str) -> None:
    res = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_USER})
    assert res["type"] is FlowResultType.FORM
    for adresse in ("", "http://", "https://", "ftp://example.test", "http://cave:abc", "http://a b", "http://user:pass@cave:8099"):
        res = await hass.config_entries.flow.async_configure(res["flow_id"], {CONF_URL: adresse})
        assert res["errors"] == {CONF_URL: "invalid_url"}
    res = await hass.config_entries.flow.async_configure(res["flow_id"], {CONF_URL: "http://127.0.0.1:1"})
    assert res["errors"] == {"base": "cannot_connect"}
    res = await hass.config_entries.flow.async_configure(res["flow_id"], {CONF_URL: cave_url.replace("http://", "")})
    assert res["type"] is FlowResultType.CREATE_ENTRY
    assert res["data"][CONF_URL] == cave_url
    await hass.async_block_till_done()


async def test_adresse_du_module_trouvee(hass: HomeAssistant, cave_url: str) -> None:
    # l'adresse du module est pré-remplie, et rattrape une adresse de Home Assistant tapée par erreur
    with patch("custom_components.cave_a_vin.config_flow.adresses_module", return_value=[cave_url]):
        res = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_USER})
        defaut = next(c for c in res["data_schema"].schema if str(c) == CONF_URL).default()
        assert defaut == cave_url
        res = await hass.config_entries.flow.async_configure(res["flow_id"], {CONF_URL: "http://127.0.0.1:1"})
    assert res["type"] is FlowResultType.CREATE_ENTRY
    assert res["data"][CONF_URL] == cave_url
    await hass.async_block_till_done()


async def test_decouverte_par_le_module(hass: HomeAssistant, cave_url: str) -> None:
    hote, port = cave_url.removeprefix("http://").split(":")
    info = HassioServiceInfo(config={"host": hote, "port": int(port), "api_key": ""}, name="Cave à vin",
                             slug="cave_a_vin", uuid="1234")
    res = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_HASSIO}, data=info)
    assert res["step_id"] == "hassio_confirm"
    res = await hass.config_entries.flow.async_configure(res["flow_id"], {})
    assert res["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()


async def test_capteurs_actions_et_envies(hass: HomeAssistant, cave_url: str) -> None:
    await _installer(hass, cave_url)
    assert _etat(hass, "bouteilles").state == "5"
    assert _etat(hass, "bieres").state == "0"
    assert _etat(hass, "valeur").state == "130.0"
    assert _etat(hass, "references").state == "2"
    assert _etat(hass, "rangement_1").state == "3"
    assert _etat(hass, "rangement_1").attributes["places_libres"] == 17
    assert _etat(hass, "rangement_aucun").state == "2"
    assert _etat(hass, "bouteilles").attributes["par_couleur"] == {"Rouge": 3, "Blanc": 2}

    rep = await hass.services.async_call(DOMAIN, "rechercher_vin", {"recherche": "chablis"},
                                         blocking=True, return_response=True)
    vin_id = rep["vins"][0]["vin_id"]
    rep = await hass.services.async_call(DOMAIN, "sortir_bouteille",
                                         {"vin_id": vin_id, "note": 4, "commentaire": "Iodé"},
                                         blocking=True, return_response=True)
    assert rep["bouteilles"] == 1
    await hass.async_block_till_done()
    assert _etat(hass, "bouteilles").state == "4"
    assert _etat(hass, "dernier_mouvement").state == "−1 Chablis"
    assert _etat(hass, "dernier_mouvement").attributes["note"] == 4

    rep = await hass.services.async_call(DOMAIN, "suggerer_vin", {"plat": "fruits_de_mer"},
                                         blocking=True, return_response=True)
    assert [s["nom"] for s in rep["suggestions"]] == ["Chablis"]

    await hass.services.async_call(DOMAIN, "ajouter_bouteilles", {"vin_id": vin_id, "quantite": 6}, blocking=True)
    await hass.async_block_till_done()
    assert _etat(hass, "bouteilles").state == "10"

    envies = _etat(hass, "envies")
    assert envies.state == "1"
    await hass.services.async_call(TODO_DOMAIN, "add_item", {"item": "Vin jaune"},
                                   target={"entity_id": envies.entity_id}, blocking=True)
    await hass.services.async_call(TODO_DOMAIN, "update_item", {"item": "Meursault", "status": "completed"},
                                   target={"entity_id": envies.entity_id}, blocking=True)
    await hass.async_block_till_done()
    assert _etat(hass, "envies").state == "1"  # « Vin jaune » à faire, « Meursault » fait
    rep = await hass.services.async_call(TODO_DOMAIN, "get_items", {}, target={"entity_id": envies.entity_id},
                                         blocking=True, return_response=True)
    assert sorted(i["summary"] for i in rep[envies.entity_id]["items"]) == ["Meursault", "Vin jaune"]


async def test_dechargement(hass: HomeAssistant, cave_url: str) -> None:
    entry = await _installer(hass, cave_url)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


async def test_recherche_du_module(hass: HomeAssistant) -> None:
    # vraie fonction (pas de remplacement) : sans superviseur, rien n'est trouvé ; avec, l'identifiant devient l'adresse
    from custom_components.cave_a_vin.config_flow import adresses_module
    assert adresses_module(hass) == []
    with patch("homeassistant.helpers.hassio.is_hassio", return_value=True), \
         patch("homeassistant.components.hassio.get_addons_info",
               return_value={"a38a0593_cave_a_vin": {}, "core_mosquitto": {}}):
        assert adresses_module(hass) == ["http://a38a0593-cave-a-vin:8099"]


async def test_stock_biere_distinct(hass: HomeAssistant, cave_url: str) -> None:
    entry = await _installer(hass, cave_url)
    session = async_get_clientsession(hass)
    donnees = {"nom": "IPA de test", "type_boisson": "biere", "style_biere": "IPA", "quantite": 3,
               "date_limite": "2000-01-01"}
    async with session.post(f"{cave_url}/api/vins", json=donnees) as reponse:
        assert reponse.status == 201
        biere = await reponse.json()
    await entry.runtime_data.async_refresh()
    await hass.async_block_till_done()
    assert _etat(hass, "bieres").state == "3"
    assert _etat(hass, "bieres_ddm_proche").state == "0"
    assert _etat(hass, "bieres_ddm_depassee").state == "3"
    assert _etat(hass, "bouteilles").state == "8"
    await hass.services.async_call(DOMAIN, "sortir_bouteille", {"vin_id": biere["id"]}, blocking=True)
    await hass.async_block_till_done()
    assert _etat(hass, "bieres").state == "2"
    assert _etat(hass, "bieres_ddm_depassee").state == "2"
    assert _etat(hass, "bouteilles").state == "7"
    ddm = (date.today() + timedelta(days=7)).isoformat()
    async with session.put(f"{cave_url}/api/vins/{biere['id']}", json={"date_limite": ddm}) as reponse:
        assert reponse.status == 200
    await entry.runtime_data.async_refresh()
    await hass.async_block_till_done()
    assert _etat(hass, "bieres_ddm_proche").state == "2"
    assert _etat(hass, "bieres_ddm_depassee").state == "0"
    assert _etat(hass, "bouteilles").state == "7"
