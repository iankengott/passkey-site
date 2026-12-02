/* Key editor, Backup panel (firmware 0.11). This file turns the backup STATUS the Passkey software reports into plain sentences, and lists the commands the owner
   types in a terminal. It has no way to start a backup, a restore or a setup, and it never sees the recovery key or a password: the software cuts its answer down
   to numbers, one date and yes or no before the extension passes it on, and this file takes only those fields again and ignores everything else. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PKBackupStatus = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The commands, shown as text for the owner to run in a terminal (Windows: PowerShell). Nothing here is run by the page.
  const COMMANDS = [
    { cmd: 'passkey backup status', what: 'Shows the same facts as this panel, and the backup files in your backup folder.', press: false },
    { cmd: 'passkey backup setup', what: 'Makes the recovery key. The screen shows it once. Write it on paper by hand.', press: true },
    { cmd: 'passkey backup sheet', what: 'Writes a blank recovery sheet to print and fill in by hand. No key is on it.', press: false },
    { cmd: 'passkey backup create', what: 'Backs up your saved passwords and your site list into one encrypted file, then checks it.', press: true },
    { cmd: 'passkey backup create --sites-only', what: 'Makes a list of your sites and accounts with no password in it.', press: false },
    { cmd: 'passkey backup verify FILE', what: 'Checks a backup file and shows how many passwords and sites are in it. Asks for the recovery key in the terminal.', press: false },
    { cmd: 'passkey backup restore FILE', what: 'Puts a backup on a key that holds no saved passwords. Asks for the recovery key in the terminal.', press: true },
    { cmd: 'passkey backup rotate', what: 'Makes a new recovery key. Old files still open with the old sheet.', press: true },
  ];

  const WHAT_IS_IN = [
    'Your saved passwords (up to 16).',
    'Your site list: the sites, the user names and the allowed parent sites.',
    'Your settings from this editor. They come back unconfirmed, so you confirm or go back as usual.',
  ];
  const WHAT_IS_NOT_IN = [
    'Passkeys. They stay on the key. At each site, add a second key or use the site\'s own recovery.',
    'The key\'s identity. A new key makes its own.',
    'The recovery key. It is on your paper sheet only.',
  ];

  const isInt = v => typeof v === 'number' && Number.isFinite(v) && Math.floor(v) === v && v >= 0 && v <= 0xffffffff;
  const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

  // describe(answer) -> { kind, headline, facts: [[label, value], ...], next: 'a sentence or empty' }
  // kind: unknown | old-firmware | no-key | waiting | ready
  function describe(a) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) {
      return { kind: 'unknown', headline: 'The backup status could not be read.', facts: [], next: 'Run passkey backup status in a terminal.' };
    }
    if (typeof a.errorCode === 'string' || typeof a.error === 'string') {
      return { kind: 'unknown', headline: 'The backup status could not be read.', facts: [], next: 'Plug in your key, then run passkey backup status in a terminal.' };
    }
    if (a.supported === false) {
      return { kind: 'old-firmware', headline: 'This key has no backup. It needs firmware 0.11 or later.', facts: [], next: 'Update the key, then come back.' };
    }
    if (a.supported !== true) {
      return { kind: 'unknown', headline: 'The backup status could not be read.', facts: [], next: 'Run passkey backup status in a terminal.' };
    }
    if (a.keySet !== true) {
      if (a.newKeyWaiting === true) {
        return { kind: 'waiting', headline: 'A new recovery key was made but not confirmed.', facts: [], next: 'Run passkey backup setup again. The key keeps nothing until you type the check group.' };
      }
      return { kind: 'no-key', headline: 'No recovery key yet. No backup can be made.', facts: [], next: 'Run passkey backup setup.' };
    }
    const facts = [];
    const n = isInt(a.number) ? a.number : null;
    facts.push(['Newest backup number', n === null ? 'unknown' : String(n)]);
    const local = isInt(a.lastLocalNumber) && isDate(a.lastDate) ? a.lastLocalNumber : null;
    facts.push(['Last verified local backup', local === null ? 'unknown' : 'Number ' + local + ', ' + a.lastDate]);
    if (isInt(a.passwordChangesSince)) facts.push(['Saved password changes since the last backup', String(a.passwordChangesSince)]);
    if (a.sitesChangedSince === true) facts.push(['Site list or settings', 'changed since the last backup']);
    else if (a.sitesChangedSince === false) facts.push(['Site list or settings', 'the same as in the last backup']);
    const stale = (isInt(a.passwordChangesSince) && a.passwordChangesSince > 0) || a.sitesChangedSince === true;
    return {
      kind: 'ready',
      headline: n === 0 ? 'A recovery key is set. No backup has been made yet.' : 'A recovery key is set.',
      facts,
      next: n === 0 ? 'Make your first backup: run passkey backup create.' : stale ? 'Make a new backup: run passkey backup create.' : local !== null && local === n ? 'Nothing has changed since the last backup.' : 'Check which file you have in your backup folder.',
    };
  }

  // Demo mode: made up numbers, labelled as such in the page.
  const DEMO_ANSWER = { supported: true, keySet: true, number: 3, lastLocalNumber: 3, lastDate: '2026-11-20', passwordChangesSince: 2, sitesChangedSince: true };

  return { COMMANDS, WHAT_IS_IN, WHAT_IS_NOT_IN, describe, DEMO_ANSWER };
});
