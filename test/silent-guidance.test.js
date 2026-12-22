import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('guidance, shift start and incoming map suggestions do not use speech synthesis', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /speechSynthesis|SpeechSynthesisUtterance|speakGuidance|autoAlertEnabled/);
  assert.doesNotMatch(html, /id="(?:speak-btn|easy-speak-btn|driver-speak|auto-alert-btn)"/);
  assert.match(html, /id="easy-kicker"/);
  assert.match(html, /id="easy-gmaps"/);
  assert.match(html, /id="iosif-dispatch-banner"/);
});
