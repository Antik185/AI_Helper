const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const background = fs.readFileSync('background.js', 'utf8');
const popup = fs.readFileSync('popup/popup.js', 'utf8');
const html = fs.readFileSync('popup/popup.html', 'utf8');
const FLASH = 'google/gemini-3.5-flash';
const FLASH_LITE = 'google/gemini-3.5-flash-lite';
const OLD_FLASH = 'google/gemini-2.5-flash';
const OLD_FLASH_LITE = 'google/gemini-2.5-flash-lite';
const FREE = 'openrouter/free';

function loadBackground(openrouterModel) {
  const listener = { addListener() {} };
  const requests = [];
  const context = vm.createContext({
    TextDecoder,
    chrome: {
      storage: { sync: { get: async defaults => ({ ...defaults, openrouterModel }) } },
      contextMenus: { onClicked: listener },
      notifications: { onClicked: listener },
      runtime: { onConnect: listener, onInstalled: listener, onMessage: listener },
      tabs: { onRemoved: listener },
    },
    async fetch(url, options) {
      assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
      const request = JSON.parse(options.body);
      requests.push(request);
      if (request.stream) {
        return new Response('data: {"choices":[{"delta":{"content":"Bonjour"}}]}\n\ndata: [DONE]\n\n');
      }
      return Response.json({ choices: [{ message: { content: 'Bonjour' }, finish_reason: 'stop' }] });
    },
  });
  vm.runInContext(background, context);
  return { context, requests };
}

test('migrates saved Flash and Lite separately and keeps the model allowlist', async () => {
  for (const [saved, expected] of [
    [OLD_FLASH, FLASH],
    [OLD_FLASH_LITE, FLASH_LITE],
    [FLASH, FLASH],
    [FLASH_LITE, FLASH_LITE],
    [FREE, FREE],
    ['not/allowed', FLASH]
  ]) {
    const { context } = loadBackground(saved);
    assert.equal((await context.getSettings()).openrouterModel, expected);
  }
});

test('uses the new model IDs for translation, chat, and short replies without changing the free route', async () => {
  const { context, requests } = loadBackground(OLD_FLASH_LITE);
  const messages = [{ role: 'user', content: 'Hello' }];
  const lite = { openrouterKey: 'test-key', openrouterModel: OLD_FLASH_LITE };
  let streamed = '';
  await context.translateOpenRouter('Hello', 'fr', 'en', lite.openrouterKey, OLD_FLASH);
  await context.openrouterChatStream(messages, lite, chunk => { streamed += chunk; });
  await context.openrouterChatOnce(messages, lite);
  await context.translateOpenRouter('Hello', 'fr', 'en', lite.openrouterKey, FREE);

  assert.equal(streamed, 'Bonjour');
  assert.deepEqual(requests.map(request => request.model), [FLASH, FLASH_LITE, FLASH_LITE, FREE]);
  assert.deepEqual(requests.map(request => request.reasoning?.effort), ['minimal', 'low', 'minimal', undefined]);
});

test('restores legacy choices into the actual popup model options', () => {
  const selectMarkup = /<select id="openrouterModel">([\s\S]*?)<\/select>/.exec(html)[1];
  const options = Array.from(selectMarkup.matchAll(/<option value="([^"]+)"(?: data-previous-value="([^"]+)")?>/g),
    ([, value, previousValue]) => ({ value, dataset: { previousValue } }));
  const context = vm.createContext({});
  vm.runInContext(popup.slice(popup.indexOf('const DEFAULTS ='), popup.indexOf('const LANGS =')), context);
  vm.runInContext(popup.slice(popup.indexOf('function resolveOpenRouterModelSelection'), popup.indexOf('async function load()')), context);
  const { resolveOpenRouterModelSelection: resolve } = context;
  assert.deepEqual(options.map(option => option.value), [FREE, FLASH, FLASH_LITE]);
  assert.equal(resolve({ options }, OLD_FLASH), FLASH);
  assert.equal(resolve({ options }, OLD_FLASH_LITE), FLASH_LITE);
  assert.equal(resolve({ options }, FREE), FREE);
  assert.equal(resolve({ options }, 'not/allowed'), FLASH);
});
