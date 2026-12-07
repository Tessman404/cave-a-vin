const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const staticPath = path.join(__dirname, '../app/static');

function node() {
  const nodes = new Map();
  return {
    events: {}, querySelectorAll: () => [],
    addEventListener(type, handler) { this.events[type] = handler; },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, node());
      return nodes.get(selector);
    },
  };
}

function app(request, lang = 'fr') {
  const main = node(), messages = [];
  const context = vm.createContext({ main, request, messages, URLSearchParams,
    document: { readyState: 'loading', addEventListener() {}, querySelector: main.querySelector },
    window: { addEventListener() {} }, navigator: { language: lang, userAgent: '' },
    location: { hash: '' }, setTimeout: (fn) => fn(), clearTimeout() {},
  });
  const run = (code) => vm.runInContext(code, context);
  run(readFileSync(path.join(staticPath, 'i18n.js'), 'utf8'));
  const source = readFileSync(path.join(staticPath, 'app.js'), 'utf8');
  assert.match(source, /\nroute\(\);\s*$/);
  run(source.replace(/\nroute\(\);\s*$/, ''));
  run(`api = request; toast = (...args) => messages.push(args); bouteilleSVG = () => '';
    REF = { couleurs: { autre: 'Autre' }, raisons_entree: { achat: 'Achat' }, raisons_sortie: { bue: 'Bue' }, statuts: { inconnu: 'Garde non renseignée' },
      autocompletion: { domaines: [], appellations: [], regions: [], pays: [], cepages: [], fournisseurs: [], formats: [] } };
    CAPACITES = {};`);
  return { run, main, messages, context };
}

test('the manual spirits form submits a positive integer capacity without wine or beer metadata', async () => {
  const saved = [];
  const { main, run, context, messages } = app(async (method, endpoint, body) => {
    if (method === 'POST') { saved.push(JSON.parse(JSON.stringify(body))); return { id: 4 }; }
    return [];
  });
  const form = main.querySelector('#formulaire');
  const values = { type_boisson: 'spiritueux', nom: 'Tourbe', domaine: 'Islay', degre: '46', pays: 'Écosse',
    categorie_spiritueux: ' Whisky ', contenance_ml: '700', quantite: '2', code_barre: '0123456789012',
    couleur: 'rouge', millesime: '2020', style_biere: 'IPA', date_limite: '2027-04-12' };
  for (const name of [...Object.keys(values), 'format', 'garde_debut', 'garde_apogee', 'garde_fin']) {
    form[name] = { value: values[name] ?? '', addEventListener() {} };
  }
  form.querySelector = (sel) => sel === '.choix-emplacements' ? null : main.querySelector(sel);
  context.FormData = function () { return Object.entries(values); };
  await run(`pageFormulaire(main, null, 'type_boisson=spiritueux')`);
  assert.match(main.innerHTML, /<option value="spiritueux" selected>Spiritueux<\/option>/);
  assert.match(main.innerHTML, /name="contenance_ml"[^>]*type="number"[^>]*min="1"/);
  assert.equal(main.querySelector('#libelle-domaine').textContent, 'Distillerie');
  assert.equal(form.degre.max, '100');
  for (const invalid of ['', '0', '3.5']) {
    values.contenance_ml = invalid;
    await form.onsubmit({ preventDefault() {} });
  }
  assert.equal(saved.length, 0);
  assert.equal(messages.length, 3);
  values.contenance_ml = '700';
  await form.onsubmit({ preventDefault() {} });
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0], { ...values, couleur: 'autre', millesime: '', appellation: '',
    cepages: '', garde_debut: '', garde_apogee: '', garde_fin: '', garde_source: '', style_biere: '', date_limite: '',
    categorie_spiritueux: 'Whisky', contenance_ml: 700, favori: false });
});

test('the spirits collection excludes stale DDM and wine filters', async () => {
  const requests = [];
  const { main, run } = app(async (_, endpoint) => {
    requests.push(endpoint);
    return endpoint === 'caves' ? [] : [{ id: 4, nom: 'Tourbe', type_boisson: 'spiritueux', domaine: 'Islay',
      categorie_spiritueux: '<Whisky>', pays: 'Écosse', stock: 2, statut: 'inconnu' }];
  });
  await run(`filtresVins = { ...filtresVins, q: 'Tourbe', type_boisson: 'spiritueux',
    couleur: 'rouge', statut: 'urgent', ddm: 'proche', millesime: '2020', tri: 'garde' }; pageVins(main)`);
  const params = Object.fromEntries(new URLSearchParams(requests.at(-1).split('?')[1]));
  assert.deepEqual(params, { q: 'Tourbe', type_boisson: 'spiritueux', stock: '1', tri: 'nom' });
  assert.match(main.innerHTML, /<option value="spiritueux" selected>Spiritueux<\/option>/);
  for (const id of ['select[name=statut]', 'select[name=ddm]', '#puces-couleur']) assert.equal(main.querySelector(id).hidden, true);
  const html = main.querySelector('#resultats').innerHTML;
  assert.match(html, /Islay/);
  assert.match(html, /&lt;Whisky&gt; · Écosse/);
  assert.match(html, /Spiritueux/);
  assert.doesNotMatch(html, /Garde non renseignée/);
});

test('a spirits detail opens and serves individual bottles without taking them out of stock', async () => {
  const spirit = { id: 4, nom: 'Tourbe', type_boisson: 'spiritueux', domaine: 'Islay', categorie_spiritueux: '<Whisky>',
    pays: 'Écosse', degre: 46, contenance_ml: 700, stock: 3, garde_fin: 2030, mouvements: [], bouteilles: [
      { id: 41, date_ouverture: null, volume_restant_ml: null },
      { id: 42, date_ouverture: '2026-11-25', volume_restant_ml: 30 },
      { id: 43, date_ouverture: '2026-11-22', volume_restant_ml: 0 },
    ] };
  const writes = [], dialogs = [], exits = [];
  let refreshes = 0;
  const { main, run, context } = app(async (method, endpoint, body) => {
    if (method === 'GET') return spirit;
    writes.push([method, endpoint, JSON.parse(JSON.stringify(body))]);
  });
  Object.assign(context, { record: (html, config) => dialogs.push({ html, ...config }),
    trackExit: () => exits.push(true), refresh: () => { refreshes++; } });
  await run('dialogue = record; dialogueSortie = trackExit; route = refresh; pageVin(main, 4)');
  for (const label of ['Distillerie', '&lt;Whisky&gt;', '700 ml', '46 %', '2026-11-25', '30 ml', '0 ml']) assert.ok(main.innerHTML.includes(label), label);
  assert.doesNotMatch(main.innerHTML, /id="garde-ia"|Fenêtre de dégustation/);
  assert.match(main.innerHTML, /data-ouvrir="41"[^>]*>Ouvrir/);
  assert.match(main.innerHTML, /data-servir="42"[^>]*>Servir/);
  assert.doesNotMatch(main.innerHTML, /data-servir="(?:41|43)"/);
  assert.deepEqual(writes, []);
  const service = main.querySelector('#suivi-spiritueux');
  const click = (dataset) => service.events.click({ target: { closest: () => ({ dataset, disabled: false }) } });
  await click({ ouvrir: '41' });
  assert.deepEqual(writes, [['POST', 'bouteilles/41/ouvrir', {}]]);
  await click({ servir: '42' });
  assert.equal(writes.length, 1);
  assert.match(dialogs[0].html, /name="volume_ml"[^>]*max="30"/);
  for (const volume_ml of ['', '0', '1.5', '31']) await assert.rejects(dialogs[0].onSubmit({ volume_ml }));
  assert.equal(writes.length, 1);
  await dialogs[0].onSubmit({ volume_ml: '30' });
  assert.deepEqual(writes[1], ['POST', 'bouteilles/42/servir', { volume_ml: 30 }]);
  assert.equal(refreshes, 2);
  assert.deepEqual(exits, []);
  assert.equal(writes.length, 2);
});

test('removing an empty unplaced spirit bottle targets its ID, not the newer sealed bottle', async () => {
  const spirit = { id: 4, nom: 'Tourbe', type_boisson: 'spiritueux', contenance_ml: 700, stock: 2, note_perso: '',
    mouvements: [], bouteilles: [{ id: 41, date_ouverture: '2026-11-25', volume_restant_ml: 0, cave_id: null },
      { id: 42, date_ouverture: null, volume_restant_ml: null, cave_id: null }] };
  const writes = [], dialogs = [];
  const { main, run, context } = app(async (method, endpoint, body) => {
    if (method === 'GET') return spirit;
    writes.push([method, endpoint, JSON.parse(JSON.stringify(body))]);
    return {};
  });
  context.record = (html, config) => { dialogs.push({ html, ...config }); return node(); };
  await run('dialogue = record; activerEtoiles = () => {}; route = () => {}; pageVin(main, 4)');
  assert.match(main.innerHTML, /data-sortir="41"[^>]*>Sortir/);
  assert.match(main.innerHTML, /data-sortir="42"[^>]*>Sortir/);
  assert.doesNotMatch(main.innerHTML, /id="(?:sortir|moins)"/);
  const service = main.querySelector('#suivi-spiritueux');
  await service.events.click({ target: { closest: () => ({ dataset: { sortir: '41' }, disabled: false }) } });
  assert.deepEqual(writes, []);
  assert.doesNotMatch(dialogs[0].html, /name="quantite"/);
  await dialogs[0].onSubmit({ raison: 'bue' });
  assert.deepEqual(writes, [['POST', 'vins/4/sortie', { raison: 'bue', bouteille_id: 41 }]]);
});

test('a known barcode in the Collection offers explicit choices without mutating stock', async () => {
  const requests = [], dialogs = [], entries = [], exits = [];
  const local = { id: 4, nom: '<Tourbe>', type_boisson: 'spiritueux', stock: 1 };
  const { main, context, run } = app(async (method, endpoint) => {
    requests.push([method, endpoint]);
    return endpoint.startsWith('scan/') ? { local } : [];
  });
  const dialog = node();
  dialog.close = () => {};
  Object.assign(context, { scan: async () => '0123456789012', record: (html) => { dialogs.push(html); return dialog; },
    entry: (v) => entries.push(v.id), exit: (v) => exits.push(v.id) });
  await run('scanner = scan; dialogue = record; dialogueEntree = entry; dialogueSortie = exit; pageVins(main)');
  await main.querySelector('#scan-reference').onclick?.();
  assert.deepEqual(requests.at(-1), ['GET', 'scan/0123456789012']);
  assert.match(dialogs[0], /&lt;Tourbe&gt;/);
  assert.match(dialogs[0], /href="#\/vins\/4"/);
  assert.deepEqual([entries, exits], [[], []]);
  await dialog.querySelector('#scan-entree').onclick();
  assert.deepEqual([entries, exits], [[4], []]);
  await main.querySelector('#scan-reference').onclick();
  await dialog.querySelector('#scan-sortie').onclick();
  assert.deepEqual([entries, exits], [[4], []]);
  assert.equal(context.location.hash, '#/vins/4');
  assert.ok(requests.every(([method]) => method === 'GET'));
});

test('a new barcode offers a stock draft with the catalogue type, without saving', async () => {
  for (const type of ['spiritueux', '']) {
    const calls = [];
    const { context, run } = app(async (method, endpoint) => {
      calls.push([method, endpoint]);
      return { local: null, externe: type ? { vin: { nom: 'Tourbe', type_boisson: type } } : null };
    });
    const dialog = node();
    dialog.close = () => {};
    Object.assign(context, { dialog, scan: async () => '0123456789012' });
    await run('scanner = scan; dialogue = () => dialog; scannerReference()');
    assert.equal(context.location.hash, '');
    await dialog.querySelector('#scan-creer').onclick();
    assert.equal(context.location.hash, '#/vins/nouveau');
    assert.equal(run('ajout.code_barre'), '0123456789012');
    assert.equal(run('ajout.champs.type_boisson') || '', type);
    assert.deepEqual(calls, [['GET', 'scan/0123456789012']]);
  }
});

test('the Add header gives a direct route to the spirits form', async () => {
  const { main, run } = app(async () => ({ ia: { possible: false } }));
  main.querySelector('#t-photo').closest = function () { return this; };
  await run('pageAjouter(main)');
  const header = main.innerHTML.split('class="tuiles-ajout"')[0];
  assert.match(header, /href="#\/vins\/nouveau\?type_boisson=spiritueux"[^>]*>.*Ajouter un spiritueux/);
});

test('the spirits controls have French, English and Italian labels', () => {
  const fr = ['Spiritueux', 'Ajouter un spiritueux', 'Distillerie', 'Contenance (ml) *', 'Ouvrir', 'Servir', 'Sortir du stock'];
  for (const [lang, expected] of Object.entries({ fr,
    en: ['Spirits', 'Add a spirit', 'Distillery', 'Bottle capacity (ml) *', 'Open', 'Pour', 'Remove from stock'],
    it: ['Distillati', 'Aggiungi un distillato', 'Distilleria', 'Capacità (ml) *', 'Apri', 'Versa', 'Rimuovi dalle scorte'],
  })) {
    const { run } = app(() => {}, lang);
    assert.equal(run(`JSON.stringify(${JSON.stringify(fr)}.map(I18N.t))`), JSON.stringify(expected));
  }
});
