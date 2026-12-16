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
  assert.match(source, /\$script:trayOnIconMouseUp=\{\s*param\(\$sender,\$e\)/);
  assert.match(source, /\$e\.Clicks -ge 2/);
  assert.match(source, /\$icon\.add_MouseUp\(\$script:trayOnIconMouseUp\)/);
  assert.match(source, /\$form\.add_FormClosing\(\$script:trayOnFormClosing\)/);
  assert.match(source, /param\(\$sender,\$e\)/);
});

test('tray opens the local UI immediately and collapses a double-click', () => {
  const open = source.slice(source.indexOf('function Open-MagarrFromTray'), source.indexOf('function Test-MagarrTrayUp'));
  assert.match(open, /TotalMilliseconds -lt 800/);
  assert.match(open, /Start-Process \(Get-TrayUiUrl\)/);
  assert.doesNotMatch(open, /Open-Magarr\.ps1/);
  assert.doesNotMatch(open, /Wait-MagarrReady|Start-Sleep|Start-Service|Stop-Service/);
  const url = source.slice(source.indexOf('function Get-TrayUiUrl'), source.indexOf('function Open-MagarrFromTray'));
  assert.match(url, /http:\/\/localhost:/);
});

test('tray menu is Launch Browser, Restart Magarr, and Stop Magarr', () => {
  assert.match(source, /\$menu\.Items\.Add\('Launch Browser'\)/);
  assert.match(source, /\$menu\.Items\.Add\('Restart Magarr'\)/);
  assert.match(source, /\$menu\.Items\.Add\('Stop Magarr'\)/);
  assert.match(source, /\$restart\.Enabled=\$true/);
  assert.match(source, /\$stop\.Enabled=\$true/);
  assert.doesNotMatch(source, /\.Enabled=\$false/);
  assert.doesNotMatch(source, /Start Magarr/);
  assert.doesNotMatch(source, /Exit tray/);
  assert.doesNotMatch(source, /Manage Windows service/);
  assert.doesNotMatch(source, /qBittorrent|torrent|seeding/i);
  assert.doesNotMatch(source, /taskkill|Stop-Process/);
  assert.doesNotMatch(source, /Install-MagarrService|New-Service|sc\.exe/);
  assert.doesNotMatch(source, /Restart-MagarrService/);
});

test('stop removes the icon and restart hides it until Magarr is up', () => {
  const restart = source.slice(source.indexOf('$script:trayOnRestart'), source.indexOf('$script:trayOnStop'));
  const hide = restart.indexOf('$script:trayIcon.Visible=$false');
  const stopAt = restart.indexOf('Stop-MagarrForTray');
  const startAt = restart.indexOf('Start-MagarrForTray');
  const show = restart.indexOf('$script:trayIcon.Visible=$true');
  assert.ok(hide >= 0 && hide < stopAt && stopAt < startAt && startAt < show);
  assert.match(restart, /\$script:trayRestarting=\$true/);

  const stop = source.slice(source.indexOf('$script:trayOnStop'), source.indexOf('$script:trayOnOpen'));
  const stopHide = stop.indexOf('$script:trayIcon.Visible=$false');
  const stopCall = stop.indexOf('Stop-MagarrForTray');
  const stopClose = stop.indexOf('$script:trayForm.Close()');
  assert.ok(stopHide >= 0 && stopHide < stopCall && stopCall < stopClose);
  assert.match(stop, /\$script:trayExiting=\$true/);

  const stopFn = source.slice(source.indexOf('function Stop-MagarrForTray'), source.indexOf('function Start-MagarrForTray'));
  assert.match(stopFn, /Stop-Service -Name \$service\.Name/);
  assert.match(stopFn, /Stop-MagarrBackground\.ps1/);
  assert.doesNotMatch(stopFn, /taskkill|Stop-Process|qBittorrent|torrent|seeding/i);

  const startFn = source.slice(source.indexOf('function Start-MagarrForTray'), source.indexOf('$script:trayOnRestart'));
  assert.match(startFn, /Start-MagarrBackground\.ps1/);
  assert.match(startFn, /Wait-MagarrTrayUp/);
  assert.match(startFn, /Never register a new Windows service/);

  const launch = source.slice(source.indexOf('Never register or start a Windows service from tray launch'), source.indexOf('[System.Windows.Forms.Application]::Run'));
  assert.doesNotMatch(launch, /Start-Service/);
  assert.match(launch, /\$script:trayIcon\.Visible=\$false/);
  assert.match(launch, /\$script:trayIcon\.Visible=\$true/);
  const hidden = launch.indexOf('$script:trayIcon.Visible=$false');
  const shown = launch.indexOf('$script:trayIcon.Visible=$true');
  assert.ok(hidden >= 0 && hidden < shown);
});
