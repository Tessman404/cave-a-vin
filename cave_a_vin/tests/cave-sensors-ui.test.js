const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const staticPath = path.join(__dirname, '../app/static');
const source = readFileSync(path.join(staticPath, 'app.js'), 'utf8');
const i18n = readFileSync(path.join(staticPath, 'i18n.js'), 'utf8');
const caves = [
  { id: 1, nom: 'Garage', capteur_temperature: 'sensor.garage', capteur_humidite: 'sensor.retired' },
  { id: 2, nom: 'Réserve', capteur_humidite: 'sensor.reserve_humidity' },
  { id: 3, nom: 'Étagère', parent_id: 1 },
  { id: 4, nom: 'Salon' },
];
const sensors = [
  { type: 'temperature', entity_id: 'sensor.garage', nom: '<Garage>', etat: '12', unite: '°C' },
  { type: 'humidity', entity_id: 'sensor.reserve_humidity', nom: 'Réserve', etat: '66', unite: '%' },
];
const temperature = { valeur: 12, unite: '°C', min: 10, max: 14 };
const humidity = { valeur: 66, unite: '%', min: 60, max: 70 };

function node() {
  const children = new Map();
  return {
    isConnected: true,
    set innerHTML(html) {
      this.html = html;
      for (const child of children.values()) child.isConnected = false;
      children.clear();
    },
    get innerHTML() { return this.html || ''; },
    querySelectorAll: () => [],
    addEventListener() {},
    querySelector(selector) {
      if (selector !== '#autres' && !this.innerHTML.includes(`id="${selector.slice(1)}"`)) return null;
      if (!children.has(selector)) children.set(selector, node());
      return children.get(selector);
    },
  };
}

function app(overrides = {}, lang = 'fr') {
  const main = node(), root = node(), dialogs = [], calls = [];
  root.innerHTML = readFileSync(path.join(staticPath, 'index.html'), 'utf8');
  const location = { hash: '', replace(hash) { this.hash = hash; } };
  const records = new Map(caves.map((c) => [c.id, { ...c, capacite: 0, bouteilles: [], etageres: [] }]));
  const context = vm.createContext({
    main, URLSearchParams, document: { readyState: 'loading', addEventListener() {}, querySelector: root.querySelector.bind(root) },
    window: { addEventListener() {} }, navigator: { language: lang, userAgent: '' }, location,
    request: async (method, url, data) => {
      calls.push(data === undefined ? [method, url] : [method, url, JSON.parse(JSON.stringify(data))]);
      if (url in overrides) return overrides[url]();
      if (url === 'caves') return caves;
      if (url === 'bouteilles/non-rangees') return [];
      if (url === 'ha/capteurs') return sensors;
      const [, id, action] = /^caves\/(\d+)(?:\/(\w+))?$/.exec(url) || [];
      const record = records.get(+id);
      if (!record) throw new Error(`Unexpected request: ${method} ${url}`);
      if (method === 'PUT' && action === 'capteurs') { Object.assign(record, data); return { ...record }; }
      if (action === 'climat') return { configure: Boolean(record.capteur_temperature || record.capteur_humidite),
        temperature: record.capteur_temperature ? temperature : null, humidite: record.capteur_humidite ? humidity : null };
      return { ...record };
    },
    recordDialog: (html, config) => { dialogs.push({ html, ...config }); return node(); },
  });
  const run = (code) => vm.runInContext(code, context);
  run(i18n);
  assert.match(source, /\nroute\(\);\s*$/);
  run(source.replace(/\nroute\(\);\s*$/, ''));
  run('api = request; dialogue = recordDialog; toast = () => {}; REF = { couleurs: {} };');
  const plan = (id, params = '') => {
    location.hash = `#/caves/${id}${params ? `?${params}` : ''}`;
    return run(`pageCaves(main, ${id}, ${JSON.stringify(params)})`);
  };
  return { main, plan, calls, dialogs, location, run };
}

test('the plan shows only the selected physical cave’s measurements', async () => {
  const { main, plan, calls } = app();
  await plan(1);
  assert.match(main.innerHTML, /id="regler-capteurs"[^>]*>.*Configurer les capteurs/);
  assert.match(main.querySelector('#climat-cave').innerHTML, /<b>12<i>°C<\/i>/);
  await plan(2);
  assert.match(main.querySelector('#climat-cave').innerHTML, /<b>66<i>%<\/i>/);
  assert.doesNotMatch(main.querySelector('#climat-cave').innerHTML, /12<i>/);
  await plan(4);
  assert.match(main.querySelector('#climat-cave').innerHTML, /Aucun capteur/);
  assert.deepEqual(calls.filter(([, url]) => url.endsWith('/climat')), [
    ['GET', 'caves/1/climat'], ['GET', 'caves/2/climat'], ['GET', 'caves/4/climat'],
  ]);
});

test('a shelf opens its physical cave’s sensor editor, with independent optional fields', async () => {
  const { main, plan, calls, dialogs, location } = app();
  await plan(3, 'x=1');
  assert.equal(location.hash, '#/caves/1?x=1');
  assert.equal(main.querySelector('#regler-capteurs'), null);

  await plan(1, 'x=1');
  await main.querySelector('#regler-capteurs').onclick();
  const [dialog] = dialogs;
  assert.ok(dialog, 'the button opens the editor');
  assert.match(dialog.html, /<h2[^>]*>Garage<\/h2>/);
  const temp = dialog.html.match(/<select name="capteur_temperature">([\s\S]*?)<\/select>/)[1];
  const hum = dialog.html.match(/<select name="capteur_humidite">([\s\S]*?)<\/select>/)[1];
  assert.match(temp, /value="sensor.garage" selected[^>]*>&lt;Garage&gt;/);
  assert.doesNotMatch(temp, /sensor\.reserve_humidity/);
  assert.match(hum, /value="sensor.retired"[^>]*>/);
  assert.doesNotMatch(hum, /sensor\.garage/);
  assert.match(temp, /value=""/);
  assert.match(hum, /value=""/);

  await dialog.onSubmit({ capteur_temperature: '', capteur_humidite: 'sensor.reserve_humidity', ignored: 'yes' });
  assert.deepEqual(calls.filter(([method]) => method === 'PUT'), [
    ['PUT', 'caves/1/capteurs', { capteur_temperature: '', capteur_humidite: 'sensor.reserve_humidity' }],
  ]);
  assert.doesNotMatch(main.querySelector('#climat-cave').innerHTML, /12<i>/);
  assert.match(main.querySelector('#climat-cave').innerHTML, /<b>66<i>%<\/i>/);
  assert.ok(calls.some(([method, url]) => method === 'GET' && url === 'ha/capteurs'));
  assert.ok(!calls.some(([, url]) => url === 'caves/3/climat'));
});

test('sensor controls remain usable when discovery or readings fail', async () => {
  const fail = () => { throw new Error('offline'); };
  const { main, plan, dialogs, calls } = app({ 'ha/capteurs': fail, 'caves/1/climat': fail });
  await plan(1);
  assert.match(main.querySelector('#climat-cave').innerHTML, /Mesures de cette cave indisponibles/);
  await main.querySelector('#regler-capteurs').onclick();
  assert.match(dialogs[0].html, /<input name="capteur_temperature" value="sensor.garage"/);
  assert.match(dialogs[0].html, /<input name="capteur_humidite" value="sensor.retired"/);
  await dialogs[0].onSubmit({ capteur_temperature: '  sensor.new_temp ', capteur_humidite: '' });
  assert.deepEqual(calls.filter(([method]) => method === 'PUT'), [
    ['PUT', 'caves/1/capteurs', { capteur_temperature: 'sensor.new_temp', capteur_humidite: '' }],
  ]);
});

test('a delayed climate response cannot update the plan after switching caves', async () => {
  let arrive, resolveClimate;
  const started = new Promise((resolve) => { arrive = resolve; });
  const pending = new Promise((resolve) => { resolveClimate = resolve; });
  const { plan, main } = app({ 'caves/1/climat': () => { arrive(); return pending; } });
  const first = plan(1);
  await started;
  await plan(2);
  resolveClimate({ configure: true, temperature });
  await first;
  const readings = main.querySelector('#climat-cave').innerHTML;
  assert.match(readings, /<b>66<i>%<\/i>/);
  assert.doesNotMatch(readings, /12<i>/);
});

test('legacy climate fallback is labeled as default, not as an assigned sensor', async () => {
  const { plan, main } = app({ 'caves': () => [caves[3]], 'caves/4/climat': () => ({ configure: true, temperature }) });
  await plan(4);
  const readings = main.querySelector('#climat-cave').innerHTML;
  assert.match(readings, /Climat par défaut/);
  assert.match(readings, /<b>12<i>°C<\/i>/);
});

test('default readings are not shown on unconfigured plans when there are multiple caves', async () => {
  const { plan, main } = app({ 'caves/4/climat': () => ({ configure: true, temperature }) });
  await plan(4);
  const readings = main.querySelector('#climat-cave').innerHTML;
  assert.match(readings, /Aucun capteur configuré/);
  assert.doesNotMatch(readings, /12<i>/);
});

test('default climate is explicitly labeled and new sensor controls are translated', () => {
  const labels = ['Configurer les capteurs', 'Climat par défaut', 'Home Assistant — capteurs par défaut',
    'Aucun capteur configuré pour cette cave.', 'Mesures de cette cave indisponibles.'];
  for (const [lang, expected] of Object.entries({
    fr: labels,
    en: ['Configure sensors', 'Default climate', 'Home Assistant — default sensors',
      'No sensors configured for this cellar.', 'Readings for this cellar are unavailable.'],
    it: ['Configura i sensori', 'Clima predefinito', 'Home Assistant — sensori predefiniti',
      'Nessun sensore configurato per questa cantina.', 'Misurazioni non disponibili per questa cantina.'],
  })) assert.equal(app({}, lang).run(`JSON.stringify(${JSON.stringify(labels)}.map(I18N.t))`), JSON.stringify(expected));
  assert.match(app().run('casierVivant({ par_couleur: [], references: 1, bouteilles: 1 }, { configure: true, temperature: { valeur: 12 } })'),
    /Climat par défaut<\/p>\s*<a class="climat-bandeau" href="#\/reglages"/);
});
