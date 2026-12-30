/* Key editor, section "This computer". This file turns the answers of the Passkey program (local-login-fido/CONTRACT.md) into what the section shows. It draws
   nothing and asks nothing: editor.js does that. The answers come from outside the page, so only known fields of the right type are used, as plain text. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PKThisComputer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const str = v => typeof v === 'string' ? v.slice(0, 2000) : '';
  const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const pick = (table, k) => typeof k === 'string' && Object.hasOwn(table, k) ? table[k] : null;
  const NIX = 'Add these lines to your configuration, rebuild, then turn it on.';
  const PROBLEMS = {
    DIFFERENT_OPTIONS: "This computer's sign-in settings differ between screens, so this cannot be changed here.",
    KEY_FILE_PROBLEM: 'The list of keys on this computer is damaged, so this cannot be changed here.',
  };
  const ACCEPTS = { password: 'password only', 'key-or-password': "press the key's button, or type the password", 'key-and-password': 'needs the key and the password', other: 'set up in its own way' };

  // read(answer) -> null (show nothing), { old: true } (the extension or the program does not have this yet), or the state.
  function read(a) {
    if (!obj(a)) return null;
    if (a.error === 'UnknownOp' || a.errorCode === 'OLD_PROGRAM') return { old: true };
    if (a.supported !== true || typeof a.on !== 'boolean') return null;
    const system = str(a.system), problem = str(a.problem);
    return {
      old: false, on: a.on, busy: a.busy === true, plugged: a.keyPluggedIn === true,
      otherKey: a.on && a.pluggedKeyRegistered === false,
      firstTime: !a.on && system === 'NEEDS_ADMIN',
      snippet: system === 'NIXOS_CONFIG' ? str(a.snippet) : '',
      problem: problem ? [pick(PROBLEMS, problem) || 'Something is wrong with the sign-in settings of this computer.', str(a.detail)].filter(Boolean) : [],
      // the switch cannot work until this is dealt with
      locked: system === 'NIXOS_CONFIG' || !!problem,
      surfaces: (Array.isArray(a.surfaces) ? a.surfaces : []).filter(obj).slice(0, 12).map(s => [str(s.name), pick(ACCEPTS, s.accepts) || ACCEPTS.other]).filter(s => s[0]),
      notes: (Array.isArray(a.notes) ? a.notes : []).map(str).filter(Boolean).slice(0, 8),
    };
  }

  // What the extension says itself. Everything the program says comes with its own sentence.
  const WORDS = {
    CANCELLED: ['', 'Cancelled. Nothing changed.'],
    CANCELLED_LATE: ['good', 'Your key was already accepted before you cancelled, so this is on.'],
    CONFIRM_TIMEOUT: ['', 'The Passkey window waited too long, so nothing changed.'],
    CONFIRM_WINDOW_FAILED: ['bad', 'The Passkey window could not open. Nothing changed.'],
    BUSY: ['bad', 'A Passkey window is already open. Answer or close it first.'],
    HELPER_GONE: ['bad', 'The Passkey program stopped. Check what is on, then try again.'],
    OLD_PROGRAM: ['bad', 'Update Passkey to use this.'],
    UnknownOp: ['bad', 'Update Passkey to use this.'],
    NoAnswer: ['bad', 'The Passkey extension did not answer. Reload this page to see what is on.'],
  };
  // outcome(answer) -> { kind: good | bad | '', lines, copy: { intro, text } or null }
  function outcome(a) {
    if (!obj(a)) a = { error: 'NoAnswer' };
    const word = str(a.result), said = str(a.message), detail = str(a.detail);
    if (!word || !said) {
      const [kind, text] = pick(WORDS, a.errorCode) || pick(WORDS, a.error) || ['bad', 'Something went wrong. Check what is on, then try again.'];
      return { kind, lines: [text, detail].filter(Boolean), copy: null };
    }
    const good = word === 'DONE' || word === 'OFF_DONE' || word === 'NOTHING_TO_REMOVE';
    const copy = word === 'NIXOS_CONFIG' && str(a.snippet) ? { intro: NIX, text: str(a.snippet) }
      : word === 'KEY_FILE_MANAGED' && str(a.line) ? { intro: 'An administrator can add this text to that file:', text: str(a.line) } : null;
    return { kind: good ? 'good' : word === 'CANCELLED' ? '' : 'bad', lines: [said, detail, good ? str(a.note) : ''].filter(Boolean), copy };
  }
  // ---- Tap or Quick mode (key firmware 0.14, quick-mode/CONTRACT.md). The mode shown is only what the key itself answered.
  const UNSETTLED = 'Quick mode is not turned off for good. Nothing is released without a press now, but quick mode may come back when the key is unplugged.';
  const BACK = 'Your key is back in tap mode.';

  // readMode(answer) -> null (show nothing) or the row's facts. { busy: true } while the Passkey window is open: keep what was shown.
  function readMode(a) {
    if (!obj(a)) return null;
    if (a.errorCode === 'BUSY') return { busy: true };
    const c = obj(a.computer) ? a.computer : null;
    if (!c) return null; // the extension or the program does not have this yet
    const mode = ['tap', 'quick', 'unsettled', 'unsupported'].includes(a.mode) ? a.mode : 'unknown';
    return { mode, missing: a.errorCode === 'KEY_NOT_INSERTED', message: str(a.message), linux: c.linux === true, login: c.login === true, remote: c.remote === true,
      incomplete: c.incomplete === true, leftover: c.leftover === true, nixos: c.nixos === true };
  }

  // modeRow(facts) -> { hint: lines, value: 'tap' | 'quick' | null, options: whether the two choices show, action: [words, op] | null }
  function modeRow(m) {
    const row = { hint: [], options: false, value: null, action: null };
    if (m.mode === 'unsupported') { row.hint.push('Update your key to use Quick mode. It needs firmware 0.14 or later.'); return row; }
    if (m.mode === 'unsettled') { row.hint.push(UNSETTLED); row.action = ['Try again', 'modeTap']; return row; }
    if (m.mode === 'unknown') {
      row.hint.push(m.missing ? 'Plug in your key to see or change this.' : m.message || 'Your key did not say which mode it is in.');
      row.action = ['Check again', 'check'];
      return row;
    }
    row.options = true; row.value = m.mode;
    const sudo = m.linux && m.login, ssh = m.linux && m.remote;
    const what = ['saved passwords', sudo && 'sudo at this unlocked computer', ssh && 'SSH logins after Accept'].filter(Boolean);
    const list = what.length > 1 ? what.slice(0, -1).join(', ') + ' and ' + what[what.length - 1] : what[0];
    row.hint.push(m.mode === 'tap' ? 'Your key asks for a press each time. Quick needs none for ' + list + '. That is more risk.'
      : 'No press for ' + list + '. Passkey sign ins and the lock screen still ask.');
    if (!m.linux) row.hint.push('On Windows, Quick mode changes websites only.');
    else if (!m.login && !m.remote) row.hint.push('Computer login is off, so Quick mode changes websites only.');
    if (m.mode === 'quick' && m.incomplete) {
      row.hint.push('This computer is not set up for it yet, so ' + (m.login ? 'sudo' : 'an SSH login') + ' still asks for a press.');
      row.action = ['Set up', 'modeQuick'];
    } else if (m.mode === 'tap' && m.leftover) {
      row.hint.push('A sudo setting for Quick mode is still on this computer. It does nothing in tap mode.');
      row.action = ['Remove', 'modeRemove'];
    }
    return row;
  }

  // modeOutcome(answer, op) -> the same shape as outcome().
  function modeOutcome(a, op) {
    if (!obj(a)) a = { error: 'NoAnswer' };
    const said = str(a.message), detail = str(a.detail);
    const done = (kind, ...lines) => ({ kind, lines: lines.filter(Boolean), copy: null });
    if (a.errorCode === 'CANCELLED_LATE') return done('good', 'Quick mode is on. The button had been held before you cancelled.', detail);
    if (a.errorCode || a.error) {
      const known = pick(WORDS, a.errorCode) || pick(WORDS, a.error);
      return done(a.errorCode === 'CANCELLED' ? '' : 'bad', known && a.errorCode !== 'CANCELLED_LATE' ? known[1] : said || 'Something went wrong. Check the mode, then try again.', detail);
    }
    if (a.changed === false) return done('bad', said || 'Nothing changed.');
    if (op === 'modeRemove') return done(said ? 'bad' : 'good', said || 'The sudo setting is removed.');
    if (a.mode === 'unsettled') return done('bad', UNSETTLED, said);
    if (op === 'modeQuick') return a.mode === 'quick' ? done('good', 'Quick mode is on.', said) : done('bad', said || 'Quick mode is not on.');
    return a.mode === 'tap' ? done('good', BACK, said) : done('bad', 'Your key did not say it is in tap mode. Try again.', said);
  }
  return { read, outcome, NIX, readMode, modeRow, modeOutcome, UNSETTLED, BACK };
});
