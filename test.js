// node test.js : runs core.js against the pretend keyboard in mock.js. Touches no real device.
'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
require('./data.js'); require('./core.js'); require('./settings.js'); require('./mock.js');
const T = Tetra, D = T.DATA;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function setup(options = {}, tweak = () => {}) {
  const hid = new MockHid(options), lines = [], states = [];
  tweak(hid);
  const link = new T.Link({ hid, secure: true, log: t => lines.push(t), onState: s => states.push(s), timeout: 40, resetTimeout: 200, retryDelay: 5 });
  await link.start();
  return { hid, link, states, has: t => lines.some(l => l.includes(t)), lines };
}
async function until(check) { for (let i = 0; i < 200 && !check(); i++) await sleep(5); assert.ok(check(), 'timed out waiting'); }
const at = (layer, row, col) => D.standard[layer][D.keys.findIndex(k => k.row === row && k.col === col)];

test('data: 44 keys, 4 layers, base Q is 0x0014', () => {
  assert.equal(D.keys.length, 44); assert.equal(D.standard.length, 4);
  assert.equal(at(0, 0, 1), 0x0014);
  assert.equal(new Set(D.keys.map(k => `${k.row},${k.col}`)).size, 44);
});

test('every key in keymap.c has a name and a readable label', () => {
  for (const code of new Set(D.standard.flat())) {
    assert.doesNotMatch(T.labelText(code), /0x|undefined/, T.hex(code));
    assert.doesNotMatch(T.qmkName(code), /0x|undefined/, T.hex(code));
  }
  assert.equal(T.qmkName(at(1, 0, 1)), 'LGUI(LCTL(KC_Q))'); assert.equal(T.labelText(at(1, 0, 1)), 'Q (Ctrl+Gui)');
  assert.equal(T.labelText(at(1, 0, 4)), '4 (Ctrl+Shift+Gui)');
  assert.equal(T.qmkName(at(0, 3, 3)), 'MO(1)'); assert.equal(T.labelText(at(0, 3, 3)), 'Lower (hold)');
  assert.equal(T.qmkName(at(3, 0, 0)), 'QK_BOOT'); assert.equal(T.labelText(1), '▽'); assert.equal(T.labelText(0), 'none');
  assert.equal(T.labelText(0x7FFF), '0x7FFF'); assert.equal(T.qmkName(0x00C9), '0x00C9');
});

test('composed codes match the QMK macros', () => {
  const a = T.kc('KC_A');
  assert.equal(T.compose('mods', a, { mods: 9 }), 0x0904);
  assert.equal(T.compose('mods', a, { mods: 1, right: true }), 0x1104);
  assert.equal(T.compose('mods', T.kc('KC_LPRN'), { mods: 1 }), 0x0326);
  assert.equal(T.compose('modtap', a, { mods: 2 }), 0x2204);
  assert.equal(T.compose('modtap', a, { mods: 2, right: true }), 0x3204);
  assert.equal(T.compose('layertap', T.kc('KC_SPC'), { layer: 2 }), 0x422C);
  assert.equal(T.qmkName(0x422C), 'LT(2, KC_SPC)'); assert.equal(T.qmkName(0x3204), 'MT(MOD_RSFT, KC_A)');
  for (const [kind, code, o] of [['modtap', T.kc('KC_LPRN'), { mods: 1 }], ['layertap', 0x5221, {}], ['mods', a, {}], ['mods', 1, { mods: 1 }], ['mods', T.kc('KC_LPRN'), { mods: 1, right: true }]])
    assert.equal(T.compose(kind, code, o), null);
  const offered = T.PICKER.flatMap(g => g[1]);
  assert.ok(!offered.some(T.isDeadMouseKey));
  assert.deepEqual(offered.filter(c => c >= 0xCD && c <= 0xDF), [0xD1, 0xD2, 0xD3, 0xD4, 0xD5], 'only mouse buttons');
});

test('Lower/Raise reachability', () => {
  const change = (...edits) => { const m = D.standard.map(l => [...l]); for (const [l, r, c, code] of edits) m[l][D.keys.findIndex(k => k.row === r && k.col === c)] = code; return m; };
  assert.deepEqual(T.unreachable(D.standard), []);
  assert.deepEqual(T.unreachable(change([0, 3, 3, 4])), [1]);
  assert.deepEqual(T.unreachable(change([0, 7, 3, 4])), [2]);
  assert.deepEqual(T.unreachable(change([0, 3, 3, 4], [0, 7, 3, 4])), [1, 2]);
  assert.deepEqual(T.unreachable(change([0, 3, 3, 4], [0, 0, 0, 0x5261])), [], 'TG(1) elsewhere is enough');
  assert.deepEqual(T.unreachable(change([0, 3, 3, 4], [0, 0, 0, 0x412C])), [], 'LT(1, ...) is enough');
  assert.deepEqual(T.unreachable(change([0, 3, 3, 4], [2, 0, 0, 0x5221])), [], 'by way of Raise');
  assert.deepEqual(T.unreachable(change([0, 3, 3, 4], [2, 7, 3, 0x5221])), [1], 'the key being held cannot be pressed');
  assert.deepEqual([...T.reachableLayers(D.standard)].sort(), [0, 1, 2, 3]);
});

test('connects to the right interface and reads all 4 layers', async () => {
  const { hid, link, states, has } = await setup();
  assert.equal(link.state, 'ready');
  assert.deepEqual(states, ['connecting', 'ready']);
  assert.deepEqual(await link.readKeymap(), D.standard);
  assert.ok(has('Secure context: yes') && has('available') && has('0xFF60/0x61') && has('open(): done') && has('Sent:  01') && has('Reply: 01 00 0d'));
  assert.deepEqual(hid.violations, []);
});

test('write and read back; many requests at once stay in order', async () => {
  const { hid, link } = await setup({ delay: 1 });
  assert.equal(await link.writeKey(1, 5, 0x0904), 0x0904);
  assert.equal(await link.readKey(1, 5), 0x0904);
  const all = await Promise.all(D.keys.map((_, k) => link.readKey(0, k)));
  assert.deepEqual(all, D.standard[0]);
  assert.deepEqual(hid.violations, []);
});

test('a write that the keyboard does not keep is noticed', async () => {
  const { hid, link } = await setup();
  hid.stuckKey = '0,0,1';
  assert.equal(await link.writeKey(0, 1, 0x0005), 0x0014);
});

test('export and import round trip', async () => {
  const { hid, link } = await setup();
  await link.writeKey(0, 1, 0x0005); await link.writeKey(3, 43, 0x7E40);
  const saved = await link.readKeymap(), file = T.keymapToFile(saved);
  await link.resetKeymap();
  const changes = T.diff(await link.readKeymap(), T.readFile(file).keymap);
  assert.equal(changes.length, 2);
  for (const c of changes) assert.equal(await link.writeKey(c.layer, c.key, c.to), c.to);
  assert.deepEqual(await link.readKeymap(), saved);
  assert.deepEqual(hid.violations, []);
});

test('bad keymap files are refused', () => {
  const good = () => JSON.parse(T.keymapToFile(D.standard));
  const bad = edit => { const f = good(); edit(f); return () => T.readFile(JSON.stringify(f)); };
  assert.throws(() => T.readFile('hello'), /not a JSON file/);
  assert.throws(() => T.readFile('null'), /not a Tetra keymap/);
  assert.throws(bad(f => { f.version = 2; }), /version/);
  assert.throws(bad(f => { f.layers.pop(); }), /4 layers/);
  assert.throws(bad(f => { f.layers[0] = null; }), /missing/);
  assert.throws(bad(f => { delete f.layers[2].keys['0,1']; }), /Raise: key 0,1 is missing/);
  assert.throws(bad(f => { f.layers[0].keys['3,0'] = '0x0004'; }), /no key at "3,0"/);
  for (const v of ['0x12345', 'KC_A', 20, '', null]) assert.throws(bad(f => { f.layers[0].keys['0,1'] = v; }), /bad value/);
});

test('reset', async () => {
  const { link } = await setup();
  await link.writeKey(0, 0, 0); await link.writeKey(2, 9, 0x1234);
  assert.deepEqual(await link.resetKeymap(), D.standard);
});

test('unplug in the middle of reading, then replug', async () => {
  const { hid, link, states } = await setup({ delay: 1 });
  hid.unplugAfter = 20;
  await assert.rejects(link.readKeymap(), { code: 'ended' });
  assert.equal(link.state, 'unplugged');
  await assert.rejects(link.readKey(0, 0), { code: 'ended' });
  hid.failOpens = 1;                                  // Linux: permission arrives a moment after the device
  hid.plug();
  await until(() => link.state === 'ready');
  assert.deepEqual(await link.readKeymap(), D.standard);
  assert.ok(!states.includes('open-failed'));
  assert.deepEqual(hid.violations, []);
});

test('replug when the browser forgets the permission: Connect works', async () => {
  const { hid, link } = await setup({}, h => { h.keepsPermission = false; });
  hid.unplug(); hid.plug();
  await sleep(20);
  assert.equal(link.state, 'unplugged');
  await link.choose();
  assert.equal(link.state, 'ready');
});

test('unplugged while open() is running', async () => {
  const hid = new MockHid(), states = [];
  const link = new T.Link({ hid, secure: true, log() {}, onState: s => states.push(s), retryDelay: 5 });
  const starting = link.start();
  await sleep(1); hid.unplug(); await starting; await sleep(30);
  assert.deepEqual(states, ['connecting', 'unplugged']);
});

test('not authorised, then Connect; and Connect with nothing plugged in', async () => {
  const { hid, link } = await setup({ authorised: false });
  assert.equal(link.state, 'not-authorised'); assert.equal(hid.opens, 0);
  hid.unplug(); await link.choose(); assert.equal(link.state, 'not-authorised');
  hid.plug(); await link.choose(); assert.equal(link.state, 'ready');
});

test('open() failing', async () => {
  const { hid, link, has } = await setup({}, h => { h.failOpens = Infinity; });
  assert.equal(link.state, 'open-failed'); assert.equal(hid.opens, 3); assert.equal(hid.requests, 0);
  assert.ok(has('NotAllowedError: Failed to open the device.'));
  hid.failOpens = 0; await link.choose(); assert.equal(link.state, 'ready');
});

test('opened but no reply', async () => {
  const { hid, link, has } = await setup({}, h => { h.silent = true; });
  assert.equal(link.state, 'no-reply'); assert.ok(has('No reply to command 0x01'));
  hid.silent = false; await link.choose(); assert.equal(link.state, 'ready');
});

test('sendReport() failing', async () => {
  const { link, has } = await setup({}, h => { h.failSend = true; });
  assert.equal(link.state, 'link-failed'); assert.ok(has('sendReport() failed, NotAllowedError: Failed to write the report.'));
});

test('no WebHID, and insecure address', async () => {
  for (const [secure, state] of [[true, 'no-webhid'], [false, 'insecure']]) {
    const link = new T.Link({ hid: undefined, secure, log() {}, onState() {} });
    await link.start(); assert.equal(link.state, state);
  }
});

test('late and foreign replies are not mistaken for the current one', async () => {
  const { hid, link, has } = await setup();
  hid.lateNext = 60;                                  // first try times out at 40 ms; its reply comes during later reads
  assert.equal(await link.readKey(0, 1), 0x0014);
  hid.delay = 5;
  const reads = Promise.all(D.keys.map((_, k) => link.readKey(1, k)));
  await sleep(2); hid.devices[2].reply(Uint8Array.from([4, 0, 0, 1, 0xAB, 0xCD, ...Array(26).fill(0)]));
  assert.deepEqual(await reads, D.standard[1]);
  assert.ok(has('Ignored a reply'));
});

const setting = name => D.settings.find(d => d.name === name);

test('settings: every one has words, and each default is within its range', () => {
  assert.deepEqual(D.settings.map(d => d.name).sort(), Object.keys(T.SETTING_WORDS).sort());
  for (const d of D.settings) {
    assert.doesNotMatch(T.settingTitle(d) + T.settingText(d, d.standard), /undefined|NaN/);
    if (!T.isColour(d)) assert.ok(d.min <= d.standard && d.standard <= d.max, d.name);
  }
  assert.equal(T.settingText(setting('LIGHT_IDLE_S'), 0), 'never off'); assert.equal(T.settingText(setting('DISPLAY_OFF_S'), 90), '1 minute 30 seconds');
});

test('settings: read, set, clamp, save, power-off, defaults', async () => {
  const { hid, link } = await setup();
  assert.deepEqual(await link.readSettings(), T.standardSettings());
  assert.equal(await link.writeSetting(setting('DISPLAY_OFF_S'), 7200), 7200);
  assert.equal(await link.writeSetting(setting('SPEED'), 99), 10);
  assert.equal(await link.writeSetting(setting('QUOTE_EVERY_S'), 0), 5);
  assert.deepEqual(await link.writeSetting(setting('LIGHT_FUNC'), [1, 2, 3, 255]), [1, 2, 3, 255]);
  hid.unplug(); hid.plug(); await until(() => link.state === 'ready');
  assert.deepEqual(await link.readSettings(), T.standardSettings(), 'not saved, so gone');
  await link.writeSetting(setting('SPEED'), 7); await link.saveSettings(); await link.writeSetting(setting('ACCEL'), 5);
  hid.unplug(); hid.plug(); await until(() => link.state === 'ready');
  assert.deepEqual(await link.readSettings(), { ...T.standardSettings(), SPEED: 7 });
  assert.deepEqual(await link.standardSettings(), T.standardSettings());
  hid.unplug(); hid.plug(); await until(() => link.state === 'ready');
  assert.equal((await link.readSettings()).SPEED, 7, 'defaults are not saved by themselves');
  assert.deepEqual(hid.violations, []);
});

test('settings: bytes on the wire', () => {
  const hid = new MockHid(), say = (...b) => [...hid.keyboard(Uint8Array.from([...b, ...Array(32 - b.length).fill(0)])).subarray(0, 7)];
  assert.deepEqual(say(8, 0, 0), [8, 0, 0, 0, D.settingsVersion, 0, 0]);
  assert.deepEqual(say(7, 0, 18, 0x1C, 0x20), [7, 0, 18, 0x1C, 0x20, 0, 0]);
  assert.deepEqual(say(8, 0, 32), [8, 0, 32, ...setting('LIGHT_BASE').standard]);
  for (const b of [[8, 0, 99], [8, 0, 255], [7, 0, 0], [8, 1, 1]]) assert.equal(say(...b)[0], 0xFF, b.join());
});

test('settings: old firmware and another version', async () => {
  const old = await setup({ oldFirmware: true });
  assert.equal(await old.link.readSettings(), null); assert.equal(old.link.state, 'ready');
  assert.deepEqual(await old.link.readKeymap(), D.standard);
  const other = await setup({}, h => { h.settingsVersion = D.settingsVersion + 1; });
  assert.equal(await other.link.readSettings(), null); assert.ok(other.has('settings not used'));
});

test('settings: a late reply to an earlier change is not taken for the new value', async () => {
  const { hid, link } = await setup();
  const write = v => link.writeSetting(setting('SPEED'), v);
  hid.lateNext = 50;                                  // times out at 40 ms, sent again, then the late reply of 5 arrives
  await write(5);
  hid.delay = 20;
  assert.equal(await write(8), 8);
  hid.devices[2].reply(Uint8Array.from([7, 0, 1, 0, 5, ...Array(27).fill(0)]));
  const p = write(9);
  await sleep(1); hid.devices[2].reply(Uint8Array.from([7, 0, 1, 0, 5, ...Array(27).fill(0)]));
  assert.equal(await p, 9);
});

test('settings in the file: round trip, older files, bad values, other version', () => {
  const values = { ...T.standardSettings(), SPEED: 9, LIGHT_BASE: [1, 2, 3, 4] };
  assert.deepEqual(T.readFile(T.keymapToFile(D.standard, values)).settings, values);
  assert.equal(T.readFile(T.keymapToFile(D.standard)).settings, null);
  assert.ok(!('settings' in JSON.parse(T.keymapToFile(D.standard, null))));
  const edit = f => { const x = JSON.parse(T.keymapToFile(D.standard, values)); f(x.settings); return () => T.readFile(JSON.stringify(x)); };
  for (const v of [11, 0, 1.5, '3', null]) assert.throws(edit(s => { s.values.SPEED = v; }), /SPEED has the bad value/);
  for (const v of [[1, 2, 3], [1, 2, 3, 256], 5]) assert.throws(edit(s => { s.values.LIGHT_BASE = v; }), /LIGHT_BASE has the bad value/);
  assert.throws(edit(s => { delete s.values.ACCEL; }), /ACCEL is missing/);
  assert.throws(edit(s => { s.values.TURBO = 1; }), /unknown name "TURBO"/);
  const other = edit(s => { s.version = 99; })();
  assert.equal(other.settings, null); assert.ok(other.otherVersion); assert.deepEqual(other.keymap, D.standard);
});

test('trackball keys: in the picker with a description, labelled, plain only', () => {
  const [title, codes, , texts] = T.PICKER[1];
  assert.equal(title, 'Mouse and trackball');
  assert.deepEqual(codes.map(T.labelText), ['Left Click', 'Right Click', 'Middle Click', 'Mouse Back', 'Mouse Fwd', ...D.ballKeys.map(k => k.label)]);
  assert.ok(codes.every(c => texts.get(c)));
  for (const k of D.ballKeys) {
    assert.equal(T.qmkName(k.code), k.name);
    assert.equal(T.compose('plain', k.code), k.code);
    for (const kind of ['mods', 'modtap', 'layertap']) assert.equal(T.compose(kind, k.code, { mods: 1 }), null);
  }
});

test('settings words cover every choice', () => {
  for (const d of D.settings) if (T.SETTING_WORDS[d.name].control === 'choice') assert.equal(T.SETTING_WORDS[d.name].choices.length, d.max + 1, d.name);
});

test('a file with settings version 1: old settings are taken, the new ones are left alone', () => {
  const v1 = () => {
    const f = JSON.parse(T.keymapToFile(D.standard, { ...T.standardSettings(), SPEED: 9, BALL_FUNC: 3 }));
    f.settings.version = 1;
    for (const d of D.settings) if (d.id > 20 && !T.isColour(d)) delete f.settings.values[d.name];
    return f;
  };
  const r = T.readFile(JSON.stringify(v1()));
  assert.ok(r.partial && !r.otherVersion); assert.equal(Object.keys(r.settings).length, 24);
  const onKeyboard = { ...T.standardSettings(), PRESS_LOWER: 2, SLOW_MOD: 0 };
  assert.deepEqual(T.changedSettings(onKeyboard, r.settings).map(d => d.name), ['SPEED', 'BALL_FUNC']);
  const missing = v1(); delete missing.settings.values.ACCEL;
  assert.throws(() => T.readFile(JSON.stringify(missing)), /ACCEL is missing/);
  const extra = v1(); extra.settings.values.SLOW_MOD = 1;
  assert.throws(() => T.readFile(JSON.stringify(extra)), /unknown name "SLOW_MOD"/);
});
