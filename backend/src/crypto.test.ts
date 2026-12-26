import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decryptSecret,
  encryptSecret,
  signOAuthState,
  verifyOAuthState,
} from './crypto';

const TEST_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

test('encryptSecret and decryptSecret round-trip AES-256-GCM', () => {
  const token = '1//0gFakeRefreshTokenForTesting';
  const encrypted = encryptSecret(token, TEST_KEY);
  assert.notEqual(encrypted, token);
  assert.equal(encrypted.split(':').length, 3);
  assert.equal(decryptSecret(encrypted, TEST_KEY), token);
});

test('signOAuthState and verifyOAuthState validate signature and expiry', () => {
  const state = signOAuthState(
    { userId: 'user-123', slotLabel: 'slot2', exp: Date.now() + 60000 },
    TEST_KEY,
  );
  const verified = verifyOAuthState(state, TEST_KEY);
  assert.equal(verified.userId, 'user-123');
  assert.equal(verified.slotLabel, 'slot2');
});
