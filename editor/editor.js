/* N39 key editor. Two modes. Demo mode (the public page with no Passkey software): fake sites and accounts, Save only makes a file, nothing is sent anywhere.
   Key mode: the Passkey browser extension is present, the editor reads the key's settings through the helper, and Save
   asks the extension to write them. The extension confirms in its own window and the key asks for its own press. The page never talks to the key itself.
   The page shows one view at a time: what to do with no key, or the few common settings with every other setting under More settings.
   The settings object follows settings-schema.json (as schema-data.js). validate.js decides what is allowed.
   Everything the owner writes is data: numbers, short words, short plain text. Text reaches the page only through textContent. */
(function () {
  'use strict';
  const SCHEMA = window.PK_SCHEMA, THEMES = window.PK_THEMES, ORDER = window.PK_THEME_ORDER, V = window.PKV;
  const $ = (s, r) => (r || document).querySelector(s);
  const clone = o => JSON.parse(JSON.stringify(o));

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    if (props) for (const k of Object.keys(props)) {
      const v = props[k];
      if (v === false || v == null) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }
  let uidn = 0; const uid = () => 'f' + (++uidn);

  // ---------------------------------------------------------------- fake catalogue (the real one lives on the PC and holds no secrets)
  function fnv(s) { let h = 0xcbf29ce484222325n; for (const ch of new TextEncoder().encode(s)) { h ^= BigInt(ch); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; } return h.toString(16).padStart(16, '0'); }
  // The real site key is the first 8 bytes of SHA-256 of the origin. FNV stands in here so the page works without a secure context.
  const CATALOGUE = [
    { origin: 'https://signin.example.test', accounts: ['alex@example.test', 'alex.work@example.test'], used: '2 days ago', date: '23 Nov 2026', nick: 'Work sign in' },
    { origin: 'https://mail.example.test', accounts: ['alex@example.test'], used: 'today', date: '25 Nov 2026', nick: '' },
    { origin: 'https://chat.example.test', accounts: ['alex@example.test'], used: '5 days ago', date: '20 Nov 2026', nick: 'Team chat' },
    { origin: 'https://shop.example.test', accounts: ['alex.shop@example.test'], used: '3 weeks ago', date: '4 Nov 2026', nick: '' },
    { origin: 'https://git.example.test', accounts: ['alex-dev'], used: 'yesterday', date: '24 Nov 2026', nick: '' },
    { origin: 'https://news.example.test', accounts: ['alex@example.test'], used: '2 months ago', date: '9 Sep 2026', nick: '' },
  ];
  CATALOGUE.forEach(c => { c.key = fnv(c.origin); });
  const FONTS = {
    'system-sans': 'Arial,"Liberation Sans",Helvetica,sans-serif',
    'system-mono': 'ui-monospace,"DejaVu Sans Mono",Menlo,Consolas,monospace',
    'departure-mono': '"Departure Mono",ui-monospace,monospace',
    'system-serif': 'Georgia,"Liberation Serif",serif',
  };
  // Locked texts, copied from the shipped wording (analysis/prompt-design/wording.json and the N14 reason table). Owners cannot change them.
  const LOCKED_TEXT = {
    get: 'This form uses GET. Its password may appear in the address after submit.',
    position: 'The username field was chosen by its position.',
    allowOpen: 'Allow this login inside ', allowClose: '? Approving remembers these sites.',
    cancelled: 'Cancelled. Nothing was released.', refused: 'Request refused. Nothing was released.', expired: 'Request expired. No approval was sent.',
    tooMany: 'Too many sites to list in full. Nothing will be filled.', noRoom: 'There is no room for the full prompt here. Nothing will be filled.',
    unverified: 'This approval frame could not be verified.', noRelease: 'No credentials were released.',
    // Proposed for the preview. Today the browser shows the code, for example "Refused: ContextChanged". Plain sentences are a proposal for the N19 table.
    wrong: 'Refused. This page is not the site your saved login belongs to. Nothing was released.',
    frame: 'Refused. This login is inside a frame that is not allowed. Nothing was released.',
  };
  const REASONS = { none: '', settle: 'One moment, checking the prompt', moving: 'Waiting for the login box to stop moving', overflow: 'The prompt does not fit here' };

  // ---------------------------------------------------------------- state
  // ---------------------------------------------------------------- the link to the key (key mode)
  const keyInfo = { mode: 'demo', supported: false, state: null, generation: 0, safe: false, corrupt: false, summary: '' };
  const Bridge = (() => {
    let n = 0; const pend = new Map();
    window.addEventListener('message', e => { if (e.source !== window || e.origin !== window.location.origin || !e.data || e.data.channel !== 'pk-editor-reply') return; const f = pend.get(e.data.id); if (f) { pend.delete(e.data.id); f(e.data.result); } });
    return {
      available: () => document.documentElement.getAttribute('data-passkey-editor-bridge') === '1',
      call: (op, doc, wait = 200000) => new Promise(res => { const id = 'r' + (++n); pend.set(id, res); window.postMessage({ channel: 'pk-editor', id, op, document: doc }, window.location.origin); setTimeout(() => { if (pend.delete(id)) res({ error: 'NoAnswer' }); }, wait); }),
    };
  })();
  const FACTORY = () => clone(THEMES['classic-blue']);
  function withSites(s, keepNicknames) {
    const have = new Set(s.sites.items.map(i => i.siteKey));
    for (const c of CATALOGUE) if (!have.has(c.key)) s.sites.items.push({ siteKey: c.key, nickname: keepNicknames ? c.nick : '', pinned: false });
    return s;
  }
  let S = withSites(FACTORY(), true), BASE = clone(S);
  let result = V.validate(S, SCHEMA), lastGood = clone(S);
  const ui = { view: 'setup', more: false, tab: null, busy: false, note: null, state: 'fill', variant: 'wrong', surface: 'browser', width: 'wide', site: 0, framed: false, get: false, update: false, reason: 'none', locks: false, shade: null, shadeKey: '', ledOne: false };
  const DRAFT_KEY = 'pk-n39-draft';
  function clearDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* storage may be blocked */ } }
  function saveDraft() {
    if (keyInfo.mode === 'key') return;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ S, BASE })); } catch (e) { /* storage may be blocked */ }
  }
  function loadDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (!d || !d.S || !d.BASE) return false;
      if (V.validate(d.S, SCHEMA).errors.some(e => e.rule === 'R-SCHEMA') || V.validate(d.BASE, SCHEMA).errors.some(e => e.rule === 'R-SCHEMA')) return false;
      S = withSites(d.S, true); BASE = withSites(d.BASE, true); return true;
    } catch (e) { return false; }
  }

  const getp = p => p.split('.').reduce((o, k) => o[k], S);
  function setp(p, v) { const k = p.split('.'); let o = S; for (const x of k.slice(0, -1)) o = o[x]; o[k[k.length - 1]] = v; }
  function nodeAt(path) { let n = SCHEMA; for (const k of path.split('.')) { n = n.properties && n.properties[k]; if (!n) return null; } return n; }

  // ---------------------------------------------------------------- toasts
  let toastTimer = 0;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000); }

  // ---------------------------------------------------------------- fields
  let FIELDS = [], HOOKS = [];           // the open section under More settings, rebuilt with it
  const SIMPLE = [], SIMPLE_HOOKS = [];   // the common settings, built once
  // One plain sentence where a setting needs it. The schema's own reason and limit stay as the label's tooltip.
  const NOT_YET = 'Boxes on websites do not use this yet.';
  const HELP = {
    'theme.ink': 'Boxes on websites always use white text.', 'theme.accent': NOT_YET, 'theme.labelAlpha': NOT_YET, 'theme.lineWidth': NOT_YET, 'theme.motion': NOT_YET, 'theme.tagGlyph': NOT_YET,
    'theme.siteSize': 'Cannot be smaller than the other text.', 'theme.density': 'A roomy box may not fit beside every login form.',
    'layout.buttons.placement': NOT_YET, 'details.siteTile': NOT_YET, 'details.timeFormat': NOT_YET, 'details.lastUsedStyle': NOT_YET,
    'wording.title': 'Must include the word Passkey.', 'wording.expiry': 'Keep {seconds}. The real number goes there.',
    'behaviour.setupDrive': 'The PASSKEY drive your key shows on a computer without Passkey.', 'name': 'Only for you. It never appears in the approval box.',
  };
  const OPTIONS = {
    'system-sans': 'Standard', 'system-mono': 'Typewriter', 'departure-mono': 'Pixel', 'system-serif': 'Book', below: 'Below the details', side: 'Beside the details', letter: 'First letter of the site',
    '24h': '24 hour', '12h': '12 hour', relative: 'Like "2 days ago"', date: 'As a date', auto: 'Show when needed', en: 'English', manual: 'My own order', recent: 'Last used',
    blip: 'Blip, every second', slow: 'Blip, every 2 seconds', blink2: 'Blinking', triple: 'Three blinks', fast5: 'Fast blinking', long1: 'Slow blinking', double: 'Two blinks', flash1: 'One flash', 'behaviour.setupDrive:off': 'Never show',
  };
  const optionText = (path, o) => OPTIONS[path + ':' + o] || OPTIONS[o] || o.charAt(0).toUpperCase() + o.slice(1);
  function limitText(n) {
    if (!n) return '';
    if (n.type === 'integer' || n.type === 'number') return 'From ' + n.minimum + ' to ' + n.maximum + '. ';
    if (n.type === 'string' && n.maxLength && !n.enum) return 'Up to ' + n.maxLength + ' characters. ';
    return '';
  }
  function shell(path, label, node, control, forId) {
    const root = el('div', { class: 'field' },
      el('label', { for: forId, title: (limitText(node) + (node && node['x-why'] || '')).trim() || null }, label),
      control,
      HELP[path] ? el('div', { class: 'hint', text: HELP[path] }) : null,
      el('div', { class: 'err', role: 'alert' }));
    FIELDS.push({ path, root });
    return root;
  }
  function numField(path, label) {
    const n = nodeAt(path), id = uid(), step = n.type === 'number' ? 0.05 : 1;
    const range = el('input', { type: 'range', id, min: n.minimum, max: n.maximum, step });
    const num = el('input', { type: 'number', step, 'aria-label': label + ', typed value' });
    range.value = num.value = getp(path);
    range.addEventListener('input', () => { setp(path, Number(range.value)); num.value = range.value; changed(); });
    num.addEventListener('input', () => { if (num.value === '') return; const v = Number(num.value); setp(path, v); range.value = v; changed(); });
    return shell(path, label, n, el('div', { class: 'row' }, range, num), id);
  }
  function textField(path, label) {
    const n = nodeAt(path), id = uid();
    const inp = el('input', { type: 'text', id, value: getp(path), autocomplete: 'off', spellcheck: 'false' });
    inp.addEventListener('input', () => { setp(path, inp.value); changed(); });
    return shell(path, label, n, inp, id);
  }
  function selectField(path, label) {
    const n = nodeAt(path), id = uid();
    const sel = el('select', { id }, n.enum.map(o => el('option', { value: o, text: optionText(path, o) })));
    sel.value = getp(path);
    sel.addEventListener('change', () => { setp(path, sel.value); changed(); });
    return shell(path, label, n, sel, id);
  }
  function colourField(path, label) {
    const n = nodeAt(path), id = uid();
    const txt = el('input', { type: 'text', id, value: getp(path), maxlength: '9', spellcheck: 'false', 'aria-label': label + ', hex' });
    const pick = el('input', { type: 'color', 'aria-label': label + ', picker' });
    const sync = () => { const v = getp(path); if (/^#[0-9A-Fa-f]{6}$/.test(v)) pick.value = v.toLowerCase(); };
    sync();
    txt.addEventListener('input', () => { setp(path, txt.value); sync(); changed(); });
    pick.addEventListener('input', () => { const v = pick.value.toUpperCase(); setp(path, v); txt.value = v; changed(); });
    return shell(path, label, n, el('div', { class: 'row' }, pick, txt), id);
  }
  function toggleField(path, label) {
    const n = nodeAt(path), id = uid();
    const cb = el('input', { type: 'checkbox', id });
    cb.checked = !!getp(path);
    cb.addEventListener('change', () => { setp(path, cb.checked); changed(); });
    return shell(path, label, n, el('div', { class: 'tog' }, cb, el('span', { text: 'On' })), id);
  }
  const group = (title, ...kids) => el('div', { class: 'group' }, title ? el('h3', { text: title }) : null, kids);

  // ---------------------------------------------------------------- drag to sort (pointer events, so touch works too)
  function sortable(list, onDrop) {
    list.addEventListener('pointerdown', e => {
      const h = e.target.closest('.handle'); if (!h || !list.contains(h)) return;
      e.preventDefault();
      const items = [...list.children], li = h.closest('li'), from = items.indexOf(li);
      let target = from; li.classList.add('drag'); h.setPointerCapture(e.pointerId);
      const mark = () => { items.forEach(i => i.classList.remove('drop-before', 'drop-after')); if (target >= items.length) items[items.length - 1].classList.add('drop-after'); else items[target].classList.add('drop-before'); };
      const move = ev => { target = items.length; for (let i = 0; i < items.length; i++) { const r = items[i].getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { target = i; break; } } mark(); };
      const up = () => {
        h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
        items.forEach(i => i.classList.remove('drag', 'drop-before', 'drop-after'));
        const to = target > from ? target - 1 : target;
        if (to !== from) onDrop(from, to, li);
      };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    });
  }

  // ---------------------------------------------------------------- panels
  // Everything that is not on the first screen, as one list. One section is open at a time.
  const MORE = [
    ['Your key', [['led', 'All light colours', 'Colour and blinking for each moment'], ['timing', 'Timing and shortcuts', 'How long to wait, shortcut letters'], ['sounds', 'Sounds', 'Sounds on this computer']]],
    ['Approval box', [['themes', 'Ready-made looks', 'Start from a finished style'], ['look', 'Colours and text', 'Background, font, sizes'], ['layout', 'What it shows', 'Details, order, buttons'], ['wording', 'Wording', 'What the box says'], ['sites', 'Site nicknames', 'Your own name for each site']]],
    ['Safety and files', [['backup', 'Backup and recovery', 'Back up your key, or restore it'], ['files', 'Settings file and reset', 'Save, open, start over'], ['locked', 'What cannot be changed', 'The parts that keep you safe']]],
  ];

  function panelColours() {
    const box = [];
    for (const [ch, name] of [['r', 'Red'], ['g', 'Green'], ['b', 'Blue']]) for (const [i, end] of [[0, 'low'], [1, 'high']]) {
      const p = 'theme.shade.' + ch, id = uid();
      const range = el('input', { type: 'range', min: 0, max: 255, step: 1, id, 'aria-label': name + ' ' + end });
      const num = el('input', { type: 'number', min: 0, max: 255, step: 1, 'aria-label': name + ' ' + end + ', typed value' });
      range.value = num.value = getp(p)[i];
      const put = v => { const a = getp(p).slice(); a[i] = v; setp(p, a); changed(); };
      range.addEventListener('input', () => { num.value = range.value; put(Number(range.value)); });
      num.addEventListener('input', () => { if (num.value === '') return; range.value = num.value; put(Number(num.value)); });
      box.push(el('span', { class: 'rowlbl', text: name + ' ' + end }), el('div', { class: 'row' }, range, num));
    }
    const grid = el('div', { class: 'shade-grid', style: null }, box);
    grid.style.gridTemplateColumns = 'auto 1fr';
    const sw = el('div', { class: 'swatches', 'aria-hidden': 'true' });
    const stats = el('div', { class: 'stats' });
    const shadeField = shell('theme.shade', 'Range of background colours', nodeAt('theme.shade.r'), el('div', { class: 'stack' }, sw, el('p', { class: 'hint', text: 'Each box picks a random colour from this range, so a fake box cannot copy it.' }), grid, stats), null);
    const refresh = () => {
      const t = S.theme, ok = [0, 1, 2].every(k => [t.shade.r, t.shade.g, t.shade.b][k][0] <= [t.shade.r, t.shade.g, t.shade.b][k][1]);
      sw.replaceChildren();
      if (ok) {
        let seed = 7; const rand = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
        for (let i = 0; i < 12; i++) { const c = V.pickShade(t.shade, t.ink, t.labelAlpha, rand) || [60, 60, 60]; const d = el('div', {}); d.style.background = 'rgb(' + c.join(',') + ')'; sw.append(d); }
        const st = V.shadeStats(t.shade, t.ink, t.labelAlpha);
        stats.textContent = 'About ' + st.count.toLocaleString('en') + ' colours. At least 100,000 are needed.';
        stats.title = Math.round(st.fraction * 100) + ' percent of the range carries this text colour (50 needed). The website name reads at ' + (st.minSite ? st.minSite.toFixed(1) : 'n/a') + ' to 1 on the weakest colour (5.5 needed).';
      } else stats.textContent = 'Fix the range first.';
    };
    refresh(); HOOKS.push(refresh);
    return [
      group('Background', shadeField),
      group('Text', colourField('theme.ink', 'Text colour'), numField('theme.labelAlpha', 'Label strength'), colourField('theme.accent', 'Accent colour')),
    ];
  }
  function panelLook() {
    return [
      group('Size and font', selectField('theme.font', 'Font'), numField('theme.fontSize', 'Text size'), numField('theme.smallSize', 'Small print size'), numField('theme.siteSize', 'Website name size')),
      group('Shape', numField('theme.radius', 'Corner roundness'), numField('theme.lineWidth', 'Line width'), selectField('theme.density', 'Spacing')),
      group('Extras', selectField('theme.tagGlyph', 'Mark beside the title'), selectField('theme.motion', 'Motion')),
      ...panelColours(),
    ];
  }
  const PART_LABEL = { reason: 'Why Approve is off', title: 'Title', question: 'Question', action: 'Action', destination: 'Website name', name: 'Your nickname', account: 'Account', scope: 'Which part of the page', after: 'What happens next', safety: 'Warnings', lastUsed: 'Last used', time: 'Time', expiry: 'Time left', buttons: 'Buttons', fallback: 'Other sign in options', update: 'Key update notice' };
  function tryParts(newParts) {
    const was = new Set(V.checkOrder(S.layout.parts).map(e => e.rule)), now = V.checkOrder(newParts).filter(e => !was.has(e.rule));
    if (now.length) { toast('Not allowed. ' + now[0].message); return false; }
    S.layout.parts = newParts; changed(true); return true;
  }
  function panelLayout() {
    const list = el('ol', { class: 'parts', 'aria-label': 'Parts of the card, top to bottom' });
    const build = () => {
      list.replaceChildren(...S.layout.parts.map((p, i) => {
        const hide = V.HIDEABLE.includes(p.id);
        const up = el('button', { type: 'button', class: 'small', 'aria-label': 'Move ' + PART_LABEL[p.id] + ' up', text: 'Up', onclick: () => { if (i > 0) { const a = clone(S.layout.parts); a.splice(i - 1, 0, a.splice(i, 1)[0]); if (!tryParts(a)) shake(list.children[i]); else build(); } } });
        const dn = el('button', { type: 'button', class: 'small', 'aria-label': 'Move ' + PART_LABEL[p.id] + ' down', text: 'Down', onclick: () => { if (i < S.layout.parts.length - 1) { const a = clone(S.layout.parts); a.splice(i + 1, 0, a.splice(i, 1)[0]); if (!tryParts(a)) shake(list.children[i]); else build(); } } });
        return el('li', { class: (hide ? '' : 'fixed') + (p.visible ? '' : ' hid') },
          el('button', { type: 'button', class: 'handle', 'aria-label': 'Drag ' + PART_LABEL[p.id], text: '::' }),
          el('span', { class: 'pname' }, PART_LABEL[p.id], p.visible ? null : el('small', { text: 'hidden' })),
          el('span', { class: 'pctl' }, up, dn));
      }));
    };
    const shake = li => { if (!li) return; li.classList.add('shake'); setTimeout(() => li.classList.remove('shake'), 350); };
    sortable(list, (from, to, li) => { const a = clone(S.layout.parts); a.splice(to, 0, a.splice(from, 1)[0]); if (tryParts(a)) build(); else shake(li); });
    build();
    FIELDS.push({ path: 'layout.parts', root: list.parentNode || list });
    const box = el('div', { class: 'field' }, el('div', { class: 'hint', text: 'Drag a line, or use Up and Down. The website name and warnings always stay above the buttons.' }), list,
      el('div', { class: 'err', role: 'alert' }));
    FIELDS[FIELDS.length - 1].root = box;
    return [
      ...panelDetails(),
      group('Order, top to bottom', box),
      group('Buttons', selectField('layout.buttons.placement', 'Where the buttons go'), toggleField('layout.buttons.swap', 'Cancel before Approve'), numField('layout.buttons.height', 'Button height')),
      group('Top line', toggleField('layout.compactHeader', 'Title and question on one line')),
    ];
  }
  function panelWording() {
    const w = (k, label) => textField('wording.' + k, label || nodeAt('wording.' + k).title);
    const ls = el('details', {}, el('summary', { text: 'Texts you cannot change' }),
      el('ul', { class: 'locked-list' }, [
        ['Cannot be changed', 'The real website name. It comes from the page itself.'], ['GET form warning', LOCKED_TEXT.get], ['Field chosen by position', LOCKED_TEXT.position],
        ['Frame', LOCKED_TEXT.allowOpen + '(site)' + LOCKED_TEXT.allowClose], ['Cancelled', LOCKED_TEXT.cancelled], ['Refused', LOCKED_TEXT.refused], ['Expired', LOCKED_TEXT.expired],
        ['Too many sites', LOCKED_TEXT.tooMany], ['No room', LOCKED_TEXT.noRoom], ['Unverified', LOCKED_TEXT.unverified], ['The nine disabled reasons', 'For example: One moment, checking the prompt.'],
      ].map(([a, b]) => el('li', {}, el('b', { text: a + ': ' }), b))));
    return [
      group('Title and question', el('p', { class: 'hint', text: 'Plain words only. Web addresses are not allowed.' }), w('title'), w('question')),
      group('Buttons', selectField('wording.approveLabel', 'Approve button'), selectField('wording.cancelLabel', 'Cancel button')),
      group('What it is about to do', w('actionFill', 'Fill in name and password'), w('actionPasskey', 'Sign in with a passkey'), w('actionFillUsername', 'Fill in the name only'), w('actionFillPassword', 'Fill in the password only'), w('actionCreatePasskey', 'Make a new passkey')),
      group('Help text', w('afterFill', 'After filling in'), w('afterPasskey', 'After a passkey sign in'), w('pressPrompt', 'Asking for a press'), w('fallback', 'Other ways to sign in'), w('expiry', 'Time left')),
      group('Small labels', selectField('wording.labelFor', 'Website'), w('labelAction', 'Action'), w('labelAccount', 'Account'), w('labelScope', 'Which part of the page'), w('labelAfter', 'What happens next'), w('labelName', 'Nickname'), w('labelLastUsed', 'Last used'), w('labelTime', 'Time'), w('labelFallback', 'Other ways to sign in')),
      group(null, ls),
    ];
  }
  function panelDetails() {
    const rows = S.layout.parts.filter(p => V.HIDEABLE.includes(p.id)).map(p => {
      const id = uid(), cb = el('input', { type: 'checkbox', id });
      cb.checked = p.visible;
      cb.addEventListener('change', () => { const a = clone(S.layout.parts); a.find(x => x.id === p.id).visible = cb.checked; if (!tryParts(a)) cb.checked = !cb.checked; });
      return el('div', { class: 'field' }, el('div', { class: 'tog' }, cb, el('label', { for: id, text: PART_LABEL[p.id] })),
        p.id === 'account' ? el('div', { class: 'hint', text: 'Always shown when you have more than one account for a site.' }) : p.id === 'lastUsed' || p.id === 'time' ? el('div', { class: 'hint', text: NOT_YET }) : null);
    });
    return [
      group('Show or hide', el('p', { class: 'hint', text: 'The website name, the action, warnings and both buttons always show.' }), rows),
      group('How details look', selectField('details.siteTile', 'Website picture'), selectField('details.timeFormat', 'Time'), selectField('details.lastUsedStyle', 'Last used')),
    ];
  }
  const LED_NAMES = { idle: 'Resting', waiting: 'Needs your press', updateWaiting: 'Needs your press for an update', approved: 'Approved', refused: 'Refused or too late', notEnumerated: 'Not seen by the computer', setup: 'Setup drive showing', quietOn: 'Quiet mode on', quietOff: 'Quiet mode off' };
  function ledEl(color, pattern) {
    const one = ui.ledOne;
    const d = el('span', { class: 'led pat-' + pattern, 'aria-hidden': 'true' });
    d.style.setProperty('--c', one ? '#2bd45a' : color);
    d.style.setProperty('--glow', String(Math.round(S.led.brightness / 6)));
    return d;
  }
  function panelLed() {
    const rows = Object.keys(LED_NAMES).map(k => {
      const path = 'led.states.' + k;
      const dot = ledEl(getp(path + '.color'), getp(path + '.pattern'));
      const txt = el('input', { type: 'text', value: getp(path + '.color'), maxlength: '9', 'aria-label': LED_NAMES[k] + ', colour hex', spellcheck: 'false' });
      const pick = el('input', { type: 'color', 'aria-label': LED_NAMES[k] + ', colour picker' });
      const sel = el('select', { 'aria-label': LED_NAMES[k] + ', pattern' }, nodeAt(path).properties.pattern.enum.map(o => el('option', { value: o, text: optionText('', o) })));
      sel.value = getp(path + '.pattern');
      const sync = () => { const v = getp(path + '.color'); if (/^#[0-9A-Fa-f]{6}$/.test(v)) pick.value = v.toLowerCase(); const nd = ledEl(getp(path + '.color'), getp(path + '.pattern')); dot.className = nd.className; dot.style.cssText = ''; dot.style.setProperty('--c', nd.style.getPropertyValue('--c')); dot.style.setProperty('--glow', nd.style.getPropertyValue('--glow')); };
      sync();
      pick.addEventListener('input', () => { const v = pick.value.toUpperCase(); setp(path + '.color', v); txt.value = v; sync(); changed(); });
      txt.addEventListener('input', () => { setp(path + '.color', txt.value); sync(); changed(); });
      sel.addEventListener('change', () => { setp(path + '.pattern', sel.value); sync(); changed(); });
      const row = el('div', { class: 'field' }, el('div', { class: 'led-row' }, dot, el('span', { class: 'nm', text: LED_NAMES[k] }), pick), el('div', { class: 'row' }, sel, txt), el('div', { class: 'err', role: 'alert' }));
      FIELDS.push({ path, root: row });
      HOOKS.push(sync);
      return row;
    });
    const one = el('input', { type: 'checkbox', id: 'ck-one' }); one.checked = ui.ledOne;
    one.addEventListener('change', () => { ui.ledOne = one.checked; buildPanel(); });
    const fault = el('div', { class: 'field' }, el('div', { class: 'row' }, el('span', { class: 'led pat-fast5', 'aria-hidden': 'true' }), el('span', { class: 'nm', text: 'Something is wrong: fast red' })),
      el('div', { class: 'hint', text: 'This one cannot be changed.' }));
    fault.querySelector('.led').style.setProperty('--c', '#ff0000');
    return [
      group(null, el('p', { class: 'hint', text: 'Lights that ask for a press or show a result must all look different.' }), rows, fault,
        el('label', { class: 'tog', for: 'ck-one' }, one, 'My key has a light with only one colour')),
    ];
  }
  const TONE = { none: [], tick: [[1200, .03]], chime: [[880, .12], [1320, .18]], rise: [[660, .1], [880, .1], [1100, .16]], fall: [[880, .1], [660, .1], [440, .16]], low: [[220, .26]] };
  let actx = null;
  function playTone(name) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      let t = actx.currentTime + 0.02;
      const vol = S.sound.volume / 100 * 0.25;
      for (const [f, d] of TONE[name] || []) {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'square'; o.frequency.value = f; g.gain.value = vol; o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + d); t += d;
      }
    } catch (e) { toast('This browser cannot play the preview sound.'); }
  }
  function panelSounds() {
    const cues = ['shown', 'press', 'approved', 'refused', 'update'].map(k => {
      const f = selectField('sound.cues.' + k, { shown: 'The box appears', press: 'Press the key', approved: 'Approved', refused: 'Refused', update: 'Update waiting' }[k]);
      f.querySelector('select').after(el('button', { type: 'button', class: 'small', text: 'Play', onclick: () => playTone(getp('sound.cues.' + k)) }));
      return f;
    });
    cues.forEach(f => { const s = f.querySelector('select'); const wrap = el('div', { class: 'row' }); s.replaceWith(wrap); wrap.append(s, f.querySelector('button')); });
    return [
      group(null, el('p', { class: 'hint', text: 'The key has no speaker. Sounds play on this computer.' }), toggleField('sound.enabled', 'Play sounds'), numField('sound.volume', 'Volume, percent')),
      group('Sound for each moment', cues),
    ];
  }
  function panelTiming() {
    return [
      group('Time', numField('behaviour.approvalSeconds', 'Seconds to click Approve'), numField('behaviour.pressWaitSeconds', 'Seconds to press the key'),
        el('p', { class: 'hint', text: 'To refuse, hold the button on the key for 1.2 seconds.' })),
      group('Shortcut letters', textField('behaviour.keyApprove', 'Approve'), textField('behaviour.keyCancel', 'Cancel'), textField('behaviour.keyUpdate', 'Look at a key update')),
      group('Other', selectField('behaviour.setupDrive', 'Setup drive'), selectField('language', 'Language'), textField('name', 'Name for these settings')),
    ];
  }
  function siteView() {
    const items = S.sites.items.map(i => ({ i, c: CATALOGUE.find(c => c.key === i.siteKey) })).filter(x => x.c);
    if (S.sites.sort === 'name') items.sort((a, b) => a.c.origin.localeCompare(b.c.origin));
    if (S.sites.sort === 'recent') items.sort((a, b) => CATALOGUE.indexOf(a.c) - CATALOGUE.indexOf(b.c) - 0);
    return items;
  }
  function panelSites() {
    const list = el('ul', { class: 'sites', 'aria-label': 'Sites' });
    const build = () => {
      const manual = S.sites.sort === 'manual';
      list.replaceChildren(...siteView().map(({ i, c }) => {
        const idx = S.sites.items.indexOf(i);
        const nick = el('input', { type: 'text', value: i.nickname, maxlength: '40', placeholder: 'Nickname (optional)', 'aria-label': 'Nickname for ' + c.origin, spellcheck: 'false' });
        const err = el('div', { class: 'err', role: 'alert' });
        nick.addEventListener('input', () => { i.nickname = nick.value; changed(); });
        const pin = el('label', {}, el('input', { type: 'checkbox', checked: i.pinned, onchange: e => { i.pinned = e.target.checked; changed(); } }), 'Pin');
        const move = d => () => { const j = idx + d; if (j < 0 || j >= S.sites.items.length) return; S.sites.items.splice(j, 0, S.sites.items.splice(idx, 1)[0]); changed(); build(); };
        const li = el('li', {},
          el('button', { type: 'button', class: 'handle', 'aria-label': 'Drag ' + c.origin, text: '::', disabled: !manual }),
          el('div', { class: 'real' }, c.origin, null),
          el('div', { class: 'pctl' }, pin, el('button', { type: 'button', class: 'small', text: 'Up', disabled: !manual, onclick: move(-1) }), el('button', { type: 'button', class: 'small', text: 'Down', disabled: !manual, onclick: move(1) })),
          el('div', { class: 'nick' }, nick), err,
          el('div', { class: 'acc', text: c.accounts.join(', ') + (c.used ? ', last used ' + c.used : '') }));
        li.dataset.key = i.siteKey; return li;
      }));
    };
    sortable(list, (from, to) => { const v = siteView(); const a = v[from].i, b = v[to].i; const x = S.sites.items.indexOf(a), y = S.sites.items.indexOf(b); S.sites.items.splice(y, 0, S.sites.items.splice(x, 1)[0]); changed(); build(); });
    build();
    const sort = selectField('sites.sort', 'Order');
    sort.querySelector('select').addEventListener('change', build);
    FIELDS.push({ path: 'sites.items', root: list });
    HOOKS.push(() => {
      const res = result.errors.filter(e => e.path.indexOf('sites.items[') === 0);
      list.querySelectorAll('li').forEach(li => {
        const idx = S.sites.items.findIndex(x => x.siteKey === li.dataset.key), er = res.find(e => e.path.indexOf('sites.items[' + idx + ']') === 0), box = li.querySelector('.err');
        box.style.display = er ? 'block' : 'none'; box.textContent = er ? er.message : '';
      });
    });
    return [
      group(null, el('p', { class: 'hint', text: 'A nickname shows beside the real website name. It never replaces it.' + (keyInfo.mode === 'key' ? '' : ' These sites are made up.') }), sort, list),
    ];
  }
  function loadSettings(next, msg) {
    const keep = clone(S.sites);
    S = clone(next); if (!S.sites.items.length) S.sites = keep;
    withSites(S, false);
    ui.shade = null; buildPanel(); changed(true); if (msg) toast(msg);
  }
  // The Backup panel (firmware 0.11). It shows the backup status and lists the commands. It has no field, no file chooser and no button that starts anything:
  // a backup, a restore and a setup happen in a terminal, where the key's own 3 second hold approves them. The recovery key and the passwords are never typed,
  // shown or read on this page. In key mode the status comes from the Passkey software through the extension (numbers, one date, yes or no).
  function panelBackup() {
    const B = window.PKBackupStatus;
    const box = el('div', { class: 'bk-status', role: 'status', 'aria-live': 'polite' }, el('p', { text: 'Reading the backup status...' }));
    const paint = (answer, demo) => {
      const d = B.describe(answer);
      // replaceChildren writes a null argument as the text "null", so only real nodes are passed (v0.7: key mode showed a stray "null" line)
      box.replaceChildren(...[
        demo ? el('p', { class: 'note', text: 'These numbers are made up. Connect your key to see yours.' }) : null,
        el('p', { class: 'bk-head bk-' + d.kind, text: d.headline }),
        d.facts.length ? el('dl', { class: 'bk-facts' }, d.facts.map(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])) : null,
        d.next ? el('p', { text: d.next }) : null].filter(Boolean));
    };
    if (keyInfo.mode === 'key') { Bridge.call('backupStatus').then(r => paint(r, false), () => paint(null, false)); }
    else paint(B.DEMO_ANSWER, true);
    const copy = c => { try { navigator.clipboard.writeText(c).then(() => toast('Copied the command. Paste it in a terminal.'), () => toast('Select the command and copy it by hand.')); } catch { toast('Select the command and copy it by hand.'); } };
    return [
      group('Your backup', box),
      group('Make, check or restore a backup', el('p', { text: 'Copy a line into a terminal (on Windows, PowerShell). Where it says hold, hold the button on your key for 3 seconds when the light flashes lime.' }),
        el('ul', { class: 'bk-cmds' }, B.COMMANDS.map(c => el('li', {},
          el('code', { text: c.cmd }), c.press ? el('span', { class: 'bk-hold', text: ' hold the button' }) : null, ' ',
          el('button', { type: 'button', class: 'small', 'aria-label': 'Copy: ' + c.cmd, onclick: () => copy(c.cmd), text: 'Copy' }), el('br'), c.what)))),
      group('The recovery key', el('p', { text: 'Setup shows the recovery key once. Write it on paper and keep it apart from your backup files. This page never shows it.' }),
        el('p', {}, el('a', { href: 'recovery-sheet.html', target: '_blank', rel: 'noopener', text: 'Open the blank recovery sheet' }), ' to print and fill in by hand.')),
      group(null, el('details', {}, el('summary', { text: 'What a backup holds' }), el('ul', { class: 'bk-list' }, B.WHAT_IS_IN.map(t => el('li', { text: t }))),
        el('h4', { text: 'What it leaves out' }), el('ul', { class: 'bk-list' }, B.WHAT_IS_NOT_IN.map(t => el('li', { text: t }))))),
    ];
  }
  function panelThemes() {
    const cards = ORDER.map(id => {
      const t = THEMES[id], c = t.theme.shade, mid = [0, 1, 2].map(k => Math.round(([c.r, c.g, c.b][k][0] + [c.r, c.g, c.b][k][1]) / 2));
      const sw = el('span', { class: 'sw' }, el('span', { text: 'Passkey' }));
      sw.style.background = 'rgb(' + mid.join(',') + ')'; sw.style.color = t.theme.ink; sw.style.fontFamily = FONTS[t.theme.font]; sw.style.borderRadius = t.theme.radius + 'px';
      return el('button', { type: 'button', class: 'theme-card', 'aria-pressed': S.theme.base === id ? 'true' : 'false', onclick: () => loadSettings(t, t.name + ' is ready. Save to keep it.') }, sw, el('span', { text: t.name }), el('small', { text: id === 'classic-blue' ? 'The standard look' : id === 'light' ? 'Computer login screens only' : id === 'high-contrast' ? 'Large, clear text' : 'Like this website' }));
    });
    return [group(null, el('p', { class: 'hint', text: 'A look replaces all your settings, lights included. Your site nicknames stay.' }), el('div', { class: 'themes' }, cards))];
  }
  function panelLocked() {
    return [
      group(null, el('p', { class: 'hint', text: 'No setting, look or file can change these.' }),
        el('ul', { class: 'locked-list' }, SCHEMA['x-locked'].map(x => el('li', {}, el('b', { text: x.what }), el('br'), x.why)))),
    ];
  }
  function panelFiles() {
    const act = (text, label, onclick) => el('div', { class: 'field' }, el('div', { class: 'row' }, el('button', { type: 'button', onclick }, label)), el('div', { class: 'hint', text }));
    return [group(null,
      act('Keep a copy of these settings on this computer.', 'Download settings file', downloadSettings),
      act('Load a copy you saved before. Your key changes only when you save.', 'Open settings file', () => $('#file-import').click()),
      act('Go back to how the key was at the start.', 'Reset everything', askReset))];
  }
  const PANELS = { look: panelLook, layout: panelLayout, wording: panelWording, led: panelLed, sounds: panelSounds, timing: panelTiming, sites: panelSites, backup: panelBackup, themes: panelThemes, files: panelFiles, locked: panelLocked };
  const PANEL = $('#panel');

  function buildTabs() {
    $('#more').hidden = !ui.more; $('#btn-more').setAttribute('aria-expanded', ui.more ? 'true' : 'false'); $('#main').classList.toggle('more-open', ui.more);
    $('#tabs').replaceChildren(...MORE.flatMap(([title, rows]) => [el('h3', { text: title }), ...rows.map(([id, label, sub]) => {
      const row = el('section', { class: 'mrow' }, el('button', { type: 'button', class: 'mrow-h', id: 'tab-' + id, 'aria-expanded': ui.tab === id ? 'true' : 'false', onclick: () => openTab(ui.tab === id ? null : id, id) }, el('span', { text: label }), el('small', { text: sub })));
      if (ui.tab === id) row.append(PANEL);
      return row;
    })]));
    PANEL.hidden = !ui.tab;
    if (!ui.tab) $('#tabs').append(PANEL);
  }
  function openTab(id, focusId) {
    ui.tab = id; ui.more = true; buildTabs(); buildPanel();
    const b = $('#tab-' + focusId); if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: id ? 'start' : 'nearest' }); }
  }
  function buildPanel() {
    FIELDS = []; HOOKS = [];
    PANEL.replaceChildren(...(ui.tab ? PANELS[ui.tab]() : []));
    if (ui.tab) PANEL.setAttribute('aria-labelledby', 'tab-' + ui.tab);
    paintErrors();
  }

  // ---------------------------------------------------------------- the first screen: the few settings most people want
  const RESTING = [['Blue', '#000055'], ['Green', '#004400'], ['Purple', '#330044'], ['Orange', '#442200'], ['White', '#222222']];
  const PRESSING = [['Orange', '#FF8C00'], ['Yellow', '#FFDC00'], ['White', '#FFFFFF'], ['Blue', '#0050FF'], ['Pink', '#FF40A0']];
  const SIZES = [['Normal', 11, 10, 11], ['Large', 13, 12, 14], ['Extra large', 15, 14, 17]];
  // A dim light is hard to see on a screen, so pictures of the light show its hue at full strength and its glow shows how bright it is.
  function hue(hex) { if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) return '#888888'; const c = V.hexToRgb(hex), m = Math.max(...c); return m ? V.rgbToHex(c.map(x => Math.round(x * 255 / m))) : '#000000'; }
  function simpleField(paths, label, ...kids) {
    const root = el('div', { class: 'field' }, el('div', { class: 'lbl' }, el('span', { text: label })), kids, el('div', { class: 'err', role: 'alert' }));
    for (const path of paths) SIMPLE.push({ path, root });
    return root;
  }
  function lightRow(state, label, choices, canBeOff) {
    const path = 'led.states.' + state, col = path + '.color', pat = path + '.pattern', key = el('div', { class: 'keypic', 'aria-hidden': 'true' });
    const isOff = () => canBeOff && getp(pat) === 'off';
    const pick = v => { setp(col, v); if (isOff()) setp(pat, 'slow'); changed(true); };
    const btns = choices.map(([name, v]) => { const i = el('i'); i.style.setProperty('--c', hue(v)); return el('button', { type: 'button', onclick: () => pick(v) }, i, name); });
    const off = canBeOff ? el('button', { type: 'button', onclick: () => { setp(pat, 'off'); changed(true); } }, el('i', { class: 'none' }), 'Off') : null;
    const dot = el('i'), inp = el('input', { type: 'color', 'aria-label': label + ', another colour' }), other = el('label', {}, dot, 'Other', inp);
    inp.addEventListener('input', () => pick(inp.value.toUpperCase()));
    SIMPLE_HOOKS.push(() => {
      const v = String(getp(col)).toUpperCase(), known = choices.findIndex(c => c[1] === v);
      btns.forEach((b, i) => b.setAttribute('aria-pressed', !isOff() && i === known ? 'true' : 'false'));
      if (off) off.setAttribute('aria-pressed', isOff() ? 'true' : 'false');
      other.className = !isOff() && known < 0 ? 'on' : ''; dot.style.setProperty('--c', known < 0 ? hue(v) : 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)');
      if (/^#[0-9A-F]{6}$/.test(v)) inp.value = v.toLowerCase();
      const lamp = ledEl(hue(v), getp(pat)), ring = el('i', { class: 'ring' + (isOff() ? ' none' : '') }); ring.style.setProperty('--c', hue(v)); key.replaceChildren(ring, lamp);
    });
    return simpleField([path], label, el('div', { class: 'light-row' }, key, el('div', { class: 'chipset' }, btns, off, other)));
  }
  function buildSimple() {
    const n = nodeAt('led.brightness'), out = el('output'), range = el('input', { type: 'range', id: 'light-brightness', 'aria-label': 'Brightness', min: n.minimum, max: n.maximum, step: 1 });
    range.addEventListener('input', () => { setp('led.brightness', Number(range.value)); changed(true); });
    SIMPLE_HOOKS.push(() => { range.value = getp('led.brightness'); out.textContent = getp('led.brightness') + '%'; });
    const bright = simpleField(['led.brightness'], 'Brightness', range, el('div', { class: 'ends' }, el('span', { text: 'Dim' }), el('span', { text: 'Bright' })));
    bright.querySelector('.lbl').append(out);
    const resting = lightRow('idle', 'When it is resting', RESTING, true);
    resting.append(el('div', { class: 'hint', text: 'In Quick mode a faint flash stays even with Off, so you can see that it is on.' }));
    $('#simple-light').replaceChildren(bright, lightRow('waiting', 'When it needs your press', PRESSING, false), resting);

    const custom = el('div', { class: 'hint', text: 'You have your own sizes. Pick one here to replace them.' });
    const sizes = SIZES.map(([name, a, b, c]) => el('button', { type: 'button', onclick: () => { S.theme.fontSize = a; S.theme.smallSize = b; S.theme.siteSize = c; changed(true); } }, name));
    SIMPLE_HOOKS.push(() => { const t = S.theme, k = SIZES.findIndex(x => x[1] === t.fontSize && x[2] === t.smallSize && x[3] === t.siteSize); sizes.forEach((b, i) => b.setAttribute('aria-pressed', i === k ? 'true' : 'false')); custom.hidden = k >= 0; });
    $('#simple-box').replaceChildren(simpleField(['theme.fontSize', 'theme.smallSize', 'theme.siteSize'], 'Text size', el('div', { class: 'chipset' }, sizes), custom));
  }

  // ---------------------------------------------------------------- which view shows
  const NO_KEY = {
    absent: ['Plug in your key', ['Plug your key into this computer.', 'Press Check again.']],
    old: ['Your key needs an update first', ['Update your key. It needs firmware 0.10 or later to change settings.', 'Press Check again.']],
    unreadable: ['Your key gave an answer this page cannot read', ['Unplug your key and plug it back in.', 'Press Check again. If this keeps happening, update Passkey.']],
    silent: ['Your key did not answer', ['Check that your key is plugged in, and that Passkey is running.', 'Press Check again.']],
  };
  function setView(v, why) {
    ui.view = v;
    const work = v === 'demo' || v === 'key';
    for (const x of ['setup', 'looking', 'nokey']) $('#view-' + x).hidden = v !== x;
    $('#view-state').hidden = $('#settings').hidden = !work;
    if (v === 'nokey') { const [head, steps] = NO_KEY[why] || NO_KEY.silent; $('#h-nokey').textContent = head; $('#nokey-steps').replaceChildren(...steps.map(x => el('li', {}, el('span', { text: x })))); }
    paintComputer();
    if (!work) return;
    const on = v === 'key';
    $('#state-dot').className = 'dot' + (on ? ' on' : '');
    $('#state-text').textContent = !on ? 'Demo mode. Nothing here changes a real key.'
      : keyInfo.state === 'candidate' ? 'Your key is connected. Its newest settings were never confirmed. Save to keep them, or go back.'
      : keyInfo.safe ? 'Your key is connected in safe mode, so it uses the standard look for now. Unplug it and plug it back in to use your settings.'
      : keyInfo.corrupt ? 'Your key is connected. One damaged copy of its settings was skipped.' : 'Your key is connected.';
    $('#btn-connect').hidden = on; $('#btn-rollback').hidden = !on || keyInfo.state !== 'candidate';
  }

  // ---------------------------------------------------------------- This computer (the words are in this-computer.js)
  // The page reads the state and asks. The change itself is confirmed in the Passkey window, which this page cannot open, press or draw on.
  const pc = { state: null, mode: null, asking: false, said: null, readAt: 0, reading: null };
  // The mode the key was last seen in, so that a key that went back to tap (an update, a restore or a reset does that) is pointed out.
  const SEEN = 'pk-quick-seen';
  const seenMode = v => { try { if (v === undefined) return localStorage.getItem(SEEN); localStorage.setItem(SEEN, v); } catch (e) { /* storage may be blocked */ } return pc.seen || null; };
  // One control of the section: a name and one line on the left, the choices on the right. options: [[value, label], ...]
  function pcRow({ id, label, hint, options, value, off, pick }) {
    return el('div', { class: 'pc-row', id }, el('div', {}, el('span', { class: 'lbl', id: id + '-l', text: label }), hint.filter(Boolean).map(t => el('p', { text: t }))),
      options ? el('div', { class: 'seg', role: 'group', 'aria-labelledby': id + '-l' }, options.map(([v, name]) => el('button', { type: 'button', 'aria-pressed': v === value ? 'true' : 'false', disabled: off, onclick: () => { if (v !== value) pick(v); } }, name))) : null);
  }
  function pcCopy(intro, text, again) {
    const copied = () => toast('Copied.'), byHand = () => toast('Select the text and copy it by hand.');
    return [el('p', { text: intro }), el('pre', { text }), el('div', { class: 'btnrow' },
      el('button', { type: 'button', text: 'Copy', onclick: () => { try { navigator.clipboard.writeText(text).then(copied, byHand); } catch (e) { byHand(); } } }),
      again ? el('button', { type: 'button', text: 'Check again', onclick: () => readComputer() }) : null)];
  }
  function paintComputer() {
    const s = pc.state, m = pc.mode, box = $('#this-computer');
    // With no usable key the section still shows when this is on, because a lost key must be possible to turn off.
    const keyless = s && !s.old && (s.on || s.plugged) || m && (m.mode === 'unsupported' || m.mode === 'unsettled' || m.leftover);
    box.hidden = !(s || m) || !(ui.view === 'key' || ui.view === 'nokey' && (keyless || pc.asking || pc.said));
    if (box.hidden) return;
    const wait = pc.asking || !!(s && s.busy);
    const rows = [];
    if (s) {
      const label = 'Use this key to unlock this computer';
      rows.push(pcRow(s.old ? { id: 'pc-login', label, hint: ['Update Passkey to use this.'] } : {
        id: 'pc-login', label, value: s.on, options: [[false, 'Off'], [true, 'On']], off: wait || s.locked, pick: v => askComputer(v ? 'computerOn' : 'computerOff'),
        hint: ["Press the key's button instead of typing your password for admin commands, admin windows and the lock screen. Your password still works.",
          s.firstTime && 'The first time, a password box from your system will open.'],
      }));
    }
    if (m) {
      const r = window.PKThisComputer.modeRow(m);
      const row = pcRow({ id: 'pc-mode', label: 'Quick mode', hint: r.hint, value: r.value, off: wait, options: r.options ? [['tap', 'Tap'], ['quick', 'Quick']] : null,
        pick: v => askComputer(v === 'quick' ? 'modeQuick' : 'modeTap') });
      if (r.action) row.firstChild.append(el('button', { type: 'button', class: 'small', text: r.action[0], disabled: wait, onclick: () => r.action[1] === 'check' ? readComputer() : askComputer(r.action[1]) }));
      rows.push(row);
    }
    $('#pc-rows').replaceChildren(...rows);
    const said = pc.asking ? { kind: '', lines: ['Go on in the Passkey window that opened.'] } : s && s.busy ? { kind: '', lines: ['A Passkey window is already open. Answer or close it first.'] }
      : pc.said || (s && s.problem && s.problem.length ? { kind: 'bad', lines: s.problem } : null);
    const add = !!s && !wait && !s.locked && s.otherKey;
    $('#pc-msg').hidden = !said && !add; $('#pc-msg').className = 'pc-msg ' + (said ? said.kind : '');
    $('#pc-msg').replaceChildren(...(said ? said.lines.map(t => el('p', { text: t })) : []),
      ...(add ? [el('p', { text: 'It is on for another key. The key you plugged in is not added yet.' }), el('button', { type: 'button', text: 'Add this key', onclick: () => askComputer('computerOn') })] : []));
    const copy = wait ? null : s && s.snippet ? { intro: window.PKThisComputer.NIX, text: s.snippet, again: true } : pc.said && pc.said.copy;
    $('#pc-copy').hidden = !copy; $('#pc-copy').replaceChildren(...(copy ? pcCopy(copy.intro, copy.text, copy.again) : []));
    const facts = !s || s.old ? [] : [...(s.on ? s.surfaces.map(([n, how]) => n + ': ' + how) : []), ...s.notes];
    $('#pc-more').hidden = !facts.length; $('#pc-more summary').textContent = s && s.on ? 'Where it works' : 'Good to know';
    $('#pc-more-in').replaceChildren(el('ul', {}, facts.map(t => el('li', { text: t }))));
  }
  // What the key answered about the mode. ours: this page just asked for the change, so its own message says what happened.
  function takeMode(m, ours) {
    if (m && m.busy) return;
    pc.mode = m;
    if (!m || m.mode !== 'tap' && m.mode !== 'quick') return;
    if (!ours && m.mode === 'tap' && seenMode() === 'quick') pc.said = { kind: '', lines: [window.PKThisComputer.BACK], copy: null };
    pc.seen = m.mode; seenMode(m.mode);
  }
  function readLogin() {
    return Bridge.call('computerState', undefined, 30000).then(a => {
      if (pc.asking) return;
      const was = pc.state; pc.state = window.PKThisComputer.read(a);
      if (was && pc.state && was.on !== pc.state.on) pc.said = null; // changed somewhere else: the old message is about something past
      // Only a Linux computer can have this, so nobody else is told to update for it.
      if (pc.state && pc.state.old && !(/Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent))) pc.state = null;
      if (pc.state && pc.state.busy) setTimeout(readComputer, 2000); // another tab has the Passkey window: look again until it is done
    });
  }
  function readComputer(ours) {
    if (pc.asking || !Bridge.available()) return Promise.resolve();
    // one after the other: both ask the key
    return pc.reading ||= readLogin().then(() => pc.asking ? null : Bridge.call('modeState', undefined, 30000).then(a => { if (!pc.asking) takeMode(window.PKThisComputer.readMode(a), ours === true); }))
      .then(() => { pc.reading = null; pc.readAt = Date.now(); if (!pc.asking) paintComputer(); });
  }
  async function askComputer(op) {
    if (pc.asking || !pc.state && !pc.mode) return;
    pc.asking = true; pc.said = null; paintComputer();
    // The system's password box has no time limit, so this waits long.
    let a; try { a = await Bridge.call(op, undefined, 1800000); } finally { pc.asking = false; }
    const ofMode = op.startsWith('mode');
    pc.said = ofMode ? window.PKThisComputer.modeOutcome(a, op) : window.PKThisComputer.outcome(a); pc.readAt = Date.now();
    if (!ofMode) {
      const now = a && window.PKThisComputer.read(a.state);
      if (now && !now.old) pc.state = now;
    } else {
      // the answer already says what the key reports, so the row never shows the old mode under the new message
      const now = a && (window.PKThisComputer.readMode(a) || window.PKThisComputer.readMode(a.state));
      if (now && !now.busy) takeMode(now, true);
    }
    paintComputer();
    // what is true now: computer login going takes Quick mode's sudo setting with it, and the other way the rows stay right
    if (pc.reading) await pc.reading;
    await readComputer(true);
  }

  // ---------------------------------------------------------------- the card
  const rgb = c => 'rgb(' + c.join(',') + ')';
  function ensureShade(T) {
    const k = JSON.stringify([T.shade, T.ink, T.labelAlpha]);
    if (!ui.shade || ui.shadeKey !== k || ui.redraw) {
      ui.shade = V.pickShade(T.shade, T.ink, T.labelAlpha, Math.random) || [60, 60, 70]; ui.shadeKey = k; ui.redraw = false;
    }
    return ui.shade;
  }
  function glyph(kind) { return kind === 'none' ? null : el('i', { class: 'pk-g pk-g-' + kind, 'aria-hidden': 'true' }); }
  function buildCard(E, shade) {
    const T = E.theme, W = E.wording, B = E.behaviour, D = E.details, L = E.layout;
    const cat = CATALOGUE[ui.site], entry = S.sites.items.find(x => x.siteKey === cat.key), nick = (entry && entry.nickname) || '';
    const st = ui.state, refused = st === 'refused', press = st === 'press', approval = st === 'fill' || st === 'passkey';
    const wrong = refused && ui.variant === 'wrong', frameBad = refused && ui.variant === 'frame', expired = refused && ui.variant === 'expired';
    const framed = ui.framed || frameBad;
    const origin = wrong ? 'https://signin.examp1e.test' : cat.origin;
    const kindPasskey = st === 'passkey';
    const card = el('div', { class: 'pk' + (L.buttons.placement === 'side' ? ' side' : '') + (T.motion === 'fade' ? ' fade' : '') + (ui.locks ? ' locks' : '') + (result.ok ? '' : ' invalid'), role: 'group', 'aria-label': 'Approval card preview' });
    const set = (k, v) => card.style.setProperty(k, v);
    const ink = V.hexToRgb(T.ink), hex = V.rgbToHex;
    set('--bg', rgb(shade)); set('--ink', T.ink); set('--label', hex(V.blend(ink, shade, T.labelAlpha))); set('--hair', hex(V.blend(ink, shade, 0.5))); set('--soft', hex(V.blend(ink, shade, 0.65))); set('--accent', T.accent);
    set('--fs', T.fontSize + 'px'); set('--fsm', T.smallSize + 'px'); set('--fsite', T.siteSize + 'px'); set('--rad', T.radius + 'px'); set('--lw', T.lineWidth + 'px');
    const dens = { compact: 0.75, normal: 1, roomy: 1.4 }[T.density]; set('--pad', (9 * dens) + 'px'); set('--gap', (3 * dens) + 'px'); set('--bh', L.buttons.height + 'px'); set('--ff', FONTS[T.font]);
    const fact = (cls, label, value, lock) => el('div', { class: 'pk-fact ' + cls, 'data-lock': lock || null }, el('b', { text: label }), el('span', {}, value));
    const outcome = wrong ? LOCKED_TEXT.wrong : frameBad ? LOCKED_TEXT.frame : expired ? LOCKED_TEXT.expired : LOCKED_TEXT.refused;
    const qText = refused ? outcome : press ? W.pressPrompt : W.question;
    const reasonText = approval ? REASONS[ui.reason] : '';
    const two = cat.accounts.length > 1;
    const make = {
      reason: () => el('small', { class: 'pk-reason', 'data-lock': 'first', text: reasonText }),
      title: () => el('div', { class: 'pk-title' }, glyph(T.tagGlyph), W.title),
      question: () => el('div', { class: 'pk-q', text: qText }),
      action: () => fact('', W.labelAction, kindPasskey ? W.actionPasskey : W.actionFill),
      destination: () => {
        const tile = D.siteTile === 'letter' ? el('i', { class: 'pk-tile', 'aria-hidden': 'true', text: origin.replace('https://', '').charAt(0).toUpperCase() }) : null;
        return fact('site', W.labelFor, [tile, origin], 'website');
      },
      name: () => nick ? fact('name', W.labelName, '“' + nick + '”') : null,
      account: () => {
        if (two && approval) {
          const sel = el('select', { 'aria-label': W.labelAccount }, cat.accounts.map(a => el('option', { text: a })));
          return el('div', { class: 'pk-fact' }, el('b', { text: W.labelAccount }), sel);
        }
        return fact('', W.labelAccount, cat.accounts[0]);
      },
      scope: () => framed ? fact('', W.labelScope, 'Frame inside https://portal.example.test via https://ads.example.test', 'locked') : null,
      after: () => approval ? el('div', { class: 'pk-sup pk-fact' }, el('b', { text: W.labelAfter }), el('span', { text: kindPasskey ? W.afterPasskey : W.afterFill })) : null,
      safety: () => {
        const lines = [];
        if (framed && approval) lines.push(LOCKED_TEXT.allowOpen + 'https://ads.example.test' + LOCKED_TEXT.allowClose);
        if (ui.get && approval) lines.push(LOCKED_TEXT.get);
        if (wrong) lines.push('Your saved login belongs to ' + cat.origin + '.');
        if (!lines.length) return null;
        return el('div', { class: 'pk-safety', 'data-lock': 'locked text', text: lines.join(' ') });
      },
      lastUsed: () => fact('', W.labelLastUsed, D.lastUsedStyle === 'relative' ? cat.used : cat.date),
      time: () => fact('', W.labelTime, D.timeFormat === '24h' ? '14:32' : '2:32 PM'),
      expiry: () => {
        if (refused) return null;
        const t = press ? 'The key waits ' + B.pressWaitSeconds + ' seconds for your press.' : W.expiry.replace('{seconds}', String(B.approvalSeconds));
        return el('div', { class: 'pk-sup', 'data-lock': 'always shown', text: t });
      },
      buttons: () => {
        if (refused) return null;
        const ap = el('button', { type: 'button', class: 'ap', disabled: !!reasonText || press }, el('span', { text: W.approveLabel }), el('kbd', { text: B.keyApprove.toUpperCase() }));
        const ca = el('button', { type: 'button', class: 'ca' }, el('span', { text: W.cancelLabel }), el('kbd', { text: B.keyCancel.toUpperCase() }));
        const kids = press ? [ca] : (L.buttons.swap ? [ca, ap] : [ap, ca]);
        return el('div', { class: 'pk-btns', 'data-lock': 'meaning' }, kids);
      },
      fallback: () => el('div', { class: 'pk-sup' }, el('b', { text: W.labelFallback }), W.fallback),
      update: () => (ui.update && approval) ? el('div', { class: 'pk-upd' }, el('span', { text: 'Key update 1.0 available.' }), el('button', { type: 'button' }, el('span', { text: 'Review update' }), el('kbd', { text: B.keyUpdate.toUpperCase() }))) : null,
    };
    const parts = L.parts.filter(p => p.visible || (p.id === 'account' && two));
    const ids = parts.map(p => p.id);
    const built = [];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (L.compactHeader && id === 'title' && ids[i + 1] === 'question') {
        built.push({ id: 'title', node: el('div', { class: 'pk-q pk-head' }, el('span', { class: 't' }, glyph(T.tagGlyph), W.title + ': '), qText) }); i++;
        if (press) built[built.length - 1].node.append(); continue;
      }
      const node = make[id](); if (node) built.push({ id, node });
    }
    if (press) {
      const k = el('div', { class: 'pk-keyline' }, el('span', { class: 'pk-keyglyph', 'aria-hidden': 'true' }, ledEl(S.led.states.waiting.color, S.led.states.waiting.pattern)), el('small', { text: 'The LED on the key blinks while it waits.' }));
      const qi = built.findIndex(b => b.id === 'question' || b.id === 'title' && L.compactHeader);
      built.splice(qi < 0 ? 0 : qi + 1, 0, { id: 'keyline', node: k });
    }
    for (const b of built) card.append(b.node);
    if (L.buttons.placement === 'side') {
      const bi = built.findIndex(b => b.id === 'buttons');
      if (bi >= 0) {
        const factIds = ['action', 'destination', 'name', 'account', 'scope'];
        const first = built.findIndex(b => factIds.includes(b.id));
        if (first >= 0 && first < bi) {
          for (let i = first; i < bi; i++) built[i].node.style.gridColumn = '1';
          built[bi].node.style.gridColumn = '2'; built[bi].node.style.gridRow = (first + 1) + ' / span ' + (bi - first);
        }
      }
    }
    return card;
  }

  function buildStage() {
    const stage = $('#stage'); stage.replaceChildren();
    const hardErr = result.errors.some(e => e.rule === 'R-SCHEMA');
    if (!hardErr) lastGood = clone(S);
    const eff = V.effective(lastGood, ui.surface), E = eff.settings;
    if (hardErr) stage.append(el('div', { class: 'banner', text: 'One setting is not allowed. This shows your last good settings.' }));
    else if (!result.ok) stage.append(el('div', { class: 'banner', text: 'Something needs fixing. Passkey would use its standard look until you do.' }));
    if (!CATALOGUE.length) {
      stage.append(el('p', { text: 'Add a site to preview its approval prompt.' }));
      $('#shade-cap').replaceChildren();
      $('#notes').replaceChildren();
      return;
    }
    const shade = ensureShade(E.theme);
    const card = buildCard(E, shade);
    const wrap = el('div', { class: 'cardwrap' }, card); wrap.style.setProperty('--cw', ui.width === 'wide' ? '410px' : '300px');
    if (ui.surface === 'browser') {
      stage.append(el('div', { class: 'win' },
        el('div', { class: 'win-bar' }, el('i'), el('i'), el('i'), el('span', { class: 'win-url', text: ui.state === 'refused' && ui.variant === 'wrong' ? 'https://signin.examp1e.test' : CATALOGUE[ui.site].origin })),
        el('div', { class: 'page' }, el('h4', { text: 'Sign in' }), el('div', { class: 'fi on', text: 'Username' }), wrap, el('div', { class: 'fi', text: 'Password' }))));
    } else {
      stage.append(el('div', { class: 'login' }, el('div', { class: 'av', text: 'A' }), el('div', { text: 'alex' }), wrap, el('div', { class: 'fi', text: 'Password' })));
    }
    $('#shade-cap').replaceChildren(el('i', {}), 'Background ' + rgb(shade) + '. Every box gets a new one.');
    $('#shade-cap i').style.background = rgb(shade);
    const notes = $('#notes'); notes.replaceChildren(...eff.notes.map(n => el('p', { text: n })));
    if (ui.surface === 'login') notes.append(el('p', { text: 'Computer login screens use your text colour, accent colour and line width.' }));
  }

  // ---------------------------------------------------------------- checks
  const TAB_OF = [[/^layout|^details/, 'layout'], [/^wording/, 'wording'], [/^led/, 'led'], [/^sound/, 'sounds'], [/^(behaviour|name|language)/, 'timing'], [/^sites/, 'sites']];
  const tabOf = p => (TAB_OF.find(([r]) => r.test(p)) || [0, 'look'])[1];
  const covers = (f, path) => path === f.path || path.indexOf(f.path + '.') === 0 || path.indexOf(f.path + '[') === 0;
  // The rules name lights by their field name. People see the names used on this page.
  function plain(e) {
    const m = e.rule === 'R-LED-DISTINCT' && /^The (\w+) and (\w+) /.exec(e.message);
    if (m) return 'The lights for "' + LED_NAMES[m[1]] + '" and "' + LED_NAMES[m[2]] + '" look too much alike. Change one of them.';
    return e.message.replace(/^The (\w+) state may/, (all, k) => LED_NAMES[k] ? 'The light for "' + LED_NAMES[k] + '" may' : all);
  }
  function goTo(path) {
    let f = SIMPLE.find(x => covers(x, path));
    if (!f || /\.pattern$/.test(path)) { const id = tabOf(path); openTab(id, id); f = FIELDS.find(x => covers(x, path)); }
    const t = f && f.root.querySelector('input,select,button'); if (t) { t.focus(); t.scrollIntoView({ block: 'center' }); }
  }
  function paintErrors() {
    for (const f of FIELDS.concat(SIMPLE.filter((x, i) => SIMPLE.findIndex(y => y.root === x.root) === i))) {
      const mine = SIMPLE.filter(x => x.root === f.root), errs = result.errors.filter(e => (mine.length ? mine : [f]).some(x => covers(x, e.path)));
      f.root.classList.toggle('bad', errs.length > 0);
      const box = f.root.querySelector('.err'); if (box) box.textContent = errs.map(plain).join(' ');
    }
    for (const h of HOOKS) h();
    for (const h of SIMPLE_HOOKS) h();
  }
  const unsaved = () => V.diff(BASE, S).length > 0;
  // With nothing changed there is nothing to save, unless the key itself does not hold these settings as confirmed ones.
  const canSave = () => unsaved() || keyInfo.mode === 'key' && keyInfo.state !== 'confirmed';
  function buildChecks() {
    const n = result.errors.length;
    $('#chip-state').textContent = n ? 'Checks: ' + n + ' problem' + (n === 1 ? '' : 's') : 'Checks: all pass';
    $('#chip-state').className = 'chip' + (n ? ' warn' : ' fill');
    $('#checks').replaceChildren(...(n ? [el('ul', { class: 'vlist' }, result.errors.map(e => el('li', { title: e.rule }, el('span', { text: plain(e) }), el('button', { type: 'button', class: 'small', text: 'Show me', onclick: () => goTo(e.path) }))))] : []));
    $('#check-notes').replaceChildren(...(n ? [] : [el('p', { class: 'hint', text: 'The settings are ' + V.byteLength(V.canonical(S)).toLocaleString('en') + ' bytes of 8,192.' })]), ...result.warnings.map(e => el('p', { class: 'hint', text: e.message })));
    buildSave();
  }
  function buildSave() {
    const n = result.errors.length, dirty = unsaved(), key = keyInfo.mode === 'key', u = $('#btn-update'), m = $('#save-msg');
    u.textContent = key ? 'Save to key' : 'Save as a file';
    u.disabled = ui.busy; u.setAttribute('aria-disabled', n || !canSave() ? 'true' : 'false');
    $('#btn-revert').hidden = !dirty; $('#btn-revert').disabled = ui.busy;
    const note = ui.note || (n ? { kind: 'bad', text: n === 1 ? 'Fix this before you save.' : 'Fix these ' + n + ' things before you save.' } : { kind: '', text: dirty ? 'Your changes are not saved yet.' : !key ? 'Change something to see how it works.' : keyInfo.state === 'candidate' ? 'Save to keep these settings.' : 'No changes yet.' });
    m.textContent = note.text; m.className = note.kind;
  }
  function say(kind, text) { ui.note = { kind, text }; buildSave(); }
  let pending = 0;
  function changed(rebuildPanel) {
    result = V.validate(S, SCHEMA); ui.note = null; $('#toast').hidden = true;
    buildChecks(); buildStage(); paintErrors(); saveDraft();
    if (rebuildPanel) buildPanel();
    cancelAnimationFrame(pending);
  }

  // ---------------------------------------------------------------- Save
  async function sha256hex(str) { try { if (!(window.crypto && crypto.subtle)) return null; const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)); return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join(''); } catch (e) { return null; } }
  // "Light: Resting, colour" instead of led.states.idle.color. The field name stays as the row's tooltip, because the Passkey window lists field names.
  function rowName(path) {
    let m;
    if (path === 'led.brightness') return 'Light: brightness';
    if (path === 'layout.parts (order)') return 'Approval box: order of the parts';
    if (path === 'sites.items (order)') return 'Sites: order';
    if ((m = /^led\.states\.(\w+)\.(\w+)$/.exec(path))) return 'Light: ' + LED_NAMES[m[1]] + ', ' + (m[2] === 'color' ? 'colour' : 'blinking');
    if ((m = /^layout\.parts\[(\w+)\]/.exec(path))) return 'Approval box: show ' + PART_LABEL[m[1]];
    if ((m = /^sites\.items\[(\w+)[^\]]*\]\.(\w+)/.exec(path))) { const c = CATALOGUE.find(x => x.key === m[1]); return 'Site ' + (c ? c.origin.replace('https://', '') : m[1]) + ', ' + m[2]; }
    const n = nodeAt(path); return n && n.title || path;
  }
  function downloadSettings() {
    const url = URL.createObjectURL(new Blob([V.canonical(S)], { type: 'application/json' }));
    const a = el('a', { href: url, download: 'passkey-settings-' + S.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.json' });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  async function openUpdate() {
    if (result.errors.length) { toast(result.errors.length === 1 ? 'Fix the problem above Save first.' : 'Fix the ' + result.errors.length + ' problems above Save first.'); return; }
    if (!canSave()) { toast('Nothing to save yet. Change a setting first.'); return; }
    const text = V.canonical(S), bytes = V.byteLength(text), hash = await sha256hex(text), rows = V.diff(BASE, S), key = keyInfo.mode === 'key';
    const d = $('#dlg-update'), show = v => v === undefined ? '(none)' : v === 'true' ? 'yes' : v === 'false' ? 'no' : /^"[^"]*"$/.test(v) ? v.slice(1, -1) || '(empty)' : v;
    // The same first 6 bytes, written the same way, as the Fingerprint line in the Passkey window (settings.js in the extension).
    const print = hash ? hash.slice(0, 12).match(/../g).join(' ') : null;
    d.replaceChildren(...[
      el('h2', { id: 'dlg-h', text: key ? 'Save to your key?' : 'Save as a file?' }),
      key ? el('ol', { class: 'steps' }, el('li', {}, el('span', {}, 'A Passkey window opens. ', print ? ['Check that its fingerprint is ', el('b', { class: 'print', text: print }), ', then click Write.'] : 'Check the changes, then click Write.')), el('li', {}, el('span', { text: 'Press the button on your key.' })))
        : el('p', { text: 'This is demo mode, so nothing goes to a key. You can open the file here later, when your key is connected.' }),
      key ? el('p', { text: 'If anything goes wrong, your key keeps its old settings.' }) : null,
      rows.length ? el('details', { open: rows.length < 8 }, el('summary', { text: 'Changed settings (' + rows.length + ')' }), el('table', {}, rows.map(r => el('tr', { title: r.path }, el('td', { text: rowName(r.path) }), el('td', { text: show(r.from) + '  ->  ' + show(r.to) }))))) : el('p', { text: 'Nothing changed since you opened this page.' }),
      el('details', {}, el('summary', { text: 'Technical details' }), el('dl', {}, el('dt', { text: 'Settings' }), el('dd', { text: S.name }), el('dt', { text: 'Size' }), el('dd', { text: bytes.toLocaleString('en') + ' bytes of 8,192' }),
        el('dt', { text: 'SHA-256' }), el('dd', { text: hash || 'not available in this browser' }), el('dt', { text: 'Key' }), el('dd', { text: key ? keyInfo.summary : 'Demo key 0000-DEMO (made up)' }))),
      el('div', { class: 'btnrow' },
        key ? el('button', { type: 'button', class: 'primary', id: 'dlg-write', text: 'Save to key', onclick: () => { d.close(); write('apply', S); } })
          : el('button', { type: 'button', class: 'primary', text: 'Download file', onclick: () => { downloadSettings(); d.close(); } }),
        el('button', { type: 'button', text: 'Not now', onclick: () => d.close() }))].filter(Boolean));
    if (!d.open) d.showModal();
  }
  // Every change to a key goes through here: the extension's own window asks first, then the key asks for its press.
  async function write(op, doc) {
    if (ui.busy) return;
    ui.busy = true; say('', 'Now go to the Passkey window, click Write, then press your key.');
    let res; try { res = await Bridge.call(op, doc); } finally { ui.busy = false; }
    await afterWrite(res);
  }

  // ---------------------------------------------------------------- toolbar
  function seg(id, items, key) {
    const box = $(id); box.replaceChildren(...items.map(([v, label]) => el('button', { type: 'button', 'aria-pressed': ui[key] === v ? 'true' : 'false', onclick: () => { ui[key] = v; ui.redraw = false; seg(id, items, key); if (key === 'state') $('#sel-variant').hidden = ui.state !== 'refused'; buildStage(); } }, label)));
  }
  function buildToolbar() {
    seg('#seg-state', [['fill', 'Password'], ['passkey', 'Passkey'], ['press', 'Press the key'], ['refused', 'Refused']], 'state');
    seg('#seg-surface', [['browser', 'Website'], ['login', 'Computer login']], 'surface');
    seg('#seg-width', [['wide', 'Wide'], ['narrow', 'Narrow']], 'width');
    const v = $('#sel-variant'); v.replaceChildren(...[['wrong', 'Wrong site'], ['frame', 'Login inside another site'], ['expired', 'Too late']].map(([a, b]) => el('option', { value: a, text: b }))); v.value = ui.variant; v.hidden = ui.state !== 'refused';
    v.onchange = () => { ui.variant = v.value; buildStage(); };
    const s = $('#sel-site'); s.replaceChildren(...CATALOGUE.map((c, i) => el('option', { value: String(i), text: c.origin.replace('https://', '') }))); s.value = String(ui.site); s.onchange = () => { ui.site = Number(s.value); buildStage(); };
    const r = $('#sel-reason'); r.replaceChildren(...Object.keys(REASONS).map(k => el('option', { value: k, text: k === 'none' ? '(it is on)' : REASONS[k] }))); r.value = ui.reason; r.onchange = () => { ui.reason = r.value; buildStage(); };
    for (const [id, key] of [['#ck-frame', 'framed'], ['#ck-get', 'get'], ['#ck-update', 'update'], ['#ck-locks', 'locks']]) { const c = $(id); c.checked = ui[key]; c.onchange = () => { ui[key] = c.checked; buildStage(); }; }
    $('#btn-shade').onclick = () => { ui.redraw = true; buildStage(); };
  }

  // ---------------------------------------------------------------- actions
  function doReset() { S = withSites(FACTORY(), false); ui.shade = null; buildPanel(); changed(true); toast('Everything is back to the start.'); }
  function askReset() {
    $('#reset-text').textContent = keyInfo.mode === 'key' ? 'Your key goes back to its built in settings and your site nicknames are cleared. You confirm in the Passkey window and press your key.' : 'Every setting here goes back to the start and site nicknames are cleared.';
    $('#dlg-reset').showModal();
  }
  function importFile(file) {
    const r = new FileReader();
    r.onload = () => {
      let data; try { data = JSON.parse(String(r.result)); } catch (e) { say('bad', 'That is not a Passkey settings file. Nothing changed.'); return; }
      const res = V.validate(data, SCHEMA), hard = res.errors.filter(e => e.rule === 'R-SCHEMA');
      if (hard.length) { say('bad', 'That file cannot be used. Nothing changed. ' + (hard.length === 1 ? '' : hard.length + ' problems. The first: ') + hard[0].message); return; }
      S = withSites(data, false); ui.shade = null; buildPanel(); changed(true); toast(res.ok ? 'File opened. Save to keep it.' : 'File opened, but some settings need fixing.');
    };
    r.readAsText(file);
  }

  // ---------------------------------------------------------------- scenes, for screenshots and quick links
  const SCENES = [
    ['editor', 'Start'], ['passkey', 'Passkey sign in'], ['press', 'Press the key'], ['refused', 'Refused, wrong site'],
    ['custom', 'A custom look'], ['light', 'Light, computer login'], ['error', 'A mistake'], ['layout', 'Order of the parts'],
  ];
  function applyScene(name) {
    S = withSites(FACTORY(), true); BASE = clone(S); ui.shade = null;
    Object.assign(ui, { more: name !== 'editor', tab: null, state: 'fill', surface: 'browser', width: 'wide', site: 0, framed: false, get: false, update: false, reason: 'none', locks: false, ledOne: false });
    if (name === 'passkey') { ui.state = 'passkey'; ui.site = 1; ui.tab = 'wording'; }
    if (name === 'press') { ui.state = 'press'; ui.tab = 'led'; }
    if (name === 'refused') { ui.state = 'refused'; ui.variant = 'wrong'; ui.tab = 'wording'; }
    if (name === 'layout') { ui.tab = 'layout'; ui.get = true; ui.locks = true; }
    if (name === 'custom') {
      S = withSites(clone(THEMES['amber-pixel']), true); S.name = 'My pixel key'; S.wording.question = 'Let this one in?'; S.wording.approveLabel = 'Allow'; S.wording.cancelLabel = 'Stop';
      S.layout.buttons.placement = 'side'; S.theme.siteSize = 13; S.theme.density = 'roomy'; S.layout.parts.find(p => p.id === 'lastUsed').visible = true;
      BASE = withSites(FACTORY(), true); ui.surface = 'login'; ui.tab = 'look'; ui.site = 0;
    }
    if (name === 'light') { S = withSites(clone(THEMES.light), true); BASE = withSites(FACTORY(), true); ui.surface = 'login'; ui.tab = 'look'; ui.state = 'fill'; }
    if (name === 'error') {
      S.theme.ink = '#8A5F12'; S.wording.actionPasskey = 'Sign in to paypal.com'; ui.tab = 'look';
      const parts = S.layout.parts; parts.splice(parts.length - 1, 0, parts.splice(parts.findIndex(p => p.id === 'buttons'), 1)[0]); parts.splice(3, 0, parts.splice(parts.findIndex(p => p.id === 'fallback'), 1)[0]);
    }
    result = V.validate(S, SCHEMA); lastGood = clone(S);
    buildTabs(); buildToolbar(); buildPanel(); changed(); setView('demo');
  }
  function routeScene() {
    const m = /scene=([a-z]+)/.exec(location.hash);
    if (!m || !SCENES.some(s => s[0] === m[1])) return false;
    // A scene replaces every setting with demo values, so it never runs over what was read from a key.
    if (keyInfo.mode === 'key') { toast('Examples are for demo mode only. Your key settings were left as they are.'); return false; }
    applyScene(m[1]); return true;
  }

  // ---------------------------------------------------------------- start
  function describeKey(r) {
    $('#scenes').replaceChildren(); // demo only
    keyInfo.mode = 'key'; keyInfo.supported = true; keyInfo.state = r.state; keyInfo.generation = r.generation; keyInfo.safe = r.safeMode === true; keyInfo.corrupt = r.corrupt === true;
    keyInfo.summary = r.state + ', generation ' + r.generation + (keyInfo.safe ? ', SAFE MODE' : '') + (keyInfo.corrupt ? ', a damaged copy was ignored' : '');
    $('#chip-key').textContent = 'Key: ' + keyInfo.summary;
    $('.chip.warn').textContent = keyInfo.safe ? 'Key is in safe mode' : 'Connected to your key';
    setView('key');
  }
  // The answer comes from outside the page: its shape is checked before anything is indexed into it.
  function stateReadable(r) {
    const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v), str = v => typeof v === 'string';
    if (r.document != null && (!obj(r.document) || V.validate(r.document, SCHEMA).errors.some(e => e.rule === 'R-SCHEMA'))) return false;
    return r.sites == null || Array.isArray(r.sites) && r.sites.every(x => obj(x) && str(x.origin) && str(x.siteKey) && /^[0-9a-f]{16}$/.test(x.siteKey)
      && (x.accounts == null || Array.isArray(x.accounts) && x.accounts.every(str)));
  }
  // Read the key's settings and sites through the bridge. Anything but a clear answer connects nothing: the page says what to do, and demo mode is still there.
  async function connect() {
    if (ui.view !== 'key' && ui.view !== 'demo') setView('looking');
    const failed = why => { if (ui.view !== 'demo') setView('nokey', why); return false; };
    const r = await Bridge.call('state');
    if (r && r.supported === false) return failed('old');
    if (r && r.errorCode === 'KEY_NOT_INSERTED') return failed('absent');
    if (!r || r.error || r.errorCode || r.supported !== true) return failed('silent');
    if (!stateReadable(r)) { toast('Your key gave an answer this page cannot read. Nothing was changed.'); return failed('unreadable'); }
    if (Array.isArray(r.sites)) { CATALOGUE.length = 0; for (const x of r.sites) CATALOGUE.push({ origin: x.origin, key: x.siteKey, accounts: x.accounts && x.accounts.length ? x.accounts : ['(account)'], used: '', date: '', nick: '' }); }
    S = withSites(r.document ? clone(r.document) : FACTORY(), false); BASE = clone(S); ui.shade = null; ui.site = 0;
    describeKey(r); clearDraft(); $('#chip-state').textContent = 'Checks: starting';
    return true;
  }
  const REFUSALS = {
    REFUSED: 'You held the button, so your key said no.', TIMEOUT: 'Your key was not pressed in time.', CANCELLED: 'You cancelled in the Passkey window.', CONFIRM_TIMEOUT: 'The Passkey window waited too long.',
    BUSY: 'A Passkey window is already open. Answer or close it first.', KEY_NOT_INSERTED: 'Your key is not plugged in.', INVALID_SETTINGS: 'Passkey does not allow these settings.', TOO_LONG: 'These settings are too big for your key.', NOT_FOUND: 'There are no older settings to go back to.',
    CONFIRM_WINDOW_FAILED: 'The Passkey window could not open.',
  };
  async function afterWrite(res) {
    if (res && res.ok) { const ok = await connect(); buildTabs(); buildPanel(); changed(); readComputer(); say(ok ? 'good' : 'bad', ok ? 'Saved. Your key has the new settings.' : 'Saved, but your key could not be read again. Reload this page.'); return ok; }
    const word = res && (res.errorCode || res.error) || 'no answer';
    readComputer(); // a write that fails can still change the key's mode, so the row is read again
    // An unknown code can come after the key took the settings, so then the page does not claim that nothing changed.
    say('bad', REFUSALS[word] ? 'Not saved. ' + REFUSALS[word] + (unsaved() ? ' Your changes are still here.' : '') : 'Something went wrong (' + word + '). Reload this page to see what your key holds.');
    return false;
  }

  function init() {
    $('#btn-update').addEventListener('click', openUpdate);
    $('#btn-rollback').addEventListener('click', () => write('revert'));
    $('#reset-yes').addEventListener('click', async () => { $('#dlg-reset').close(); if (keyInfo.mode === 'key') await write('reset'); else doReset(); });
    $('#reset-no').addEventListener('click', () => $('#dlg-reset').close());
    $('#btn-revert').addEventListener('click', () => { S = clone(BASE); ui.shade = null; buildPanel(); changed(true); toast('Your changes were undone.'); });
    $('#btn-more').addEventListener('click', () => { ui.more = !ui.more; buildTabs(); });
    for (const id of ['#btn-demo', '#btn-demo2']) $(id).addEventListener('click', () => { setView('demo'); window.scrollTo(0, 0); });
    $('#btn-connect').addEventListener('click', () => { if (Bridge.available()) { ui.view = 'nokey'; key(); } else setView('setup'); });
    $('#btn-again').addEventListener('click', () => key());
    buildSimple();
    $('#file-import').addEventListener('change', e => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ''; });
    $('#scenes').replaceChildren(el('span', { text: 'Examples:' }), ...SCENES.map(([id, label]) => el('a', { href: '#scene=' + id, text: label })));
    window.addEventListener('hashchange', routeScene);
    const start = () => { result = V.validate(S, SCHEMA); lastGood = clone(S); buildTabs(); buildToolbar(); buildPanel(); changed(); };
    const key = () => connect().then(ok => { if (ok) start(); return readComputer(); });
    // Back from a terminal, the settings app or another tab: what is on may have changed.
    window.addEventListener('focus', () => { if ((pc.mode || pc.state && !pc.state.old) && Date.now() - pc.readAt > 5000) readComputer(); });
    if (routeScene()) return;
    if (Bridge.available()) {
      connect().then(ok => { if (!ok) loadDraft(); start(); return readComputer(); });
    } else {
      loadDraft();
      start();
      // The extension checks its editor address in the background before
      // advertising the bridge. On reload that can finish after this script.
      const bridge = new MutationObserver(() => {
        if (!Bridge.available()) return;
        bridge.disconnect();
        key();
      });
      bridge.observe(document.documentElement, { attributes: true, attributeFilter: ['data-passkey-editor-bridge'] });
    }
  }
  init();
  window.PKEditor = { get settings() { return S; }, validate: () => V.validate(S, SCHEMA) };
})();
