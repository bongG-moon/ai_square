const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../frontend/frontend_tool_links.js'), 'utf8');

function loadShareModule(overrides = {}) {
  const context = {
    URL, URLSearchParams,
    location: new URL('https://square.example.test/internal/square/?view=ax&tool=2&tab=comments#old'),
    runtime: {detailLoadToken: 1, detailId: 7},
    state: {route: 'browse'},
    server: {user: {id: 'sample-user'}},
    actions: {},
    detail() {},
    openModal() {},
    closeModal() {},
    $: () => null,
    ...overrides,
  };
  vm.runInNewContext(source, context, {filename: 'frontend_tool_links.js'});
  return context;
}

function copyFixture({writeText, execCopy, ...overrides} = {}) {
  const announcements = [], writes = [], commands = [];
  const dialog = {open: true};
  const trigger = {isConnected: true, dataset: {id: '7'}};
  let fallback = null, field = null, markup = '';
  const body = {
    insertAdjacentHTML(_where, html) {
      markup = html;
      const input = html.match(/<input\b[^>]*>/)?.[0];
      assert.ok(input, 'Manual copy needs a selectable input');
      assert.match(input, /\breadonly(?:\s|>)/);
      field = {
        value: input.match(/\bvalue="([^"]*)"/)?.[1] ?? '',
        focus() {this.focused = true;},
        select() {this.selectionStart = 0;this.selectionEnd = this.value.length;},
        setSelectionRange(start, end) {this.selectionStart = start;this.selectionEnd = end;},
        closest: () => fallback,
      };
      fallback = {
        hidden: false,
        remove() {fallback = null;field = null;},
        querySelector: () => field,
      };
    },
  };
  const navigator = {};
  if (writeText) {
    navigator.clipboard = {writeText(value) {writes.push(value);return writeText(value);}};
  }
  const document = {};
  if (execCopy !== undefined) {
    document.execCommand = command => {
      commands.push(command);
      assert.ok(field?.focused);
      assert.equal(field.selectionStart, 0);
      assert.equal(field.selectionEnd, field.value.length);
      return execCopy;
    };
  }
  const context = loadShareModule({
    document, navigator, activeDetailView: 7, esc: String,
    announce: message => announcements.push(message),
    $: selector => ({
      '#sq-dialog': dialog,
      '#sq-dialog-body': body,
      '.sq-tool-share-manual': fallback,
      '#sq-tool-share-url': field,
    })[selector] ?? null,
    ...overrides,
  });
  return {
    context, trigger, dialog, announcements, writes, commands,
    get fallback() {return fallback;},
    get field() {return field;},
    get markup() {return markup;},
    copy: () => context.actions['copy-tool-link'](trigger),
  };
}

test('a copied address uses the displayed item and discards other page state', () => {
  const context = loadShareModule();
  const href = context.toolShareUrl(7);
  assert.equal(href, 'https://square.example.test/internal/square/?tool=7');
  const {id, tab} = context.initialToolLink(new URL(href).search);
  assert.equal(id, 7);
  assert.equal(tab, 'intro');
  assert.equal(
    context.toolShareUrl(15, 'http://square.example.test:8080/?q=report'),
    'http://square.example.test:8080/?tool=15',
  );
});

test('share URLs require a valid tool ID and a web page address', () => {
  const context = loadShareModule();
  for (const id of [0, -7, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.ok(!context.toolShareUrl(id), `Unexpected URL for ${id}`);
  }
  for (const pageUrl of [
    'about:blank',
    'file:///square/index.html',
    'not a URL',
    'http://preview-user:sample-pass@square.example.test:8080/',
  ]) {
    assert.ok(!context.toolShareUrl(7, pageUrl), `Unexpected URL from ${pageUrl}`);
  }
});

test('a clipboard write copies the current item and reports success only once resolved', async () => {
  let finish;
  const clipboard = new Promise(resolve => {finish = resolve;});
  const harness = copyFixture({writeText: () => clipboard});
  const copy = harness.copy();
  assert.deepEqual(harness.writes, ['https://square.example.test/internal/square/?tool=7']);
  assert.ok(!harness.announcements.includes('링크를 복사했습니다.'));
  finish();
  await copy;
  assert.deepEqual(harness.announcements, ['링크를 복사했습니다.']);
  assert.equal(harness.fallback, null);
});

test('HTTP with no Clipboard API can copy from the selected field during the click', async () => {
  const harness = copyFixture({
    location: new URL('http://square.example.test:8080/'),
    execCopy: true,
  });
  const copy = harness.copy();
  assert.deepEqual(harness.commands, ['copy']);
  assert.deepEqual(harness.writes, []);
  await copy;
  assert.deepEqual(harness.announcements, ['링크를 복사했습니다.']);
  assert.ok(!harness.fallback || harness.fallback.hidden);
});

test('clipboard denial exposes the complete readonly address for manual copy', async () => {
  const harness = copyFixture({
    writeText: async () => {throw Error('browser clipboard internals');},
    execCopy: false,
  });
  await harness.copy();
  assert.equal(harness.fallback.hidden, false);
  assert.equal(harness.field.value, 'https://square.example.test/internal/square/?tool=7');
  assert.equal(harness.field.focused, true);
  assert.equal(harness.field.selectionStart, 0);
  assert.equal(harness.field.selectionEnd, harness.field.value.length);
  assert.match(harness.announcements.at(-1), /Ctrl\s*\+\s*C/);
  assert.doesNotMatch(harness.announcements.join('\n'), /브라우저 내부|browser clipboard internals|링크를 복사했습니다/);
});

test('a late clipboard denial cannot show an old item link in the next dialog', async () => {
  let fail;
  const clipboard = new Promise((_resolve, reject) => {fail = reject;});
  const harness = copyFixture({writeText: () => clipboard});
  const copy = harness.copy();
  harness.context.runtime.detailLoadToken++;
  harness.context.runtime.detailId = 8;
  harness.context.activeDetailView = 8;
  fail(Error('clipboard denied'));
  await copy;
  assert.equal(harness.fallback, null);
  assert.deepEqual(harness.announcements, []);
});

test('a detached control or an unavailable detail cannot copy a link', async () => {
  const harness = copyFixture({writeText: async () => {}});
  harness.trigger.isConnected = false;
  await harness.copy();
  harness.trigger.isConnected = true;
  harness.dialog.open = false;
  await harness.copy();
  harness.dialog.open = true;
  harness.context.activeDetailView = null;
  await harness.copy();
  assert.deepEqual(harness.writes, []);
  assert.deepEqual(harness.announcements, []);
});

test('the current detail gets one header control across tabs and a generic dialog clears it', async () => {
  let shareControl, detailAvailable = true;
  const dialog = {open: false};
  const headerActions = {
    insertAdjacentHTML(position, markup) {
      assert.equal(position, 'afterbegin', 'Copy belongs before the close control');
      assert.equal(shareControl, undefined, 'Duplicate share control');
      shareControl = {markup, remove() {shareControl = undefined;}};
    },
  };
  const context = loadShareModule({
    activeDetailView: null,
    $: selector => ({
      '#sq-dialog': dialog,
      '#sq-dialog .sq-modal-head-actions': headerActions,
      '#sq-tool-share': shareControl,
    })[selector] ?? null,
    button: (action, label, classes, attrs) => `<button data-action="${action}" class="${classes}" ${attrs}>${label}</button>`,
    icon: name => `<i data-lucide="${name}"></i>`,
    mountIcons() {},
    openModal() {
      context.activeDetailView = null;
      dialog.open = true;
    },
    async detail(id, tab) {
      context.openModal();
      if (!detailAvailable) return false;
      context.runtime.detailId = id;
      context.runtime.detailTab = tab;
      context.activeDetailView = id;
    },
  });

  for (const tab of ['intro', 'connect', 'versions', 'comments']) {
    await context.detail(7, tab);
    assert.match(shareControl.markup, /data-action="copy-tool-link"/);
    assert.match(shareControl.markup, /data-id="7"/);
    assert.match(shareControl.markup, /링크 복사/);
  }
  context.openModal();
  assert.equal(shareControl, undefined);
  detailAvailable = false;
  await context.detail(8, 'intro');
  assert.equal(shareControl, undefined);
});
