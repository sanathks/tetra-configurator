// The Trackball and Display sections. Names, ranges and defaults come from data.js (tetra_settings.h); this file only
// adds the words. Talking to the keyboard is in core.js.
(() => {
'use strict';
const T = Tetra;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const duration = s => [[Math.floor(s / 3600), 'hour'], [Math.floor(s / 60) % 60, 'minute'], [s % 60, 'second']]
  .filter(([n]) => n).map(([n, w]) => plural(n, w)).join(' ');
const seconds = (label, zero) => ({ label, control: 'seconds', zero, text: v => (v ? duration(v) : zero) });
const onOff = label => ({ label, control: 'check', text: v => (v ? 'on' : 'off') });
const choice = (label, choices) => ({ label, control: 'choice', choices, text: () => '' });
const ROLLING = ['moves the pointer', 'scrolls', 'changes the volume', 'does nothing', 'moves the pointer slowly'];
const PRESSING = ['nothing', 'left click', 'right click', 'middle click', 'back', 'forward', 'drag lock'];
const HELD = ['no key', 'Left Ctrl', 'Left Shift', 'Left Alt', 'Left Gui (Cmd)', 'Right Ctrl', 'Right Shift', 'Right Alt', 'Right Gui (Cmd)'];
const slider = (label, text, reversed = false) => ({ label, control: 'slider', text, reversed });
const colour = label => ({ label, control: 'colour', text: ([r, g, b, w]) => `red ${r}, green ${g}, blue ${b}, white ${w}` });

const PAGES = {
  trackball: [
    ['The ball on each layer', 'What a press does is decided when you press. Drag lock: one press holds the left click; the next drag-lock or left-click press lets go. ' +
      'You see a colour on the ball while its layer is on; the ball has a separate white LED, so the colour on this screen is only approximate.',
      Object.assign({}, ...T.DATA.layerNames.map(layer => ({
        [`BALL_${layer.toUpperCase()}`]: choice(`${layer}, rolling`, ROLLING),
        [`PRESS_${layer.toUpperCase()}`]: choice(`${layer}, pressing`, PRESSING),
        [`LIGHT_${layer.toUpperCase()}`]: colour(`${layer}, light`),
      }))), 'table'],
    ['Pointer', '', {
      SPEED: slider('Speed', v => `${v} (higher = faster)`),
      ACCEL: slider('Extra speed when rolling fast', v => (v ? `${v}` : '0, none')),
      SLOW_MOD: choice('Slow pointer while holding', HELD),
      PRECISE_DIV: slider('Slow pointer', v => (v === 1 ? 'same speed' : `${v} times slower`)),
      INVERT_X: onOff('Reverse left and right'),
      INVERT_Y: onOff('Reverse up and down'),
    }],
    ['Scrolling and volume', 'Slide right for faster.', {
      SCROLL_DIV: slider('Scroll speed', v => `one step for every ${v === 1 ? 'count' : v + ' counts'} of the ball`, true),
      VOLUME_DIV: slider('Volume speed', v => `one step for every ${v === 1 ? 'count' : v + ' counts'} of the ball`, true),
      INVERT_SCROLL: onOff('Reverse scrolling'),
    }],
    ['More about the light', '', {
      LIGHT_IDLE_S: seconds('Light off after no use for', 'never off'),
      AGENT_LIGHT: onOff('Show the agent status instead of the layer colour'),
    }],
  ],
  display: [
    ['Display', '', {
      BRIGHTNESS: slider('Brightness', v => `${v} of 255`),
      SHOW_SPEED: onOff('Show the typing speed'),
      SHOW_METER: onOff('Show the typing meter'),
    }],
    ['When no key is pressed', '', {
      QUOTE_AFTER_S: seconds('Quotes start after', 'no quotes'),
      QUOTE_EVERY_S: seconds('Each quote stays for', ''),
      DISPLAY_OFF_S: seconds('Display off after', 'never off'),
    }],
  ],
};
const WORDS = Object.assign({}, ...Object.values(PAGES).flat().map(([, , rows]) => rows));

const toHex = ([r, g, b]) => '#' + [r, g, b].map(n => n.toString(16).padStart(2, '0')).join('');
const fromHex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));

const SEND_EVERY_MS = 40; // while a slider moves

// el: makes an element. link(): the keyboard. onChange(): values changed. onError(e, session): sending failed.
// goKey(name): show where to put that key on the keyboard.
function settingsPages({ el, link, log, onChange, onError, goKey }) {
  let values = null, saved = null, sending = null;
  const wanted = new Map(); // the newest value per setting that still has to be sent
  const rows = new Map();   // setting -> { show(value), output }

  function want(d, value) {
    if (!values) return;
    wanted.set(d, value);
    sending ??= send();
  }
  async function send() {
    const session = link().session, sent = new Set();
    try {
      while (wanted.size && values) {
        const [d, value] = wanted.entries().next().value;
        wanted.delete(d);
        const now = await link().writeSetting(d, value);
        if (!values) break;
        values[d.name] = now;
        sent.add(d);
        if (!wanted.has(d)) rows.get(d).show(now);
        rows.get(d).output.textContent = WORDS[d.name].text(now);
        onChange();
        await new Promise(r => setTimeout(r, SEND_EVERY_MS));
      }
      for (const d of sent) if (values) log(`Set ${d.name}: the keyboard now uses ${values[d.name]}`);
      sending = null;
    } catch (e) {
      wanted.clear();
      sending = null;
      onError(e, session);
    }
  }

  function control(d) {
    const w = WORDS[d.name], name = { ariaLabel: w.label };
    if (w.control === 'check') {
      const c = el('input', { type: 'checkbox', ...name, onchange: () => want(d, c.checked ? 1 : 0) });
      return { nodes: [c], show: v => { c.checked = v === 1; } };
    }
    if (w.control === 'choice') {
      const c = el('select', { ...name, onchange: () => want(d, Number(c.value)) }, ...w.choices.map((t, i) => el('option', { value: i, textContent: t })));
      return { nodes: [c], show: v => { c.value = v; } };
    }
    if (w.control === 'slider') {
      const turn = v => (w.reversed ? d.min + d.max - v : v); // so that right is always faster
      const c = el('input', { type: 'range', min: d.min, max: d.max, step: 1, ...name, oninput: () => want(d, turn(Number(c.value))) });
      return { nodes: [c], show: v => { c.value = turn(v); } };
    }
    if (w.control === 'seconds') { // sent when finished, not at every digit
      const c = el('input', { type: 'number', min: d.min, max: d.max, step: 1, ...name, onchange: () => {
        if (c.value === '') return void (values && (c.value = values[d.name]));
        want(d, Math.round(Math.min(65535, Math.max(0, Number(c.value)))));
      } });
      const zero = w.zero ? `, 0 = ${w.zero}` : '';
      return { nodes: [c, el('span', { className: 'dim', textContent: `seconds (${d.min} to ${d.max}${zero})` })], show: v => { c.value = v; } };
    }
    const rgb = el('input', { type: 'color', ariaLabel: `${w.label}: colour` });
    const white = el('input', { type: 'range', min: 0, max: 255, step: 1, ariaLabel: `${w.label}: white` });
    rgb.oninput = white.oninput = () => want(d, [...fromHex(rgb.value), Number(white.value)]);
    return { nodes: [rgb, el('label', { textContent: 'White ' }, white)], show: v => { rgb.value = toHex(v); white.value = v[3]; } };
  }

  function place(name) { // the control of one setting, and where its value is written
    const d = T.DATA.settings.find(s => s.name === name), output = el('output'), { nodes, show } = control(d);
    rows.set(d, { show, output, nodes });
    return [el('span', { className: 'control' }, ...nodes), output];
  }
  const layerTable = () => el('table', {}, el('tr', {}, ...['Layer', 'Rolling', 'Pressing', 'Light'].map(t => el('th', { textContent: t }))),
    ...T.DATA.layerNames.map(layer => el('tr', {}, el('th', { textContent: layer }),
      ...['BALL', 'PRESS', 'LIGHT'].map(kind => el('td', {}, ...place(`${kind}_${layer.toUpperCase()}`))))));
  function build(page) {
    return PAGES[page].map(([title, note, items, layout]) => el('div', { className: 'group' }, el('h2', { textContent: title }),
      ...(note ? [el('p', { className: 'note', textContent: note })] : []),
      ...(layout === 'table' ? [layerTable()] : Object.keys(items).map(name =>
        el('div', { className: 'row' }, el('span', { textContent: items[name].label }), ...place(name))))));
  }

  function goSetting(name) {
    const { nodes: [c] } = rows.get(T.DATA.settings.find(s => s.name === name));
    c.scrollIntoView({ block: 'center' });
    c.focus();
    c.classList.add('found');
    setTimeout(() => c.classList.remove('found'), 2500);
  }
  const go = (text, action) => el('button', { textContent: text, onclick: action });
  const howTo = () => el('div', { className: 'group' }, el('h2', { textContent: 'How do I ...' }), el('ul', {},
    el('li', {}, el('b', { textContent: 'Right click: ' }), 'set "Pressing" on the Lower row to "right click", then hold Lower and press the ball. ',
      go('Go to Lower, pressing', () => goSetting('PRESS_LOWER')), ' ', go('Or put Right Click on a key', () => goKey('MS_BTN2'))),
    el('li', {}, el('b', { textContent: 'Click and drag: ' }), 'set "Pressing" on the Raise row to "drag lock", hold Raise and press the ball, let go of Raise and roll to drag, then press the ball again to drop. ',
      go('Go to Raise, pressing', () => goSetting('PRESS_RAISE')), ' ', go('Or put Left Click on a key', () => goKey('MS_BTN1'))),
    el('li', {}, el('b', { textContent: 'Scroll with a key: ' }), 'put the key "Ball scroll" anywhere, then hold it and roll the ball. ',
      go('Put Ball scroll on a key', () => goKey('BALL_SCROLL')))));

  return {
    trackball: [howTo(), ...build('trackball')], display: build('display'),
    get values() { return values; },
    unsaved: () => (values ? T.changedSettings(saved, values) : []),
    // Values just read from the keyboard. known: they are also what it has stored.
    load(v, known) {
      wanted.clear();
      values = v;
      if (!v) return;
      if (known) saved = { ...v };
      for (const [d, row] of rows) { row.show(v[d.name]); row.output.textContent = WORDS[d.name].text(v[d.name]); }
    },
    markSaved() { saved = { ...values }; },
    async settle() { while (sending) await sending; },  // wait until the last moves have been sent
  };
}
const titles = new Map(Object.values(PAGES).flat().flatMap(([title, , rows]) => Object.keys(rows).map(n => [n, `${title}, ${rows[n].label}`])));
Object.assign(T, { settingsPages, SETTING_WORDS: WORDS, settingTitle: d => titles.get(d.name), settingText: (d, v) => {
  const w = WORDS[d.name];
  return w.control === 'choice' ? w.choices[v] : w.text(v);
} });
})();
