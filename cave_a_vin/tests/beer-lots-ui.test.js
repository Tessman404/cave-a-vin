const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const staticPath = path.join(__dirname, '../app/static');
const source = readFileSync(path.join(staticPath, 'app.js'), 'utf8');
const i18n = readFileSync(path.join(staticPath, 'i18n.js'), 'utf8');
const beer = { id: 7, nom: 'Pils', type_boisson: 'biere', date_limite: '2027-04-12',
  couleur: 'autre', stock: 0, bouteilles: [], mouvements: [] };

function node() {
  const children = new Map();
  return {
    events: {}, querySelectorAll: () => [],
    addEventListener(type, handler) { this.events[type] = handler; },
    querySelector(selector) {
      if (!children.has(selector)) children.set(selector, node());
      return children.get(selector);
    },
  };
}

function app(reference = beer, lang = 'fr') {
  const main = node(), dialogs = [], writes = [];
  const context = vm.createContext({
    main, URLSearchParams, document: { readyState: 'loading', addEventListener() {}, querySelector: main.querySelector },
    window: { addEventListener() {} }, navigator: { language: lang, userAgent: '' }, location: { hash: '' },
    request: async (method, url, data) => {
      if (method === 'GET') return url === `vins/${reference.id}` ? reference : [];
      writes.push([method, url, JSON.parse(JSON.stringify(data))]);
      return { id: reference.id };
    },
    recordDialog: (html, config) => { dialogs.push({ html, ...config }); return node(); },
  });
  const run = (code) => vm.runInContext(code, context);
  run(i18n);
  assert.match(source, /\nroute\(\);\s*$/);
  run(source.replace(/\nroute\(\);\s*$/, ''));
  run(`api = request; dialogue = recordDialog; toast = () => {}; bouteilleSVG = () => ''; route = () => {};
    selecteurEmplacements = () => null; apresAjout = () => {};
    REF = { annee: 2026, couleurs: { autre: 'Autre' }, raisons_entree: { achat: 'Achat' }, raisons_sortie: { bue: 'Bue' },
      statuts: { inconnu: 'Garde non renseignée' },
      autocompletion: { domaines: [], appellations: [], regions: [], pays: [], cepages: [], fournisseurs: [], formats: [] } };
    CAPACITES = {};`);
  return { run, context, main, dialogs, writes };
}

test('beer detail counts bottles by lot number and effective date, including older bottles', async () => {
  const reference = { ...beer, stock: 5, bouteilles: [
    { id: 1, lot_biere: '<A>', ddm_lot: null },
    { id: 2, lot_biere: '<A>', ddm_lot: '2027-04-12' },
    { id: 3, lot_biere: '<A>', ddm_lot: '2027-05-13' },
    { id: 4, lot_biere: 'B', ddm_lot: '2027-05-13' },
    { id: 5 },
  ] };
  const { main, run } = app(reference);
  await run('pageVin(main, 7)');
  const section = main.innerHTML.match(/<section[^>]*id="lots-biere"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(section, 'the beer detail has a section for lots');
  const rows = [...section.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((row) => row[1]);
  assert.equal(rows.length, 4);
  for (const [lot, date, quantity] of [
    ['&lt;A&gt;', '2027-04-12', 2], ['&lt;A&gt;', '2027-05-13', 1],
    ['B', '2027-05-13', 1], ['Sans numéro de lot', '2027-04-12', 1],
  ]) assert.ok(rows.some((row) => row.includes(`>${lot}<`) && row.includes(`datetime="${date}"`) && row.includes(`>×${quantity}<`)), `${lot}: ${date} ×${quantity}`);
  assert.doesNotMatch(section, /<A>/);
});

test('a beer lot without either date shows no best-before date and explains the exit limitation', async () => {
  const { main, run } = app({ ...beer, date_limite: null, stock: 1, bouteilles: [{ id: 1 }] });
  await run('pageVin(main, 7)');
  const section = main.innerHTML.match(/<section[^>]*id="lots-biere"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.match(section, /Sans DDM/);
  assert.match(section, /Première version du suivi des lots : le choix d’un lot à la sortie n’est pas encore disponible\./);
  assert.doesNotMatch(section, /<time/);
});

test('the beer detail offers lot entry even when out of stock and posts metadata with placement', async () => {
  const { main, run, dialogs, writes } = app();
  await run('pageVin(main, 7)');
  assert.match(main.innerHTML, /id="entrer"[^>]*>.*Ajouter un lot/);
  await run('rangement = { cave_id: 2, rangee: 1, colonne: 4, cave_nom: "Réserve" }');
  await main.querySelector('#entrer').onclick();
  const dialog = dialogs[0];
  assert.match(dialog.html, /name="lot_biere"/);
  assert.match(dialog.html, /type="date" name="ddm_lot"/);
  await dialog.onSubmit({ lot_biere: '  L-42  ', ddm_lot: '2027-05-08', quantite: '3', raison: 'achat', date: '2026-11-26' });
  assert.deepEqual(writes, [['POST', 'vins/7/entree', { lot_biere: 'L-42', ddm_lot: '2027-05-08', quantite: '3',
    raison: 'achat', date: '2026-11-26', cave_id: 2, rangee: 1, colonne: 4 }]]);
});

function manualForm(main, context, values) {
  const form = main.querySelector('#formulaire');
  for (const name of [...Object.keys(values), 'format', 'degre', 'garde_debut', 'garde_apogee', 'garde_fin']) {
    form[name] = { value: values[name] ?? '', addEventListener() {} };
  }
  context.FormData = function () { return Object.entries(values); };
  return form;
}

test('the new beer form sends trimmed lot text and a null blank lot date without changing the reference date', async () => {
  const { main, run, context, writes } = app();
  const form = manualForm(main, context, { type_boisson: 'biere', nom: 'Pils', quantite: '3',
    lot_biere: '  B-23  ', ddm_lot: '', date_limite: '2027-04-12' });
  await run('pageFormulaire(main, null, "type_boisson=biere")');
  assert.match(main.innerHTML, /<label data-boisson="biere">Numéro de lot \(facultatif\)<input name="lot_biere"/);
  await form.onsubmit({ preventDefault() {} });
  const [[method, url, data]] = writes;
  assert.deepEqual([method, url], ['POST', 'vins']);
  assert.equal(data.lot_biere, 'B-23');
  assert.equal(data.ddm_lot, null);
  assert.equal(data.date_limite, '2027-04-12');
});

test('editing a beer reference does not expose lot-entry controls', async () => {
  const { main, run, context } = app();
  manualForm(main, context, { type_boisson: 'biere', nom: 'Pils' });
  await run('pageFormulaire(main, 7)');
  assert.doesNotMatch(main.innerHTML, /name="(?:lot_biere|ddm_lot)"/);
});

test('wine and spirit details keep the original stock entry and do not show beer lots', async () => {
  for (const type_boisson of ['vin', 'spiritueux']) {
    const reference = { ...beer, type_boisson };
    const { main, run, dialogs, writes } = app(reference);
    await run('pageVin(main, 7)');
    assert.doesNotMatch(main.innerHTML, /id="lots-biere"/);
    assert.match(main.innerHTML, /id="entrer"[^>]*>.*Ajouter des bouteilles/);
    await main.querySelector('#entrer').onclick();
    assert.doesNotMatch(dialogs[0].html, /name="(?:lot_biere|ddm_lot)"/);
    await dialogs[0].onSubmit({ quantite: '1' });
    assert.deepEqual(writes, [['POST', 'vins/7/entree', { quantite: '1' }]]);
  }
});

test('beer lot labels are translated in French, English and Italian', () => {
  const labels = ['Ajouter un lot', 'Numéro de lot (facultatif)', 'DDM du lot (facultative)',
    'DDM de référence', 'Lots de bière en stock', 'Sans numéro de lot',
    'Sans DDM de lot, la DDM de référence s’applique si elle est renseignée.',
    'Première version du suivi des lots : le choix d’un lot à la sortie n’est pas encore disponible.'];
  for (const [lang, expected] of Object.entries({
    fr: labels,
    en: ['Add a batch', 'Batch number (optional)', 'Batch best-before date (optional)',
      'Reference best-before date', 'Beer batches in stock', 'No batch number',
      'If no batch date is set, the reference best-before date applies when available.',
      'First version of beer batch tracking: choosing a batch when taking bottles out is not yet available.'],
    it: ['Aggiungi un lotto', 'Numero di lotto (facoltativo)', 'Termine minimo di conservazione del lotto (facoltativo)',
      'Termine minimo di conservazione di riferimento', 'Lotti di birra in giacenza', 'Senza numero di lotto',
      'Se manca la data del lotto, si applica il termine minimo di conservazione di riferimento, se indicato.',
      'Prima versione della gestione dei lotti: non è ancora possibile scegliere il lotto in uscita.'],
  })) assert.equal(app(beer, lang).run(`JSON.stringify(${JSON.stringify(labels)}.map(I18N.t))`), JSON.stringify(expected));
});
