// The page. The keyboard link and all keycode logic are in core.js.
(async () => {
'use strict';
const T = Tetra, $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };

const started = performance.now();
function log(text) {
  const box = $('log'), atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.append(`${((performance.now() - started) / 1000).toFixed(3).padStart(8)}  ${text}\n`);
  if (atEnd) box.scrollTop = box.scrollHeight;
}
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('log').textContent); $('copy').textContent = 'Copied'; }
  catch { getSelection().selectAllChildren($('log')); $('copy').textContent = 'Selected: press Ctrl+C'; }
  setTimeout(() => { $('copy').textContent = 'Copy log'; }, 2000);
};

let keymap = null, section = 'keys', layer = 0, chosen = null, busy = false;

// ---------------------------------------------------------------- status

const LINUX_RULE = 'On Linux the browser needs permission for the device: the rule 70-tetra-via.rules must be in /etc/udev/rules.d. After installing it, unplug the keyboard and plug it in again.';
const HELP = {
  'no-webhid': ['This browser has no WebHID', 'bad', ['Use Chrome or Chromium on a computer. Firefox and Safari cannot talk to the keyboard.',
    'If this is Chrome or Chromium, a policy or setting may have switched WebHID off.']],
  'insecure': ['The page address is not secure', 'bad', ['Browsers only allow WebHID on a secure address. Open the exact address that start.sh prints.']],
  'not-authorised': ['Not authorised', '', ['Click Connect and choose Tetra in the browser\'s list. The page can only see a keyboard after you choose it there.',
    'If the list is empty: check the cable, then open chrome://device-log in a new tab and look for the keyboard.']],
  'connecting': ['Connecting', '', []],
  'ready': ['Connected', 'ready', []],
  'unplugged': ['Keyboard unplugged', 'bad', ['Plug it in again. If the page does not reconnect by itself, click Connect: browsers may forget the permission for this keyboard when it is unplugged.']],
  'open-failed': ['The browser could not open the keyboard', 'bad', [LINUX_RULE,
    'A Chromium or Chrome installed as a Snap or Flatpak may be blocked even with the rule. Try the normal .deb or .rpm package.',
    'Close other programs or tabs that use the keyboard, such as usevia.app. More detail may be in chrome://device-log.']],
  'no-reply': ['Opened, but the keyboard does not reply', 'bad', ['The browser could open the keyboard, so permission is not the problem. Unplug the keyboard, plug it in again, then click Connect.',
    'If it stays like this, the firmware on it may have been built without VIA.']],
  'link-failed': ['The connection failed', 'bad', ['The log below shows the step that failed. Unplug the keyboard, plug it in again, then click Connect.', LINUX_RULE]],
};

async function onState(state, detail) {
  const [title, look, tips] = HELP[state];
  log(`Status: ${title}${detail ? ' (' + detail + ')' : ''}`);
  $('status').textContent = title;
  $('status').className = look;
  $('connect').hidden = ['ready', 'connecting', 'no-webhid', 'insecure'].includes(state);
  $('help').hidden = !tips.length;
  $('help').replaceChildren(...(detail ? [el('p', {}, el('code', { textContent: detail }))] : []), el('ul', {}, ...tips.map(t => el('li', { textContent: t }))));
  if (state !== 'ready') {
    const lost = pages.unsaved().length;
    if (state === 'unplugged' && lost) message(`${lost} unsaved setting${lost === 1 ? ' was' : 's were'} lost when the keyboard lost power.`, true);
    // While it has power the keyboard goes on using unsaved settings, so remember what it had stored.
    if (state === 'unplugged') keepUnsaved = false;
    else if (pages.values) keepUnsaved = true;
    keymap = null; chosen = null; settingsRead = false;
    pages.load(null);
    if ($('dialog').open) $('dialog').close('no');
    return render();
  }
  const kept = $('message').className === 'bad' ? $('message').textContent : '';   // e.g. an import cut short by unplugging
  await work('Reading the keyboard', readAll);
  if (kept && !$('message').textContent) message(kept, true);
}

// Settings: null values with settingsRead set means that this firmware has none (or another version).
let settingsRead = false, keepUnsaved = false, guided = false; // guided: the search text was filled in by goKey
const pages = T.settingsPages({ el, link: () => link, log, onChange: () => renderSettings(), onError: (e, session) => {
  if (e.name !== 'LinkError') { log(T.errorText(e)); console.error(e); }
  if (e.code !== 'ended') message(`The keyboard did not confirm the last change. ${e.message}`, true);
  if (e.name === 'LinkError') link.fail(e, session);
}, goKey: name => {
  if (!keymap || busy) return;
  const label = T.labelText(T.kc(name));
  section = 'keys';
  chosen = null;
  guided = true;
  document.querySelector('[name=kind][value=plain]').checked = true;
  $('search').value = label;
  message(`Click the key that should become "${label}" (choose its layer first), then click "${label}" below the keyboard.`);
  render();
  scrollTo(0, 0);
} });
$('trackball').append(...pages.trackball);
$('display').append(...pages.display);

function message(text, bad = false) { $('message').textContent = text; $('message').className = bad ? 'bad' : ''; }

// Runs one job at a time with the controls switched off. A communication error ends the connection.
async function work(text, job) {
  if (busy) return;
  busy = true;
  message(text + ' ...');
  render();
  const session = link.session;
  try {
    await job();
    if ($('message').textContent === text + ' ...') message('');
  } catch (e) {
    if (e.name !== 'LinkError') { log(T.errorText(e)); console.error(e); }
    message(`${text}: stopped. ${e.message}`, true);
    log($('message').textContent);
    if (e.name === 'LinkError') link.fail(e, session);
  }
  busy = false;
  render();
  // Unplugged and plugged in again while the job was still ending
  if (link.state === 'ready' && !(keymap && settingsRead)) work('Reading the keyboard', readAll);
}
async function readAll() {
  keymap = await link.readKeymap();
  await readSettings();
}
async function readSettings() {
  pages.load(await link.readSettings(), !keepUnsaved);
  settingsRead = true;
}

function ask(title, body, okText) {
  $('dialogTitle').textContent = title;
  $('dialogBody').replaceChildren(...body);
  $('dialogOk').textContent = okText;
  $('dialog').returnValue = 'no';
  $('dialog').showModal();
  return new Promise(done => { $('dialog').addEventListener('close', () => done($('dialog').returnValue === 'yes'), { once: true }); });
}

// ---------------------------------------------------------------- the keyboard picture

const describeCode = code => `${T.labelText(code)} [${T.qmkName(code)}, ${T.hex(code)}]` + (T.isDeadMouseKey(code) ? ' (this mouse key is not in the firmware)' : '');

T.DATA.layerNames.forEach((name, l) => $('tabs').append(el('button', { textContent: name, onclick: () => { layer = l; render(); } })));
T.DATA.keys.forEach(({ x, y }, k) => {
  const b = el('button', { onclick: () => { chosen = k; render(); } });
  b.style.left = `${x / 14 * 100}%`;
  b.style.top = `${y / 4.25 * 100}%`;
  $('board').append(b);
});

function render() {
  const usable = !!keymap && !busy;
  [...$('tabs').children].forEach((b, l) => b.setAttribute('aria-pressed', l === layer));
  [...$('board').children].forEach((b, k) => {
    b.disabled = !usable;
    b.classList.toggle('chosen', !!keymap && k === chosen);
    if (!keymap) { b.replaceChildren(); b.title = ''; return; }
    const code = keymap[layer][k], { main, sub } = T.legend(code);
    b.replaceChildren(el('span', { textContent: main, className: (main.length > 6 ? 'long' : '') + (code < 2 ? ' dim' : '') }), ...(sub ? [el('small', { textContent: sub.replaceAll('+', '+\u200b') })] : []));
    b.title = `${describeCode(code)}\n${T.keyText(k)}`;
  });
  for (const id of ['export', 'import', 'reset']) $(id).disabled = !usable;
  renderSettings();
  $('picker').hidden = !keymap || chosen === null;
  if (!$('picker').hidden) $('editing').textContent = `${T.layerName(layer)}, ${T.keyText(chosen)}: ${describeCode(keymap[layer][chosen])}`;
  renderPicker();
}

[...$('sections').children].forEach(b => { b.onclick = () => { section = b.value; render(); }; });
function renderSettings() {
  [...$('sections').children].forEach(b => b.setAttribute('aria-pressed', b.value === section));
  const onSettings = section !== 'keys', have = !!pages.values, n = pages.unsaved().length;
  $('keys').hidden = onSettings;
  for (const id of ['trackball', 'display']) { $(id).hidden = section !== id || !have; $(id).inert = busy; }
  $('noSettings').hidden = !onSettings || have;
  $('noSettings').textContent = !settingsRead ? 'The settings appear here once the keyboard is connected and has been read.'
    : 'The firmware on this keyboard has no settings that match this page. The Keys section works as usual; for the settings, flash the firmware that belongs to this version of the configurator.';
  $('saveBar').hidden = !have || (!onSettings && !n);
  $('saveBar').classList.toggle('unsaved', n > 0);
  $('unsaved').textContent = n ? `${n} unsaved setting${n === 1 ? '' : 's'}: in use now, but lost when the keyboard loses power` : 'Changes work at once. Save to keep them when the keyboard loses power.';
  $('save').classList.toggle('main', n > 0);
  $('save').disabled = $('defaults').disabled = busy;
}
addEventListener('beforeunload', e => { if (pages.unsaved().length) e.preventDefault(); });

$('save').onclick = () => work('Saving', async () => {
  await pages.settle();
  await link.saveSettings();
  pages.markSaved();
  keepUnsaved = false;
  message('Settings saved in the keyboard.');
});
$('defaults').onclick = async () => {
  if (!await ask('Set everything back to the defaults?', [el('p', { textContent: 'This changes all trackball, light and display settings. The keys stay as they are. The defaults work at once, but you still need to save them.' })], 'Use defaults')) return;
  await work('Setting the defaults', async () => {
    await pages.settle();
    pages.load(await link.standardSettings(), false);
    message(pages.unsaved().length ? 'The defaults are in use. Save to keep them.' : 'The defaults are in use, and they are what is saved.');
  });
};

// ---------------------------------------------------------------- picker

[1, 2, 3].forEach(l => $('layer').append(el('option', { value: l, textContent: T.layerName(l) })));
const pickButtons = [];
for (const [title, codes, help, texts] of T.PICKER) {
  const group = el('div', {}, el('h3', { textContent: title }), ...(help ? [el('p', { className: 'note', textContent: help })] : []));
  for (const code of codes) {
    const text = code === 1 ? '▽ transparent' : T.labelText(code);
    const b = el('button', { textContent: text, onclick: () => assign(composed(code)) });
    const names = T.DATA.codes.find(([c]) => c === code)?.slice(1).join(' ') ?? T.qmkName(code);
    pickButtons.push({ b, code, group, find: `${text} ${names} ${title} ${texts?.get(code) ?? ''}`.toLowerCase() });
    group.append(texts ? el('div', { className: 'described' }, b, texts.get(code)) : b);
  }
  $('groups').append(group);
}
const kind = () => document.querySelector('[name=kind]:checked').value;
const composed = code => T.compose(kind(), code, {
  mods: [...$('modChoice').querySelectorAll('input:checked')].reduce((m, c) => m | c.value, 0),
  right: $('side').value === 'right', layer: Number($('layer').value),
});
function renderPicker() {
  $('modChoice').hidden = !['mods', 'modtap'].includes(kind());
  $('modHint').hidden = !!$('modChoice').querySelector('input:checked');
  $('layerChoice').hidden = kind() !== 'layertap';
  const words = $('search').value.trim().toLowerCase().split(/\s+/);
  for (const { b, code, group, find } of pickButtons) {
    const result = composed(code);
    // The trackball keys are part of the firmware that has the settings.
    const missing = settingsRead && !pages.values && T.DATA.ballKeys.some(k => k.code === code);
    b.disabled = busy || !keymap || missing || result === null;
    b.title = missing ? 'Not in the firmware on this keyboard' : result === null ? 'Not possible with the choice above' : describeCode(result);
    (b.closest('.described') ?? b).hidden = b.hidden = !words.every(w => find.includes(w));
    group.hidden = ![...group.querySelectorAll('button')].some(x => !x.hidden);
  }
}
$('picker').addEventListener('input', renderPicker);
$('hexForm').onsubmit = e => {
  e.preventDefault();
  const m = /^\s*(?:0x)?([0-9a-f]{1,4})\s*$/i.exec($('hex').value);
  if (!m) return message('A raw code is 1 to 4 hex digits, for example 0x0014.', true);
  assign(parseInt(m[1], 16));
};

// ---------------------------------------------------------------- changes

const layerWarning = lost => el('p', { className: 'warn', textContent:
  `There would be no way to reach ${lost.map(T.layerName).join(' or ')} from Base with the keyboard's own keys. You could still undo it on this page or with "Reset to standard".` });

async function assign(code) {
  if (code === null || busy || !keymap || chosen === null) return;
  const l = layer, k = chosen, old = keymap[l][k];
  const after = keymap.map(codes => [...codes]);
  after[l][k] = code;
  const already = T.unreachable(keymap), lost = T.unreachable(after).filter(x => !already.includes(x));
  if (lost.length && !await ask('Lose access to a layer?', [layerWarning(lost)], 'Change it anyway')) return;
  await work('Writing', async () => {
    const stored = keymap[l][k] = await link.writeKey(l, k, code);
    if (guided) { guided = false; $('search').value = ''; }
    if (stored === code) message(`Stored on ${T.layerName(l)}: ${describeCode(stored)}. It was: ${describeCode(old)}.`);
    else message(`The keyboard did not store ${describeCode(code)}. It has: ${describeCode(stored)}.`, true);
  });
}

$('export').onclick = async () => {
  await pages.settle();
  if (!keymap) return;
  const url = URL.createObjectURL(new Blob([T.keymapToFile(keymap, pages.values)], { type: 'application/json' }));
  el('a', { href: url, download: `tetra-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  log(`Exported the keys${pages.values ? ' and settings' : ''}`);
};

$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file || busy || !keymap) return;
  let wanted;
  try { wanted = T.readFile(await file.text()); }
  catch (e) { log(`Import of ${file.name} refused: ${e.message}`); return message(e.message, true); }
  await work('Reading the keyboard', async () => { await pages.settle(); keymap = await link.readKeymap(); });
  if (!keymap) return;
  const changes = T.diff(keymap, wanted.keymap);
  const settings = wanted.settings && pages.values ? T.changedSettings(pages.values, wanted.settings) : [];
  const left = wanted.otherVersion ? 'The settings in this file are for another firmware version and are left out.'
    : wanted.settings && !pages.values ? 'The settings in this file are left out: the firmware on this keyboard has no matching settings.'
    : wanted.partial ? 'The file is from an older settings version. Settings that it does not have stay as they are.' : '';
  if (!changes.length && !settings.length) return message(`${file.name} is the same as what the keyboard has. Nothing to change. ${left}`.trim());
  const lost = T.unreachable(wanted.keymap);
  const table = el('table', {}, el('tr', {}, ...['Layer', 'Key or setting', 'Now', 'New'].map(t => el('th', { textContent: t }))),
    ...changes.map(c => el('tr', {}, ...[T.layerName(c.layer), T.keyText(c.key), T.labelText(c.from), T.labelText(c.to)].map(t => el('td', { textContent: t })))),
    ...settings.map(d => el('tr', {}, ...['', `Setting: ${T.settingTitle(d)}`, T.settingText(d, pages.values[d.name]), T.settingText(d, wanted.settings[d.name])].map(t => el('td', { textContent: t })))));
  const total = changes.length + settings.length;
  if (!await ask(`Import ${file.name}: ${total} change${total === 1 ? '' : 's'}`,
    [...(lost.length ? [layerWarning(lost)] : []), ...(left ? [el('p', { textContent: left })] : []), ...(settings.length ? [el('p', { textContent: 'The settings are saved in the keyboard as well.' })] : []), table], 'Write to keyboard')) return;
  let written = 0;
  const wrong = [];
  await work('Importing', async () => {
    try {
      for (const c of changes) {
        const stored = keymap[c.layer][c.key] = await link.writeKey(c.layer, c.key, c.to);
        if (stored === c.to) written++; else wrong.push(`${T.layerName(c.layer)} ${T.keyText(c.key)}`);
      }
      if (settings.length) {
        const now = { ...pages.values };
        for (const d of settings) {
          now[d.name] = await link.writeSetting(d, wanted.settings[d.name]);
          pages.load(now, false);
          if (T.sameValue(now[d.name], wanted.settings[d.name])) written++; else wrong.push(T.settingTitle(d));
        }
        await link.saveSettings();
        pages.markSaved();
        keepUnsaved = false;
      }
    } catch (e) {
      e.message += ` ${written} of ${total} changes were written before that; import the file again to finish.`;
      throw e;
    }
    message(`Imported: ${written} of ${total} changes written and confirmed by the keyboard.` +
      (wrong.length ? ` NOT stored: ${wrong.join('; ')}.` : ''), wrong.length > 0);
  });
};

$('reset').onclick = async () => {
  if (!await ask('Reset all layers?', [el('p', { textContent: 'This replaces every key on all four layers with the standard layout built into the keyboard\'s firmware. Your changes are lost unless you exported them.' })], 'Reset')) return;
  await work('Resetting', async () => {
    keymap = await link.resetKeymap();
    const n = T.diff(T.DATA.standard, keymap).length;
    message('Reset. The keyboard now has the standard layout of its firmware.' + (n ? ` ${n} keys differ from this app's copy of keymap.c, so the firmware was built from another version of it.` : ''));
  });
};

// ---------------------------------------------------------------- start

log(`Page: ${location.origin}`);
log(`Browser: ${navigator.userAgent}`);
let hid = navigator.hid;
const params = new URLSearchParams(location.search);
if (params.get('mock') === '1') {                    // testing only: mock=1, optionally &fail=open, silent or webhid, &firmware=old
  await new Promise((ok, no) => document.head.append(el('script', { src: 'mock.js', onload: ok, onerror: no })));
  $('mock').hidden = false;
  hid = globalThis.mock = new MockHid({ delay: 1, authorised: params.get('authorised') !== '0', oldFirmware: params.get('firmware') === 'old' });
  if (params.get('fail') === 'open') hid.failOpens = Infinity;
  if (params.get('fail') === 'silent') hid.silent = true;
  if (params.get('fail') === 'webhid') hid = undefined;
}
const link = new T.Link({ hid, secure: isSecureContext, log, onState });
$('connect').onclick = () => link.choose();
render();
link.start();
})();
