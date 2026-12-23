// Everything that is not the page itself: keycode names, checks, the keymap file, and talking to the keyboard.
// Also loaded by test.js in node. Protocol: quantum/via.c in QMK.
(() => {
'use strict';
const DATA = globalThis.TETRA_DATA;
const RAW_USAGE_PAGE = 0xFF60, RAW_USAGE = 0x61, REPORT_SIZE = 32;
const VIA_PROTOCOL = 0x000D;
const CMD = { protocol: 0x01, getKey: 0x04, setKey: 0x05, resetKeymap: 0x06, layerCount: 0x11, setValue: 0x07, getValue: 0x08, saveValues: 0x09, unhandled: 0xFF };
// How many leading bytes of each request the keyboard sends back unchanged. Used to match a reply to its request.
const ECHOED = { [CMD.protocol]: 1, [CMD.getKey]: 4, [CMD.setKey]: 6, [CMD.resetKeymap]: 1, [CMD.layerCount]: 1,
  [CMD.setValue]: 3, [CMD.getValue]: 3, [CMD.saveValues]: 2 };

const hex = (n, width = 4) => '0x' + n.toString(16).toUpperCase().padStart(width, '0');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- keycodes

const codeByName = new Map(), namesByCode = new Map();
for (const [code, ...names] of DATA.codes) {
  namesByCode.set(code, names);
  for (const n of names) codeByName.set(n, code);
}
for (const { name, code } of DATA.ballKeys) { namesByCode.set(code, [name]); codeByName.set(name, code); }
function kc(name) {
  if (!codeByName.has(name)) throw new Error('unknown keycode name ' + name);
  return codeByName.get(name);
}
const layerName = n => DATA.layerNames[n] ?? 'layer ' + n;

// Modifiers are 5 bits: ctrl, shift, alt, gui, and one bit that makes all of them right-hand.
const MODS = [[1, 'Ctrl', 'CTL'], [2, 'Shift', 'SFT'], [4, 'Alt', 'ALT'], [8, 'Gui', 'GUI']];
const modText = m => MODS.filter(([b]) => m & b).map(([, t]) => (m & 16 ? 'R ' : '') + t).join('+') || 'no modifier';
const modMacros = m => MODS.filter(([b]) => m & b).map(([, , t]) => (m & 16 ? 'R' : 'L') + t);

const LAYER_KINDS = [ // first code, type, QMK name, what it does
  [0x5200, 'TO', 'go to'], [0x5220, 'MO', 'hold'], [0x5240, 'DF', 'default'], [0x5260, 'TG', 'toggle'],
  [0x5280, 'OSL', 'one-shot'], [0x52C0, 'TT', 'hold/tap-toggle'], [0x52E0, 'PDF', 'saved default'],
];

function decode(code) {
  if (code <= 0xFF) return { type: 'basic', code };
  if (code <= 0x1FFF) return { type: 'mods', mods: code >> 8 & 31, code: code & 0xFF };
  if (code <= 0x3FFF) return { type: 'MT', mods: code >> 8 & 31, code: code & 0xFF };
  if (code <= 0x4FFF) return { type: 'LT', layer: code >> 8 & 15, code: code & 0xFF };
  if (code <= 0x51FF) return { type: 'LM', layer: code >> 5 & 15, mods: code & 31 };
  for (const [base, type, does] of LAYER_KINDS)
    if (code >= base && code <= base + 31) return { type, does, layer: code & 31 };
  if (code >= 0x52A0 && code <= 0x52BF) return { type: 'OSM', mods: code & 31 };
  return { type: 'other', code };
}

// The name used in keymap.c, e.g. LGUI(LCTL(KC_Q)); a hex number when there is none.
function qmkName(code) {
  const d = decode(code), names = namesByCode.get(code);
  if (code === 0) return 'KC_NO';
  if (code === 1) return 'KC_TRNS';
  if (names) return d.type === 'mods' ? names[0] : names[1] ?? names[0];
  switch (d.type) {
    case 'mods': return modMacros(d.mods).reduce((s, m) => `${m}(${s})`, qmkName(d.code));
    case 'MT': return `MT(${modMacros(d.mods).map(m => 'MOD_' + m).join(' | ') || 0}, ${qmkName(d.code)})`;
    case 'LT': return `LT(${d.layer}, ${qmkName(d.code)})`;
    case 'LM': return `LM(${d.layer}, ${modMacros(d.mods).map(m => 'MOD_' + m).join(' | ') || 0})`;
    case 'OSM': return `OSM(${modMacros(d.mods).map(m => 'MOD_' + m).join(' | ') || 0})`;
    case 'basic': case 'other': return hex(code);
    default: return `${d.type}(${d.layer})`;
  }
}

const LEGENDS = {};
for (const pair of ('KC_MINS - KC_EQL = KC_LBRC [ KC_RBRC ] KC_BSLS \\ KC_SCLN ; KC_QUOT \' KC_GRV ` KC_COMM , KC_DOT . KC_SLSH / ' +
  'KC_TILD ~ KC_EXLM ! KC_AT @ KC_HASH # KC_DLR $ KC_PERC % KC_CIRC ^ KC_AMPR & KC_ASTR * KC_LPRN ( KC_RPRN ) KC_UNDS _ KC_PLUS + ' +
  'KC_LCBR { KC_RCBR } KC_PIPE | KC_COLN : KC_DQUO " KC_LABK < KC_RABK > KC_QUES ? ' +
  'KC_ESC Esc KC_BSPC Bksp KC_ENT Enter KC_CAPS Caps KC_LEFT ← KC_RGHT → KC_UP ↑ KC_DOWN ↓ KC_DEL Del KC_INS Ins ' +
  'KC_LCTL Ctrl KC_LSFT Shift KC_LALT Alt KC_LGUI Gui KC_APP Menu KC_MUTE Mute KC_VOLU Vol+ KC_VOLD Vol- ' +
  'KC_BRIU Bright+ KC_BRID Bright- KC_TRNS ▽ KC_NO none QK_BOOT Boot').match(/\S+ \S+/g)) {
  const [name, text] = pair.split(' ');
  LEGENDS[kc(name)] = text;
}
Object.assign(LEGENDS, {
  [kc('KC_PGUP')]: 'Page Up', [kc('KC_PGDN')]: 'Page Down', [kc('KC_PSCR')]: 'Print Screen', [kc('KC_RCTL')]: 'R Ctrl', [kc('KC_RSFT')]: 'R Shift',
  [kc('KC_RALT')]: 'R Alt', [kc('KC_RGUI')]: 'R Gui', [kc('KC_MNXT')]: 'Next Track', [kc('KC_MPRV')]: 'Prev Track',
  [kc('MS_BTN1')]: 'Left Click', [kc('MS_BTN2')]: 'Right Click', [kc('MS_BTN3')]: 'Middle Click', [kc('MS_BTN4')]: 'Mouse Back', [kc('MS_BTN5')]: 'Mouse Fwd',
  [kc('KC_MPLY')]: 'Play Pause', [kc('KC_MSTP')]: 'Media Stop',
});

for (const { code, label } of DATA.ballKeys) LEGENDS[code] = label;

function plainLegend(code) {
  if (LEGENDS[code]) return LEGENDS[code];
  const name = namesByCode.get(code)?.[0];
  if (!name) return hex(code);
  return name.replace(/^(KC|QK)_/, '').toLowerCase().split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ').replace(/^Kp /, 'Num ');
}

// What to print on a key: a main text and, for keys that do more than one thing, a second line.
function legend(code) {
  const d = decode(code);
  if (LEGENDS[code] || d.type === 'basic') return { main: plainLegend(code), sub: '' };
  switch (d.type) {
    case 'mods': return { main: plainLegend(d.code), sub: modText(d.mods) };
    case 'MT': return { main: plainLegend(d.code), sub: 'hold: ' + modText(d.mods) };
    case 'LT': return { main: plainLegend(d.code), sub: 'hold: ' + layerName(d.layer) };
    case 'LM': return { main: layerName(d.layer), sub: 'hold + ' + modText(d.mods) };
    case 'OSM': return { main: modText(d.mods), sub: 'one-shot' };
    case 'other': return { main: plainLegend(code), sub: '' };
    default: return { main: layerName(d.layer), sub: d.does };
  }
}
const labelText = code => { const l = legend(code); return l.sub ? `${l.main} (${l.sub})` : l.main; };

// Without MOUSEKEY_ENABLE only the mouse buttons work (pointing_device_keycode_handler); moving and wheel keys do nothing.
const isDeadMouseKey = code => code >= kc('QK_MOUSE_CURSOR_UP') && code <= kc('QK_MOUSE_ACCELERATION_2') &&
  !(code >= kc('MS_BTN1') && code <= kc('MS_BTN8'));

const range = (from, to) => Array.from({ length: kc(to) - kc(from) + 1 }, (_, i) => kc(from) + i);
const list = s => s.split(' ').map(kc);
const CLICK_TEXT = ['left click', 'right click', 'middle click', 'back, as in a web browser', 'forward, as in a web browser'];
// Each group: title, codes, and for some a line of help and a description per code.
const PICKER = [
  ['Special', list('KC_TRNS KC_NO QK_BOOT')],
  ['Mouse and trackball', range('MS_BTN1', 'MS_BTN5').concat(DATA.ballKeys.map(k => k.code)),
    'To drag, hold a click key and roll the ball, on a layer where rolling moves the pointer.',
    new Map([...CLICK_TEXT.map((t, i) => [kc('MS_BTN1') + i, `Hold or press: ${t}`]), ...DATA.ballKeys.map(k => [k.code, k.text])])],
  ['Letters', range('KC_A', 'KC_Z')],
  ['Numbers', range('KC_1', 'KC_0')],
  ['Symbols', list('KC_MINS KC_EQL KC_LBRC KC_RBRC KC_BSLS KC_SCLN KC_QUOT KC_GRV KC_COMM KC_DOT KC_SLSH KC_NUHS KC_NUBS ' +
    'KC_EXLM KC_AT KC_HASH KC_DLR KC_PERC KC_CIRC KC_AMPR KC_ASTR KC_LPRN KC_RPRN KC_UNDS KC_PLUS KC_LCBR KC_RCBR KC_PIPE KC_COLN KC_DQUO KC_TILD KC_LABK KC_RABK KC_QUES')],
  ['Editing and navigation', list('KC_ESC KC_TAB KC_SPC KC_ENT KC_BSPC KC_DEL KC_INS KC_LEFT KC_DOWN KC_UP KC_RGHT KC_HOME KC_END KC_PGUP KC_PGDN KC_CAPS KC_PSCR KC_SCRL KC_PAUS KC_APP')],
  ['Modifiers', list('KC_LCTL KC_LSFT KC_LALT KC_LGUI KC_RCTL KC_RSFT KC_RALT KC_RGUI')],
  ['Layers', [1, 2, 3].map(n => 0x5220 + n).concat([1, 2, 3].map(n => 0x5260 + n), [0, 1, 2, 3].map(n => 0x5200 + n))],
  ['F-keys', range('KC_F1', 'KC_F12').concat(range('KC_F13', 'KC_F24'))],
  ['Media', list('KC_MUTE KC_VOLD KC_VOLU KC_MPLY KC_MPRV KC_MNXT KC_MSTP KC_BRID KC_BRIU')],
  ['Number pad', range('KC_NUM_LOCK', 'KC_KP_DOT').concat(kc('KC_PEQL'))],
];

// Combines a picked key with the "when pressed" choice. Returns null when QMK has no code for the combination.
function compose(kind, code, { mods = 0, right = false, layer = 1 } = {}) {
  if (kind === 'plain') return code;
  const d = decode(code);
  if (code < 4) return null;                         // none and transparent cannot be combined
  if (kind === 'mods') {
    if (!mods || (d.type !== 'basic' && d.type !== 'mods')) return null;
    if (d.type === 'mods' && right) return null;     // a shifted symbol is left Shift; sides cannot be mixed
    return code | (mods | (right ? 16 : 0)) << 8;
  }
  if (d.type !== 'basic') return null;               // tap-hold keys only have room for a basic key
  if (kind === 'modtap') return mods ? 0x2000 | (mods | (right ? 16 : 0)) << 8 | code : null;
  if (kind === 'layertap') return 0x4000 | layer << 8 | code;
  throw new Error('unknown kind ' + kind);
}

// ---------------------------------------------------------------- checks
// A keymap is an array of layers; each layer has one code per key, in the order of DATA.keys.

const keyText = i => {
  const { row, col, x } = DATA.keys[i], half = DATA.rows / 2, left = row < half;
  const inRow = DATA.keys.filter(k => k.row === row).sort((a, b) => a.x - b.x).findIndex(k => k.x === x) + 1;
  return `${left ? 'left' : 'right'} half, ${row % half === half - 1 ? 'thumb row' : 'row ' + (row % half + 1)}, key ${inRow} from the left`;
};

// Which layers can be switched on starting from Base, by actually trying the layer keys that are in reach.
function reachableLayers(keymap) {
  const found = new Set([0]), seen = new Set(), todo = [{ def: 0, on: 0, held: [] }];
  while (todo.length && found.size < keymap.length && seen.size < 20000) {
    const s = todo.pop();
    const active = s.held.reduce((a, h) => a | 1 << h.layer, s.on | 1 << s.def);
    const id = [s.def, s.on, ...s.held.map(h => h.key + ':' + h.layer).sort()].join();
    if (seen.has(id)) continue;
    seen.add(id);
    for (let l = 0; l < keymap.length; l++) if (active >> l & 1) found.add(l);
    for (const h of s.held) todo.push({ ...s, held: s.held.filter(o => o !== h) });
    for (let k = 0; k < DATA.keys.length; k++) {
      if (s.held.some(h => h.key === k)) continue;   // a finger is already holding this key
      let code = 1;
      for (let l = keymap.length - 1; l >= 0 && code === 1; l--) if (active >> l & 1) code = keymap[l][k];
      if (code === 1) code = keymap[0][k];
      const { type, layer } = decode(code);
      if (layer === undefined || layer >= keymap.length) continue;
      if (['MO', 'LT', 'LM', 'TT'].includes(type)) {
        if (!(active >> layer & 1)) todo.push({ ...s, held: [...s.held, { key: k, layer }] });
      } else if (type === 'TG') todo.push({ ...s, on: s.on ^ 1 << layer });
      else if (type === 'OSL') todo.push({ ...s, on: s.on | 1 << layer });
      else if (type === 'TO') todo.push({ ...s, on: 1 << layer, held: [] });
      else if (type === 'DF' || type === 'PDF') todo.push({ ...s, def: layer });
    }
  }
  return found;
}
// Lower and Raise only: the layers the user must be able to get to.
const unreachable = keymap => { const r = reachableLayers(keymap); return [1, 2].filter(l => !r.has(l)); };

// ---------------------------------------------------------------- settings
// Trackball, light and display. Values are kept by name: a number, or [red, green, blue, white].

const isColour = d => Array.isArray(d.standard);
const sameValue = (a, b) => String(a) === String(b);
// Settings that `to` does not mention count as unchanged.
const changedSettings = (from, to) => DATA.settings.filter(d => to[d.name] !== undefined && !sameValue(from[d.name], to[d.name]));
const standardSettings = () => Object.fromEntries(DATA.settings.map(d => [d.name, d.standard]));

// ---------------------------------------------------------------- keymap file

function keymapToFile(keymap, settings) {
  return JSON.stringify({
    format: 'tetra-keymap', version: 1,
    layers: keymap.map((codes, l) => ({
      name: DATA.layerNames[l],
      keys: Object.fromEntries(DATA.keys.map((k, i) => [`${k.row},${k.col}`, hex(codes[i])])),
    })),
    ...(settings && { settings: { version: DATA.settingsVersion, values: settings } }),
  }, null, 2) + '\n';
}

// Which settings of an older version still mean the same. When TETRA_SETTINGS_VERSION goes up, add the version before it.
const OLDER_SETTINGS = { 1: d => d.id <= 20 || isColour(d) };

// Returns { keymap, settings, partial, otherVersion }. settings is null when the file has none, or has them for a
// version that can't be used (otherVersion): the keys in such a file are still good. partial: an older version, so
// settings lacks the newer ones.
function readFile(text) {
  let f;
  try { f = JSON.parse(text); } catch (e) { throw new Error('This is not a JSON file: ' + e.message); }
  if (f?.format !== 'tetra-keymap') throw new Error('This is not a Tetra keymap file ("format" is not "tetra-keymap").');
  if (f.version !== 1) throw new Error(`Unknown file version ${JSON.stringify(f.version)}; this app reads version 1.`);
  const want = DATA.layerNames.length;
  if (!Array.isArray(f.layers) || f.layers.length !== want) throw new Error(`The file must have exactly ${want} layers.`);
  const problems = [], ids = DATA.keys.map(k => `${k.row},${k.col}`);
  const keymap = f.layers.map((layer, l) => {
    const keys = layer?.keys && typeof layer.keys === 'object' ? layer.keys : {};
    for (const id of Object.keys(keys)) if (!ids.includes(id)) problems.push(`${layerName(l)}: there is no key at "${id}"`);
    return ids.map(id => {
      const v = Object.hasOwn(keys, id) ? keys[id] : undefined;
      if (v === undefined) problems.push(`${layerName(l)}: key ${id} is missing`);
      else if (typeof v !== 'string' || !/^0x[0-9a-f]{1,4}$/i.test(v)) problems.push(`${layerName(l)}: key ${id} has the bad value ${JSON.stringify(v)}`);
      else return parseInt(v, 16);
    });
  });
  const s = f.settings, current = s?.version === DATA.settingsVersion;
  const known = current ? () => true : Object.hasOwn(OLDER_SETTINGS, s?.version) ? OLDER_SETTINGS[s.version] : null;
  const otherVersion = s !== undefined && !known, partial = !!known && !current;
  let settings = null;
  if (s !== undefined && !otherVersion) {
    const values = s.values && typeof s.values === 'object' ? s.values : {};
    for (const name of Object.keys(values)) if (!DATA.settings.some(d => d.name === name && known(d))) problems.push(`Settings: unknown name "${name}"`);
    settings = {};
    for (const d of DATA.settings.filter(known)) {
      const v = Object.hasOwn(values, d.name) ? values[d.name] : undefined;
      const inRange = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
      const good = isColour(d) ? Array.isArray(v) && v.length === 4 && v.every(n => inRange(n, 0, 255)) : inRange(v, d.min, d.max);
      if (good) settings[d.name] = v;
      else problems.push(v === undefined ? `Settings: ${d.name} is missing` : `Settings: ${d.name} has the bad value ${JSON.stringify(v)}`);
    }
  }
  if (problems.length) throw new Error('Nothing was changed. Problems in the file:\n' + problems.slice(0, 8).join('\n') +
    (problems.length > 8 ? `\n... and ${problems.length - 8} more` : ''));
  return { keymap, settings, partial, otherVersion };
}

function diff(from, to) {
  const out = [];
  from.forEach((codes, layer) => codes.forEach((code, key) => {
    if (code !== to[layer][key]) out.push({ layer, key, from: code, to: to[layer][key] });
  }));
  return out;
}

// ---------------------------------------------------------------- keyboard connection

class LinkError extends Error {
  constructor(code, message) { super(message); this.name = 'LinkError'; this.code = code; }
}
const errorText = e => `${e?.name ?? 'Error'}: ${e?.message ?? e}`;
const bytesText = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join(' ');
const shortBytes = b => { let n = b.length; while (n > 6 && !b[n - 1]) n--; return bytesText(b.subarray(0, n)) + (n < b.length ? ' (rest 00)' : ''); };
const isVia = d => d.vendorId === DATA.vid && d.productId === DATA.pid &&
  d.collections.some(c => c.usagePage === RAW_USAGE_PAGE && c.usage === RAW_USAGE);
const describe = d => `"${d.productName}" ${hex(d.vendorId)}:${hex(d.productId)}, ` +
  (d.collections.length ? 'collections ' + d.collections.map(c => `${hex(c.usagePage)}/${hex(c.usage, 2)}`).join(', ') : 'no collections') +
  (isVia(d) ? '  <- the VIA interface' : '');

// States: no-webhid, insecure, not-authorised, connecting, ready, unplugged, open-failed, no-reply, link-failed
class Link {
  constructor({ hid, secure, log, onState, timeout = 1500, resetTimeout = 8000, retryDelay = 500 }) {
    Object.assign(this, { hid, secure, log, onState, timeout, resetTimeout, retryDelay });
    this.session = null;
    this.state = 'connecting';
  }
  setState(state, detail = '') { this.state = state; this.onState(state, detail); }

  async start() {
    this.log(`Secure context: ${this.secure ? 'yes' : 'NO'}`);
    this.log(`WebHID (navigator.hid): ${this.hid ? 'available' : 'NOT available'}`);
    if (!this.hid) return this.setState(this.secure ? 'no-webhid' : 'insecure');
    this.hid.addEventListener('connect', ({ device }) => {
      this.log('Plugged in: ' + describe(device));
      if (isVia(device) && !this.session) this.connect(device);
    });
    this.hid.addEventListener('disconnect', ({ device }) => {
      this.log('Unplugged: ' + describe(device));
      if (this.session?.device === device) this.end('unplugged');
    });
    let devices;
    try { devices = await this.hid.getDevices(); }
    catch (e) { this.log('getDevices() failed: ' + errorText(e)); return this.setState('link-failed', errorText(e)); }
    this.log(`Devices this page may already use: ${devices.length}`);
    devices.forEach(d => this.log('  ' + describe(d)));
    if (this.session) return;                        // plugged in while we were asking
    const device = devices.find(isVia);
    if (device) return this.connect(device);
    this.setState('not-authorised');
  }

  // Must be called from a click: the browser only then shows its device list.
  async choose() {
    if (this.session || !this.hid) return;
    this.log(`Asking the browser for ${hex(DATA.vid)}:${hex(DATA.pid)}, usage page ${hex(RAW_USAGE_PAGE)}, usage ${hex(RAW_USAGE, 2)}`);
    let devices;
    try {
      devices = await this.hid.requestDevice({ filters: [{ vendorId: DATA.vid, productId: DATA.pid, usagePage: RAW_USAGE_PAGE, usage: RAW_USAGE }] });
    } catch (e) { this.log('requestDevice() failed: ' + errorText(e)); return this.setState('link-failed', errorText(e)); }
    this.log(`Devices chosen: ${devices.length}`);
    devices.forEach(d => this.log('  ' + describe(d)));
    // One keyboard can come back as several devices (keyboard, media keys, VIA); only one of them answers.
    const device = devices.find(isVia);
    if (this.session) return;
    if (device) return this.connect(device);
    this.setState('not-authorised', devices.length ? 'The chosen device has no VIA interface.' : 'No device was chosen.');
  }

  async connect(device) {
    if (this.session) return;                        // open() must never run twice
    const s = this.session = { device, ended: false, pending: null, queue: Promise.resolve() };
    s.onReport = e => this.received(s, e);
    this.setState('connecting');
    device.addEventListener('inputreport', s.onReport);
    // Right after plugging in, Linux may set the permission a moment later than the browser sees the device.
    for (let attempt = 1; !device.opened; attempt++) {
      let timer;
      try {
        this.log(`open(): attempt ${attempt}`);
        await Promise.race([device.open(), new Promise((_, no) => {
          timer = setTimeout(() => no(new LinkError('open', 'open() did not finish within 5 seconds')), 5000);
        })]);
        clearTimeout(timer);
        if (s.ended) return;
        this.log('open(): done');
      } catch (e) {
        clearTimeout(timer);
        if (s.ended) return;
        this.log(`open(): FAILED, ${errorText(e)}`);
        if (attempt >= 3 || e.code === 'open') return this.end('open-failed', errorText(e));
        await sleep(this.retryDelay);
        if (s.ended) return;
      }
    }
    try {
      const p = await this.request([CMD.protocol], { show: true });
      const version = p[1] << 8 | p[2];
      this.log(`VIA protocol ${version}` + (version === VIA_PROTOCOL ? '' : ` (this app was written for ${VIA_PROTOCOL})`));
      const n = (await this.request([CMD.layerCount], { show: true }))[1];
      this.log(`Layers: ${n}`);
      if (n !== DATA.layerNames.length) throw new LinkError('layers', `The keyboard has ${n} layers; this app expects ${DATA.layerNames.length}.`);
      if (!s.ended) this.setState('ready');
    } catch (e) { this.fail(e, s); }
  }

  // Ends the session after an error that the connection cannot recover from.
  fail(e, s = this.session) {
    if (!s || s.ended) return;
    this.log('Stopped: ' + errorText(e));
    this.end(e.code === 'timeout' ? 'no-reply' : 'link-failed', e.message);
  }

  end(state, detail) {
    const s = this.session;
    if (!s) return;
    s.ended = true;
    this.session = null;
    s.device.removeEventListener('inputreport', s.onReport);
    s.pending?.reject(new LinkError('ended', 'The keyboard was disconnected.'));
    if (state !== 'unplugged') s.device.close().catch(() => {});
    this.setState(state, detail);
  }

  received(s, e) {
    const reply = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    const p = s.pending;
    const ours = p && (reply[0] === p.data[0] || reply[0] === CMD.unhandled) &&
      p.data.subarray(1, ECHOED[p.data[0]]).every((b, i) => reply[i + 1] === b);
    if (ours) p.resolve(reply);
    else this.log(`Ignored a reply that does not belong to the current request: ${shortBytes(reply)}`);
  }

  // One request at a time: each waits for the reply (or timeout) of the one before.
  // Every command used here can safely be sent twice, so a lost reply is tried once more.
  request(bytes, opts = {}) {
    const s = this.session;
    if (!s) return Promise.reject(new LinkError('ended', 'The keyboard is not connected.'));
    const run = async () => {
      for (let attempt = 1; ; attempt++) {
        try { return await this.exchange(s, bytes, opts); }
        catch (e) {
          if (e.code !== 'timeout' || attempt === 2) throw e;
          this.log('Sending it once more');
        }
      }
    };
    const result = s.queue.then(run);
    s.queue = result.catch(() => {});
    return result;
  }

  async exchange(s, bytes, { timeout = this.timeout, show = false } = {}) {
    if (s.ended) throw new LinkError('ended', 'The keyboard was disconnected.');
    if (!s.device.opened) throw new LinkError('closed', 'The device is not open.');
    const data = new Uint8Array(REPORT_SIZE);
    data.set(bytes);
    if (show) this.log(`Sent:  ${shortBytes(data)}`);
    const t0 = performance.now();
    let timer;
    try {
      const reply = await new Promise((resolve, reject) => {
        s.pending = { data, resolve, reject };
        timer = setTimeout(() => reject(new LinkError('timeout', `No reply to command ${hex(bytes[0], 2)} within ${timeout} ms.`)), timeout);
        s.device.sendReport(0, data).catch(e => reject(new LinkError('send', `sendReport() failed, ${errorText(e)}`)));
      });
      if (show) this.log(`Reply: ${shortBytes(reply)}, after ${(performance.now() - t0).toFixed(1)} ms`);
      if (reply[0] === CMD.unhandled) throw new LinkError('unhandled', `The keyboard does not know command ${hex(bytes[0], 2)}.`);
      return reply;
    } catch (e) {
      if (e.code !== 'ended') this.log(`Request ${shortBytes(data)}: ${e.message}`);
      throw e;
    } finally {
      clearTimeout(timer);
      s.pending = null;
    }
  }

  async readKey(layer, key) {
    const { row, col } = DATA.keys[key];
    const r = await this.request([CMD.getKey, layer, row, col]);
    return r[4] << 8 | r[5];
  }
  async readKeymap() {
    const t0 = performance.now(), keymap = [];
    for (let l = 0; l < DATA.layerNames.length; l++) {
      keymap.push([]);
      for (let k = 0; k < DATA.keys.length; k++) keymap[l].push(await this.readKey(l, k));
    }
    this.log(`Read ${keymap.length} layers of ${DATA.keys.length} keys in ${Math.round(performance.now() - t0)} ms`);
    return keymap;
  }
  // Returns what the keyboard has stored afterwards. The reply to a write is only an echo and proves nothing.
  async writeKey(layer, key, code) {
    const { row, col } = DATA.keys[key];
    await this.request([CMD.setKey, layer, row, col, code >> 8, code & 0xFF]);
    const stored = await this.readKey(layer, key);
    this.log(`Wrote ${layerName(layer)} ${row},${col}: ${hex(code)} ${qmkName(code)}; read back ${hex(stored)}${stored === code ? '' : '  <- DIFFERENT'}`);
    return stored;
  }
  // null: this firmware has no settings, or another version of them.
  async readSettings() {
    let r;
    try { r = await this.request([CMD.getValue, 0, 0], { show: true }); }
    catch (e) {
      if (e.code !== 'unhandled') throw e;
      this.log('This firmware has no settings');
      return null;
    }
    const version = r[3] << 8 | r[4];
    this.log(`Settings version ${version}` + (version === DATA.settingsVersion ? '' : `, but this app needs ${DATA.settingsVersion}: settings not used`));
    if (version !== DATA.settingsVersion) return null;
    const values = {};
    for (const d of DATA.settings) values[d.name] = await this.readSetting(d);
    this.log(`Read ${DATA.settings.length} settings`);
    return values;
  }
  async readSetting(d) { return this.settingValue(d, await this.request([CMD.getValue, 0, d.id])); }
  settingValue(d, r) { return isColour(d) ? [...r.subarray(3, 7)] : r[3] << 8 | r[4]; }
  // Works at once, but is lost at power-off until saveSettings(). Returns the value the keyboard now uses.
  async writeSetting(d, value) {
    const bytes = isColour(d) ? value : [value >> 8, value & 0xFF];
    const now = this.settingValue(d, await this.request([CMD.setValue, 0, d.id, ...bytes]));
    const expected = isColour(d) ? value : Math.min(d.max, Math.max(d.min, value));
    // Another value could be the late reply to an earlier change of the same setting: ask, to be sure.
    return sameValue(now, expected) ? now : this.readSetting(d);
  }
  async saveSettings() { await this.request([CMD.saveValues, 0], { timeout: this.resetTimeout, show: true }); }
  async standardSettings() {
    await this.request([CMD.setValue, 0, 255], { show: true });
    return this.readSettings();
  }
  async resetKeymap() {
    await this.request([CMD.resetKeymap], { timeout: this.resetTimeout, show: true });
    return this.readKeymap();
  }
}

globalThis.Tetra = { DATA, CMD, hex, kc, qmkName, legend, labelText, layerName, isDeadMouseKey, PICKER, compose, keyText,
  reachableLayers, unreachable, isColour, sameValue, changedSettings, standardSettings, keymapToFile, readFile, diff, Link, errorText, RAW_USAGE_PAGE, RAW_USAGE };
})();
