// A pretend Tetra for testing: loaded by index.html?mock=1 and by test.js, never in normal use.
// Follows quantum/via.c, dynamic_keymap.c and nvm_dynamic_keymap.c as built for this keyboard, and the settings
// protocol in tetra_settings.h. oldFirmware: no settings, as before that file existed.
(() => {
'use strict';
const DATA = globalThis.TETRA_DATA;

class MockDevice extends EventTarget {
  constructor(hid, collections) {
    super();
    Object.assign(this, { hid, collections, vendorId: DATA.vid, productId: DATA.pid, productName: 'Tetra (mock)', opened: false, busy: false, gone: false });
  }
  async open() {
    this.hid.opens++;
    if (this.opened || this.opening) throw new DOMException('An operation that changes the device state is in progress.', 'InvalidStateError');
    this.opening = true;
    await new Promise(r => setTimeout(r, 5));
    this.opening = false;
    if (this.gone || this.hid.failOpens > 0) { this.hid.failOpens--; throw new DOMException('Failed to open the device.', 'NotAllowedError'); }
    this.opened = true;
  }
  async close() { this.opened = false; }
  async sendReport(id, bytes) {
    const hid = this.hid;
    if (!this.opened) { hid.violations.push('sent before open() finished'); throw new DOMException('The device must be opened first.', 'InvalidStateError'); }
    if (id !== 0 || bytes.length !== 32) hid.violations.push('wrong report id or size');
    if (this.busy) hid.violations.push('sent before the previous reply');
    if (this.gone || hid.failSend) throw new DOMException('Failed to write the report.', 'NotAllowedError');
    const reply = hid.keyboard(Uint8Array.from(bytes));
    hid.requests++;
    if (hid.unplugAfter && !--hid.unplugAfter) return hid.unplug();
    if (hid.silent) return;
    if (hid.lateNext) { const ms = hid.lateNext; hid.lateNext = 0; setTimeout(() => this.reply(reply), ms); return; }
    this.busy = true;
    const send = () => { this.busy = false; this.reply(reply); };
    hid.delay ? setTimeout(send, hid.delay) : queueMicrotask(send);
  }
  reply(bytes) {
    if (this.gone) return;
    this.dispatchEvent(Object.assign(new Event('inputreport'), { device: this, reportId: 0, data: new DataView(bytes.buffer) }));
  }
}

class MockHid extends EventTarget {
  constructor({ authorised = true, delay = 0, oldFirmware = false } = {}) {
    super();
    Object.assign(this, { authorised, delay, oldFirmware, settingsVersion: DATA.settingsVersion, sets: 0, opens: 0, requests: 0, failOpens: 0, failSend: false, silent: false, lateNext: 0, unplugAfter: 0,
      keepsPermission: true, stuckKey: null, violations: [], plugged: false });
    this.saved = this.standard();
    this.reset();
    this.plug();
  }
  reset() { // the whole matrix, big endian, as in the keyboard's storage
    this.memory = new Uint8Array(4 * DATA.rows * DATA.cols * 2);
    DATA.standard.forEach((codes, l) => codes.forEach((code, i) => this.set(l, DATA.keys[i].row, DATA.keys[i].col, code)));
  }
  address(l, r, c) { return l < 4 && r < DATA.rows && c < DATA.cols ? ((l * DATA.rows + r) * DATA.cols + c) * 2 : -1; }
  set(l, r, c, code) {
    const a = this.address(l, r, c);
    if (a < 0 || this.stuckKey === `${l},${r},${c}`) return;      // out of range is ignored, but still echoed
    this.memory[a] = code >> 8; this.memory[a + 1] = code & 0xFF;
  }
  standard() { return Object.fromEntries(DATA.settings.map(s => [s.id, [].concat(s.standard)])); }
  settings(d) { // via_custom_value_command_kb()
    const [cmd, channel, id] = d, set = cmd === 0x07, s = DATA.settings.find(x => x.id === id);
    if (this.oldFirmware || channel !== 0) d[0] = 0xFF;
    else if (cmd === 0x09) this.saved = structuredClone(this.live);
    else if (id === 0 && !set) { d[3] = this.settingsVersion >> 8; d[4] = this.settingsVersion & 0xFF; }
    else if (id === 255 && set) this.live = this.standard();
    else if (!s) d[0] = 0xFF;
    else if (Array.isArray(s.standard)) {
      if (set) { this.live[id] = [...d.subarray(3, 7)]; this.sets++; }
      d.set(this.live[id], 3);
    } else {
      if (set) { this.live[id] = [Math.max(s.min, Math.min(s.max, d[3] << 8 | d[4]))]; this.sets++; }
      d[3] = this.live[id][0] >> 8; d[4] = this.live[id][0] & 0xFF;
    }
  }
  keyboard(d) { // raw_hid_receive()
    switch (d[0]) {
      case 0x01: d[1] = 0x00; d[2] = 0x0D; break;
      case 0x04: { const a = this.address(d[1], d[2], d[3]); d[4] = a < 0 ? 0 : this.memory[a]; d[5] = a < 0 ? 0 : this.memory[a + 1]; break; }
      case 0x05: this.set(d[1], d[2], d[3], d[4] << 8 | d[5]); break;
      case 0x06: this.reset(); break;
      case 0x07: case 0x08: case 0x09: this.settings(d); break;
      case 0x11: d[1] = 4; break;
      default: d[0] = 0xFF;                                       // this app uses no other command
    }
    return d;
  }
  // Like Linux, one keyboard shows up as several devices; only the last one speaks VIA.
  plug() {
    this.plugged = true;
    this.live = structuredClone(this.saved);                      // power-off forgets what was not saved
    this.devices = [
      new MockDevice(this, [{ usagePage: 1, usage: 6 }]),
      new MockDevice(this, [{ usagePage: 1, usage: 0x80 }, { usagePage: 0x0C, usage: 1 }]),
      new MockDevice(this, [{ usagePage: 0xFF60, usage: 0x61 }]),
    ];
    if (this.authorised) for (const d of this.devices) this.dispatchEvent(Object.assign(new Event('connect'), { device: d }));
  }
  unplug() {
    this.plugged = false;
    for (const d of this.devices) {
      d.gone = true; d.opened = false;
      if (this.authorised) this.dispatchEvent(Object.assign(new Event('disconnect'), { device: d }));
    }
    if (!this.keepsPermission) this.authorised = false;
  }
  async getDevices() { return this.plugged && this.authorised ? this.devices : []; }
  async requestDevice({ filters: [f] }) {
    const match = this.plugged && this.devices.some(d => d.vendorId === f.vendorId && d.productId === f.productId &&
      d.collections.some(c => c.usagePage === f.usagePage && c.usage === f.usage));
    if (!match) return [];
    this.authorised = true;
    return this.devices;
  }
}
globalThis.MockHid = MockHid;
})();
