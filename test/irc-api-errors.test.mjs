import test from 'node:test';
import assert from 'node:assert/strict';
import {errorCodeMessage} from '../web/api-errors.js';

test('IRC API errors explain common queue failures', () => {
  assert.match(errorCodeMessage('irc_downloads_disabled'), /Enable IRC downloads/i);
  assert.match(errorCodeMessage('irc_confirmation_required'), /verified/i);
  assert.match(errorCodeMessage('irc_request_filename_mismatch'), /match/i);
  assert.doesNotMatch(errorCodeMessage('irc_downloads_disabled'), /irc_downloads_disabled/);
});