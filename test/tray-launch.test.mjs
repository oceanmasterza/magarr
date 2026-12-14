import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source = readFileSync(new URL('../scripts/Start-MagarrTray.ps1', import.meta.url), 'utf8');

test('tray click handlers use event arguments and a pinned script path', () => {
  assert.doesNotMatch(source, /\$_\.Button/);
  assert.doesNotMatch(source, /\$_\.CloseReason/);
  assert.doesNotMatch(source, /\$_\.Cancel/);
  assert.match(source, /\$script:trayScriptRoot=\$PSScriptRoot/);
  assert.match(source, /\$script:trayApplicationRoot=\$applicationRoot/);
  assert.match(source, /\$script:trayOnIconMouseClick=\{\s*param\(\$sender,\$e\)/);
  assert.match(source, /\$e\.Button -eq \[System\.Windows\.Forms\.MouseButtons\]::Left/);
  assert.match(source, /\$icon\.add_MouseClick\(\$script:trayOnIconMouseClick\)/);
  assert.match(source, /\$icon\.add_DoubleClick\(\$script:trayOnIconDoubleClick\)/);
  assert.match(source, /\$icon\.add_MouseDoubleClick\(\$script:trayOnIconDoubleClick\)/);
  assert.match(source, /\$form\.add_FormClosing\(\$script:trayOnFormClosing\)/);
});

test('tray opens the local UI immediately and collapses a double-click', () => {
  const open = source.slice(source.indexOf('function Open-MagarrFromTray'), source.indexOf('$script:trayOnStart'));
  assert.match(open, /TotalMilliseconds -lt 800/);
  assert.match(open, /Start-Process \(Get-TrayUiUrl\)/);
  assert.doesNotMatch(open, /Open-Magarr\.ps1/);
  assert.doesNotMatch(open, /Wait-MagarrReady|Start-Sleep|Start-Service|Stop-Service/);
  const url = source.slice(source.indexOf('function Get-TrayUiUrl'), source.indexOf('function Test-TrayUiReachable'));
  assert.match(url, /http:\/\/localhost:/);
});

test('exit tray leaves the service running', () => {
  const exit = source.slice(source.indexOf('$script:trayOnExit'), source.indexOf('$script:trayOnIconMouseClick'));
  assert.match(exit, /\$script:trayExiting=\$true/);
  assert.match(exit, /\$script:trayForm\.Close\(\)/);
  assert.doesNotMatch(exit, /Stop-Service|Restart-Service|Stop-Magarr|Start-MagarrBackground|taskkill|Stop-Process/);
  assert.doesNotMatch(source, /Restart-MagarrService/);
});
