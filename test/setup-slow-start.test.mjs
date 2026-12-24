import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// The first start after Setup took over ten seconds on a busy disk. Setup gave up, and undoing the
// install then failed with "Unable to connect to the remote server", which hid the real reason.
test('Setup and the shortcut give a slow PC time to start Magarr', async () => {
  const start = await readFile('scripts/Start-MagarrBackground.ps1', 'utf8'), open = await readFile('scripts/Open-Magarr.ps1', 'utf8');
  const wait = Number(start.match(/\$readyDeadline=\[DateTime\]::UtcNow\.AddSeconds\((\d+)\)/)?.[1]);
  assert.ok(wait >= 60);
  assert.ok(Number(open.match(/\$ReadyTimeoutSeconds = (\d+)/)?.[1]) > wait);
});

test('undoing a failed install stops a copy that does not answer yet', async () => {
  const setup = await readFile('scripts/Setup-Package.ps1', 'utf8'), undo = setup.slice(setup.indexOf('if($installed){'));
  assert.match(undo, /Stop-MagarrFolderServers \$ApplicationRoot/);
  assert.doesNotMatch(undo, /Stop-MagarrBackground\.ps1/);
});
