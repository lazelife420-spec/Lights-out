'use strict';
// Buyer review 2026-12-17 (Windows Sandbox, 11.6.0 -> 11.9.0 upgrade, then uninstall):
// three Electron runtime DLLs from 11.6.0 survived the upgrade and the uninstall, and the
// uninstaller never said the buyer's schedules and receipts stay in %APPDATA%.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const nsi = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'windows-installer.nsi'), 'utf8');
const section = (name) => {
  const start = nsi.indexOf(`Section "${name}"`);
  assert.notEqual(start, -1);
  return nsi.slice(start, nsi.indexOf('SectionEnd', start));
};

test('upgrade and uninstall remove the runtime DLLs earlier builds left in the install folder', () => {
  const macro = nsi.slice(nsi.indexOf('!macro REMOVE_LEGACY_RUNTIME_FILES'), nsi.indexOf('!macroend', nsi.indexOf('!macro REMOVE_LEGACY_RUNTIME_FILES')));
  for (const dll of ['dxil.dll', 'libEGL.dll', 'libGLESv2.dll']) assert.match(macro, new RegExp(`Delete "\\$INSTDIR\\\\${dll.replace('.', '\\.')}"`));
  assert.doesNotMatch(macro, /RMDir|\*/, 'exact file names only');
  const install = section('Lights Out (required)');
  const upgrade = install.indexOf('Call RemoveAppOwnedSubtree');
  assert.ok(upgrade > 0 && install.indexOf('!insertmacro REMOVE_LEGACY_RUNTIME_FILES') > upgrade, 'inside the verified-upgrade block');
  assert.ok(install.indexOf('!insertmacro REMOVE_LEGACY_RUNTIME_FILES') < install.indexOf('File /r'));
  const uninstall = section('Uninstall');
  assert.ok(uninstall.indexOf('!insertmacro REMOVE_LEGACY_RUNTIME_FILES') < uninstall.indexOf('RMDir "$INSTDIR"'));
});

test('the uninstall confirm page says where the buyer data stays', () => {
  const top = nsi.indexOf('!define MUI_UNCONFIRMPAGE_TEXT_TOP');
  assert.ok(top > 0 && top < nsi.indexOf('!insertmacro MUI_UNPAGE_CONFIRM'));
  assert.match(nsi, /MUI_UNCONFIRMPAGE_TEXT_TOP "[^"]*stay in \$APPDATA\\lights-out-electron/);
});
