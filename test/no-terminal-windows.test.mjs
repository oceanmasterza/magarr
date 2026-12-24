import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';

// Windows 11 shows a terminal for a moment when a shortcut starts powershell.exe, even hidden.
test('installed shortcuts start the windowless Magarr.exe, never a console program', async () => {
  const lines = (await readFile('distribution/Magarr.iss', 'utf8')).split(/\r?\n/);
  const starts = [];
  let section = '';
  for (const line of lines) {
    if (/^\[\w+\]/.test(line)) section = line.trim();
    if ((section === '[Icons]' || section === '[Run]') && /Filename:/.test(line)) starts.push(line);
  }
  assert.ok(starts.length >= 5);
  for (const line of starts) assert.match(line, /Filename: "(?:\{app\}\\runtime\\launcher\\Magarr\.exe|\{uninstallexe\})"/);
});

test('every program the app starts is hidden', async () => {
  const names = (await readdir('src')).filter(name => name.endsWith('.mjs'));
  for (const file of [...names.map(name => 'src/' + name), 'scripts/start-server.mjs']) {
    const source = await readFile(file, 'utf8');
    if (/from 'node:child_process'/.test(source)) assert.match(source, /windowsHide/, file);
  }
  const launcher = await readFile('distribution/Launcher.cs', 'utf8'), build = await readFile('scripts/Build-MagarrLauncher.ps1', 'utf8');
  assert.match(launcher, /CreateNoWindow = true/);
  assert.match(build, /winexe/);
});

// Start-Process joins an argument list without quoting, so a folder such as C:\\Program Files breaks it.
test('scripts quote the paths they start, so Magarr works from a folder with a space', async () => {
  for (const name of (await readdir('scripts')).filter(name => name.endsWith('.ps1'))) {
    const source = await readFile('scripts/' + name, 'utf8');
    for (const [call] of source.matchAll(/Start-Process[^\n]*-ArgumentList @\([^)]*\)/g)) assert.doesNotMatch(call, /'-File',\s*\$/, name);
  }
});
