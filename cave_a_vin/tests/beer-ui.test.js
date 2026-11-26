const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const staticPath = path.join(__dirname, '../app/static');
const source = readFileSync(path.join(staticPath, 'app.js'), 'utf8');

function app(lang = 'fr') {
  const context = vm.createContext({
    document: { readyState: 'loading', addEventListener() {}, querySelector: () => ({ addEventListener() {} }) },
    window: { addEventListener() {} }, navigator: { language: lang, userAgent: '' }, location: { hash: '' }, URLSearchParams,
  });
  const run = (code) => vm.runInContext(code, context);
  run(readFileSync(path.join(staticPath, 'i18n.js'), 'utf8'));
  // Load the real application without entering its initial route.
  assert.match(source, /\nroute\(\);\s*$/);
  run(source.replace(/\nroute\(\);\s*$/, ''));
  return { run, context };
}

test('a legacy reference is wine; only the explicit beer type selects beer', () => {
  const { run } = app();
  assert.equal(run('typeof estBiere === "function" && estBiere({ type_boisson: "biere" })'), true);
  assert.equal(run('estBiere({})'), false);
  assert.equal(run('estBiere({ type_boisson: "vin" })'), false);
});

test('beer submission preserves stock, placement and barcode fields and clears wine-only fields', () => {
  const { run } = app();
  assert.equal(run('typeof donneesBoisson'), 'function');
  const payload = run(`JSON.stringify(donneesBoisson({ type_boisson: 'biere', nom: 'Test IPA', domaine: 'Test Brewery',
    style_biere: 'IPA', date_limite: '2027-01-12', degre: '6.5', format: '33 cl',
    quantite: '4', cave_id: '2', rangee: '1', colonne: '8', code_barre: '0123456789012',
    millesime: '2020', garde_fin: '2030', garde_source: 'manuel', cepages: 'Merlot', couleur: 'rouge' }))`);
  assert.deepEqual(JSON.parse(payload), { type_boisson: 'biere', nom: 'Test IPA', domaine: 'Test Brewery',
    style_biere: 'IPA', date_limite: '2027-01-12', degre: '6.5', format: '33 cl', quantite: '4', cave_id: '2',
    rangee: '1', colonne: '8', code_barre: '0123456789012', appellation: '', cepages: '', millesime: '',
    garde_debut: '', garde_apogee: '', garde_fin: '', garde_source: '', couleur: 'autre' });
});

test('wine submission preserves existing wine fields and clears beer fields on conversion', () => {
  const { run } = app();
  assert.equal(run('typeof donneesBoisson'), 'function');
  const payload = run(`JSON.stringify(donneesBoisson({ type_boisson: 'vin', couleur: 'rouge', millesime: '2020',
    garde_source: 'manuel', garde_fin: '2030', date_limite: '2026-06-01', style_biere: 'Stout' }))`);
  assert.deepEqual(JSON.parse(payload), { type_boisson: 'vin', couleur: 'rouge', millesime: '2020',
    garde_source: 'manuel', garde_fin: '2030', style_biere: '', date_limite: '' });
});

function mainStub() {
  const nodes = new Map();
  return {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, {
        events: {}, closest() { return this; }, addEventListener(type, handler) { this.events[type] = handler; },
      });
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
  };
}

test('wishlist barcode prepares local or catalogue drafts without a stock write', async () => {
  const { run, context } = app();
  const calls = [];
  let response = { local: { nom: 'Cuvée', domaine: 'Domaine', millesime: 2021, type_boisson: 'vin' }, externe: { vin: { type_boisson: 'biere' } } };
  Object.assign(context, { code: '0123456789012', scan: async () => context.code,
    request: async (method, url) => { calls.push([method, url]); return response; } });
  const lire = () => run('scanner = scan; api = request; preparerEnvieParCodeBarres()');
  const local = await lire();
  assert.equal(local.nom, 'Cuvée');
  assert.equal(local.type_boisson, 'vin');
  assert.match(local.details, /Domaine · 2021 · 0123456789012/);
  response = { externe: { vin: { nom: 'IPA du catalogue', type_boisson: 'biere' } } };
  assert.equal((await lire()).type_boisson, 'biere');
  response = { externe: null, erreur: 'hors ligne' };
  assert.equal((await lire()).nom, '');
  assert.equal((await lire()).code, '0123456789012');
  context.code = null;
  assert.equal(await lire(), null);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(([method, url]) => method === 'GET' && url === 'scan/0123456789012'));
});

test('wishlist form saves only on confirmation and lets an unknown barcode keep its digits', async () => {
  const { run, context } = app();
  const main = mainStub();
  const form = main.querySelector('#ajout');
  const champs = { nom: { value: '', focus() { this.focused = true; } }, details: { value: 'À goûter' }, type_boisson: { value: '' } };
  Object.assign(form, { isConnected: true, elements: { namedItem: (name) => champs[name] } });
  main.querySelectorAll = () => [];
  const calls = [];
  Object.assign(context, { main, scan: async () => '0123456789012', reload: () => {},
    FormData: function () { return Object.entries(champs).map(([key, node]) => [key, node.value]); },
    request: async (method, url, data) => { calls.push([method, url, data]); return url === 'envies' ? [] : {}; } });
  await run('scanner = scan; api = request; route = reload; pageEnvies(main)');
  await main.querySelector('#envie-scan').onclick();
  assert.equal(calls.filter(([method]) => method === 'POST').length, 0);
  assert.equal(champs.nom.focused, true);
  assert.equal(champs.details.value, 'À goûter · 0123456789012');
  champs.nom.value = 'Bière locale';
  champs.type_boisson.value = 'biere';
  await form.onsubmit({ target: form, preventDefault() {} });
  const [method, endpoint, payload] = calls.at(-1);
  assert.equal(method, 'POST');
  assert.equal(endpoint, 'envies');
  assert.equal(payload.nom, 'Bière locale');
  assert.equal(payload.details, 'À goûter · 0123456789012');
  assert.equal(payload.type_boisson, 'biere');
});

test('scanning a different wishlist barcode replaces the whole earlier product draft', async () => {
  const { run, context } = app();
  const main = mainStub();
  const form = main.querySelector('#ajout');
  const champs = { nom: { value: '', focus() {} }, details: { value: '' }, type_boisson: { value: '' } };
  Object.assign(form, { isConnected: true, elements: { namedItem: (name) => champs[name] } });
  main.querySelectorAll = () => [];
  const codes = ['0123456789012', '0123456789013'];
  Object.assign(context, { main, scan: async () => codes.shift(), request: async (method, url) => {
    assert.equal(method, 'GET');
    if (url === 'envies') return [];
    return { local: url.endsWith('2') ? { nom: 'Cuvée', millesime: 2021, type_boisson: 'vin' }
      : { nom: 'IPA', type_boisson: 'biere' } };
  } });
  await run('scanner = scan; api = request; pageEnvies(main)');
  await main.querySelector('#envie-scan').onclick();
  assert.equal(champs.nom.value, 'Cuvée');
  await main.querySelector('#envie-scan').onclick();
  assert.deepEqual(Object.values(champs).map(c => c.value), ['IPA', '0123456789013', 'biere']);
});

test('assisted fields preserve the catalogue vintage only for wine and convert spirits volume', () => {
  const { run } = app();
  assert.equal(run('champsAjoutAssisté({}, { externe: { vin: { type_boisson: "vin", millesime: 2021 } } }).millesime'), 2021);
  assert.equal(run('champsAjoutAssisté({ type_boisson: "vin", millesime: 2019 }, { externe: { vin: { type_boisson: "vin", millesime: 2021 } } }).millesime'), 2019);
  assert.equal(run('champsAjoutAssisté({ type_boisson: "biere" }, { externe: { vin: { type_boisson: "vin", millesime: 2021 } } }).millesime'), undefined);
  for (const [format, ml] of [['70 cl', 700], ['0,7 L', 700], ['750 ml', 750], ['6 × 70 cl', undefined]]) {
    assert.equal(run(`champsAjoutAssisté({type_boisson: 'spiritueux', format: ${JSON.stringify(format)}}).contenance_ml`), ml);
  }
});

function collectionApp(lang) {
  const { run, context } = app(lang);
  const main = mainStub();
  const beer = { id: 1, nom: 'Test IPA', type_boisson: 'biere', domaine: 'Test Brewery', style_biere: '<IPA>',
    date_limite: '2027-01-12', degre: 6.5, format: '33 cl', stock: 2, couleur: 'autre', statut: 'inconnu',
    bouteilles: [], mouvements: [] };
  const wine = { id: 2, nom: 'Test Rouge', couleur: 'rouge', millesime: 2020, statut: 'a_boire', stock: 1 };
  const requests = [];
  Object.assign(context, { main, beer, wine, setTimeout: (fn) => fn(), clearTimeout() {} });
  context.request = async (method, endpoint) => {
    requests.push([method, endpoint]);
    if (endpoint === 'caves') return [];
    if (endpoint === 'vins/1') return beer;
    const params = new URLSearchParams(endpoint.split('?')[1]);
    return params.get('type_boisson') === 'biere' ? [beer] : [wine, beer];
  };
  run(`REF = { couleurs: { rouge: 'Rouge', autre: 'Autre' }, statuts: { a_boire: 'Prêt à boire', inconnu: 'Garde non renseignée' } };
    CAPACITES = {}; api = request; bouteilleSVG = () => '';`);
  return { run, main, requests };
}

test('collection type selector sends a beer filter without stale wine-only filters', async () => {
  const { run, main, requests } = collectionApp();
  run('filtresVins.couleur = "rouge"; filtresVins.statut = "a_boire"; filtresVins.q = "tess"');
  await run('pageVins(main)');
  assert.match(main.innerHTML, /<select name="type_boisson" aria-label="Type de boisson">/);
  assert.match(main.querySelector('#resultats').innerHTML, /Test Rouge 2020/);
  main.querySelector('.filtres').events.input({ target: { name: 'type_boisson', value: 'biere' } });
  await new Promise(setImmediate);
  const params = new URLSearchParams(requests.at(-1)[1].split('?')[1]);
  assert.equal(params.get('type_boisson'), 'biere');
  assert.equal(params.get('q'), 'tess');
  assert.equal(params.has('couleur'), false);
  assert.equal(params.has('statut'), false);
  assert.match(main.querySelector('#resultats').innerHTML, /Bière/);
  assert.match(main.querySelector('#resultats').innerHTML, /&lt;IPA&gt;/);
  assert.doesNotMatch(main.querySelector('#resultats').innerHTML, /Test Rouge/);
  assert.equal(main.querySelector('select[name=ddm]').hidden, false);
  main.querySelector('.filtres').events.input({ target: { name: 'ddm', value: 'proche' } });
  await new Promise(setImmediate);
  assert.equal(new URLSearchParams(requests.at(-1)[1].split('?')[1]).get('ddm'), 'proche');
  main.querySelector('.filtres').events.input({ target: { name: 'type_boisson', value: 'vin' } });
  await new Promise(setImmediate);
  assert.equal(main.querySelector('select[name=ddm]').hidden, true);
  assert.equal(new URLSearchParams(requests.at(-1)[1].split('?')[1]).has('ddm'), false);
});

test('history applies and resets server-side filters and refuses reversed dates', async () => {
  const { run, context } = app();
  const main = mainStub();
  const form = main.querySelector('#filtres-historique');
  form.fields = {};
  form.reset = () => { form.fields = {}; };
  const calls = [];
  Object.assign(context, { main, FormData: function (value) { return Object.entries(value.fields); },
    request: async (_, url) => { calls.push(Object.fromEntries(new URLSearchParams(url.split('?')[1]))); return []; } });
  await run('api = request; pageHistorique(main)');
  form.fields = { q: ' IPA ', du: '2026-11-01', au: '2026-11-26', type: 'sortie' };
  await form.onsubmit({ preventDefault() {} });
  assert.deepEqual(calls.at(-1), { limite: '1000', q: 'IPA', du: '2026-11-01', au: '2026-11-26', type: 'sortie' });
  form.fields.au = '2026-10-31';
  await form.onsubmit({ preventDefault() {} });
  assert.equal(calls.length, 2);
  assert.match(main.querySelector('#statut-historique').textContent, /date de début/);
  await main.querySelector('#reset-historique').onclick();
  assert.deepEqual(calls.at(-1), { limite: '1000' });
});

test('history CSV download uses the applied filters and not unsaved form edits', async () => {
  const { run, context } = app();
  const main = mainStub();
  const form = main.querySelector('#filtres-historique');
  form.fields = {};
  const calls = [], downloads = [];
  Object.assign(context, { main, FormData: function (value) { return Object.entries(value.fields); },
    request: async (_, url) => { calls.push(url); return url.startsWith('mouvements.csv?') ? 'csv' : []; },
    download: (csv, nom) => downloads.push([csv, nom]),
  });
  await run('api = request; telechargerCsv = download; pageHistorique(main)');
  form.fields = { q: 'IPA', type: 'sortie' };
  await form.onsubmit({ preventDefault() {} });
  form.fields.q = 'Pils';
  await main.querySelector('#csv-historique').onclick();
  assert.equal(calls.at(-1), 'mouvements.csv?limite=1000&q=IPA&type=sortie');
  assert.deepEqual(downloads, [['csv', 'tessvine-historique.csv']]);
});

test('beer details show brewery, style and best-before date without wine aging controls', async () => {
  const { run, main } = collectionApp();
  await run('pageVin(main, 1)');
  assert.match(main.innerHTML, /Test Brewery/);
  assert.match(main.innerHTML, /Style de bière.*&lt;IPA&gt;/);
  assert.match(main.innerHTML, /2027-01-12/);
  assert.doesNotMatch(main.innerHTML, /id="garde-ia"|Garde non renseignée/);
  for (const id of ['sortir', 'deplacer', 'entrer']) assert.equal(typeof main.querySelector(`#${id}`).onclick, 'function');
});

test('outgoing barcode scan routes a beer into the existing stock removal dialog', async () => {
  const { run, context } = app();
  const calls = [];
  context.scan = async () => '0123456789012';
  context.request = async (method, endpoint) => {
    calls.push([method, endpoint]);
    return { local: { id: 1, stock: 2, nom: 'Test IPA', type_boisson: 'biere' } };
  };
  context.sortie = (reference, bouteilleId) => calls.push([reference.type_boisson, reference.id, bouteilleId]);
  await run('scanner = scan; api = request; dialogueSortie = sortie; sortirParCodeBarres()');
  assert.deepEqual(calls, [['GET', 'scan/0123456789012'], ['biere', 1, null]]);
});

test('add hub includes a direct link to the beer form beside the original manual option', async () => {
  const { run, context } = app();
  Object.assign(context, { main: mainStub(), request: async () => ({ ia: { possible: false } }) });
  await run('api = request; pageAjouter(main)');
  assert.match(context.main.innerHTML, /href="#\/vins\/nouveau\?type_boisson=biere"[^>]*>.*Ajouter une bière/);
  assert.match(context.main.innerHTML, /href="#\/vins\/nouveau"[^>]*>.*Saisir à la main/);
});

test('preselected beer form uses the shared scanner and submits the scanned barcode', async () => {
  const { run, context } = app();
  const main = mainStub();
  const form = main.querySelector('#formulaire');
  const fields = ['type_boisson', 'format', 'nom', 'domaine', 'degre', 'garde_debut', 'garde_apogee', 'garde_fin', 'code_barre'];
  for (const name of fields) form[name] = main.querySelector(name);
  form.type_boisson.value = 'biere';
  form.nom.value = 'Test Beer';
  form.querySelector = (sel) => sel === '.choix-emplacements' ? null : main.querySelector(sel);
  form.querySelectorAll = () => [];
  const saved = [];
  Object.assign(context, { main, FormData: function () { return fields.map((name) => [name, form[name].value ?? '']); },
    request: async (method, endpoint, data) => {
      if (method === 'POST') { saved.push(data); return { id: 1 }; }
      return [];
    }, scan: async () => '0123456789012' });
  await run(`REF = { autocompletion: { domaines: [], appellations: [], regions: [], pays: [], cepages: [], fournisseurs: [], formats: [] },
    couleurs: { rouge: 'Rouge', autre: 'Autre' }, raisons_entree: { achat: 'Achat' } }; CAPACITES = {};
    api = request; scanner = scan; toast = () => {}; pageFormulaire(main, null, 'type_boisson=biere')`);
  assert.match(main.innerHTML, /<option value="biere" selected>Bière<\/option>/);
  assert.equal(form.format.value, '33 cl');
  assert.equal(main.querySelector('#titre-formulaire').textContent, 'Ajouter une bière');
  const scanButton = main.querySelector('#scanner-formulaire');
  assert.equal(typeof scanButton.onclick, 'function');
  await scanButton.onclick();
  await form.onsubmit({ preventDefault() {} });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].type_boisson, 'biere');
  assert.equal(saved[0].code_barre, '0123456789012');
  assert.equal(saved[0].format, '33 cl');
});

test('beer-specific form controls have French, English and Italian labels', () => {
  for (const [lang, labels] of Object.entries({
    fr: ['Type de boisson', 'Brasserie', 'Style de bière', 'À consommer de préférence avant le'],
    en: ['Drink type', 'Brewery', 'Beer style', 'Best before'],
    it: ['Tipo di bevanda', 'Birrificio', 'Stile di birra', 'Da consumarsi preferibilmente entro il'],
  })) {
    const { run } = app(lang);
    assert.equal(run(`JSON.stringify(['Type de boisson', 'Brasserie', 'Style de bière', 'À consommer de préférence avant le'].map(I18N.t))`), JSON.stringify(labels));
  }
});
