"""Capteurs de spiritueux et compatibilité du résumé Home Assistant."""

from homeassistant.components.sensor import DOMAIN as SENSOR_DOMAIN, SensorStateClass
from homeassistant.const import (
    ATTR_FRIENDLY_NAME,
    ATTR_UNIT_OF_MEASUREMENT,
    CONF_URL,
    STATE_UNKNOWN,
    UnitOfVolume,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.cave_a_vin.const import CONF_API_KEY, DOMAIN

COMPTEURS = {
    "spiritueux": ("Spirits in stock", "bottles", SensorStateClass.MEASUREMENT),
    "spiritueux_ouverts": ("Open spirit bottles", "bottles", SensorStateClass.MEASUREMENT),
    "spiritueux_volume_servi_ml": ("Total spirits served", UnitOfVolume.MILLILITERS, SensorStateClass.TOTAL),
}


def _etat(hass: HomeAssistant, entry: MockConfigEntry, cle: str) -> State:
    entity_id = er.async_get(hass).async_get_entity_id(SENSOR_DOMAIN, DOMAIN, f"{entry.entry_id}_{cle}")
    assert entity_id is not None, f"Capteur non enregistré : {cle}"
    etat = hass.states.get(entity_id)
    assert etat is not None
    return etat


async def _installer(hass: HomeAssistant, cave_url: str) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN, title="Tessvine", unique_id=cave_url,
                            data={CONF_URL: cave_url, CONF_API_KEY: ""})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_capteurs_spiritueux_depuis_resume(hass: HomeAssistant, cave_url: str, monkeypatch) -> None:
    async with async_get_clientsession(hass).get(f"{cave_url}/api/ha/resume") as reponse:
        reponse.raise_for_status()
        resume = await reponse.json()
    # Simule un ancien add-on, même lorsque le fixture utilise le serveur à jour.
    for cle in COMPTEURS:
        resume.pop(cle, None)

    async def lire_resume(_api):
        return resume.copy()

    monkeypatch.setattr("custom_components.cave_a_vin.api.CaveApi.resume", lire_resume)
    entry = await _installer(hass, cave_url)

    anciens_ids = {}
    for cle, (nom, unite, classe) in COMPTEURS.items():
        etat = _etat(hass, entry, cle)
        anciens_ids[cle] = etat.entity_id
        assert etat.state == STATE_UNKNOWN
        assert etat.attributes[ATTR_FRIENDLY_NAME] == f"Tessvine {nom}"
        assert etat.attributes[ATTR_UNIT_OF_MEASUREMENT] == unite
        assert etat.attributes["state_class"] == classe
    assert _etat(hass, entry, "bouteilles").state == "5"
    assert _etat(hass, entry, "bieres").state == "0"

    for valeurs in (
        {"spiritueux": 4, "spiritueux_ouverts": 2, "spiritueux_volume_servi_ml": 125},
        {"spiritueux": 0, "spiritueux_ouverts": 0, "spiritueux_volume_servi_ml": 175},
    ):
        resume.update(valeurs)
        await entry.runtime_data.async_refresh()
        await hass.async_block_till_done()
        for cle, valeur in valeurs.items():
            etat = _etat(hass, entry, cle)
            assert etat.entity_id == anciens_ids[cle]
            assert etat.state == str(valeur)
        assert _etat(hass, entry, "bouteilles").state == "5"
        assert _etat(hass, entry, "bieres").state == "0"


async def test_service_spiritueux_depuis_add_on(hass: HomeAssistant, cave_url: str) -> None:
    entry = await _installer(hass, cave_url)
    session = async_get_clientsession(hass)

    async def verifier(stock: str, ouverts: str, volume: str) -> None:
        await entry.runtime_data.async_refresh()
        await hass.async_block_till_done()
        assert _etat(hass, entry, "spiritueux").state == stock
        assert _etat(hass, entry, "spiritueux_ouverts").state == ouverts
        assert _etat(hass, entry, "spiritueux_volume_servi_ml").state == volume
        assert _etat(hass, entry, "bieres").state == "0"

    donnees = {"nom": "Rhum de test", "type_boisson": "spiritueux", "categorie_spiritueux": "Rhum",
               "contenance_ml": 700, "quantite": 2}
    async with session.post(f"{cave_url}/api/vins", json=donnees) as reponse:
        assert reponse.status == 201
        spiritueux = await reponse.json()
    await verifier("2", "0", "0")
    bouteilles = _etat(hass, entry, "bouteilles").state

    bouteille_url = f"{cave_url}/api/bouteilles/{spiritueux['bouteilles'][0]['id']}"
    async with session.post(f"{bouteille_url}/ouvrir", json={}) as reponse:
        assert reponse.status == 200
    await verifier("2", "1", "0")

    for volume, total in ((30, "30"), (45, "75")):
        async with session.post(f"{bouteille_url}/servir", json={"volume_ml": volume}) as reponse:
            assert reponse.status == 200
        await verifier("2", "1", total)
        assert _etat(hass, entry, "bouteilles").state == bouteilles
