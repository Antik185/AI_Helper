const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync('popup/popup.js', 'utf8');
const start = source.indexOf('const EXTENSION_VERSION_URL');
const end = source.indexOf('// ----- Init -----', start);
assert.ok(start >= 0 && end > start);

function popupFixture({ remoteVersion, status = 200, installed = '0.1.1' }) {
  const elements = new Map([
    'installedExtensionVersion', 'checkExtensionUpdate', 'extensionUpdateStatus',
    'latestExtensionVersion', 'extensionUpdateActions'
  ].map(id => [id, {
    hidden: true, dataset: {},
    addEventListener(event, callback) {
      assert.equal(event, 'click');
      this.click = callback;
    },
  }]));
  const context = vm.createContext({
    AbortSignal,
    document: { getElementById: id => elements.get(id) },
    chrome: { runtime: { getManifest: () => ({ version: installed }) } },
    console: { warn() {} },
    t: key => key,
    async fetch(url, options) {
      assert.equal(url, 'https://raw.githubusercontent.com/Antik185/AI_Helper/main/manifest.json');
      assert.equal(options.credentials, 'omit');
      return { status, ok: status === 200, json: async () => ({ version: remoteVersion }) };
    },
  });
  vm.runInContext(source.slice(start, end), context);
  return { context, elements };
}

test('places the update button above the first setting in the popup', () => {
  const html = fs.readFileSync('popup/popup.html', 'utf8');
  const body = html.indexOf('<div class="pp-body">');
  const button = html.indexOf('id="checkExtensionUpdate"');
  const firstSetting = html.indexOf('id="translationEnabled"');
  assert.ok(body >= 0 && body < button && button < firstSetting);
  assert.equal(html.lastIndexOf('id="checkExtensionUpdate"'), button);
});

test('compares Chrome manifest version components numerically', () => {
  const { context: { compareExtensionVersions: compare } } = popupFixture({});
  assert.equal(compare('0.1.10', '0.1.2'), 1);
  assert.equal(compare('2', '2.0.0'), 0);
  assert.equal(compare('1.9.9.9', '2'), -1);
  assert.throws(() => compare('0.1.65536', '1'), /Invalid extension version/);
  assert.throws(() => compare('0.01', '1'), /Invalid extension version/);
});

test('offers a ZIP only when GitHub has a newer valid version', async () => {
  for (const [remoteVersion, isNew] of [['0.1.2', true], ['0.1.1', false], ['0.1.0', false]]) {
    const { context, elements } = popupFixture({ remoteVersion });
    context.setupExtensionUpdateCheck();
    assert.equal(elements.get('installedExtensionVersion').textContent, 'v0.1.1');
    await elements.get('checkExtensionUpdate').click();
    assert.equal(elements.get('extensionUpdateActions').hidden, !isNew);
    assert.equal(elements.get('latestExtensionVersion').textContent, isNew ? `v${remoteVersion}` : '');
    assert.equal(elements.get('checkExtensionUpdate').disabled, false);
  }
});

test('handles errors and malformed manifests without offering an update', async () => {
  for (const options of [{ status: 503 }, { remoteVersion: 'bad-version' }]) {
    const { context, elements } = popupFixture(options);
    context.setupExtensionUpdateCheck();
    await elements.get('checkExtensionUpdate').click();
    assert.equal(elements.get('extensionUpdateStatus').textContent, 'updateCheckError');
    assert.equal(elements.get('extensionUpdateActions').hidden, true);
  }
});
