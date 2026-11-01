import test from 'node:test';
import assert from 'node:assert/strict';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { setVerifiedWallet, verifiedWalletEmail, walletOwner } from '../api/walletAuth';

process.env.WALLET_SIGNING_SECRET = 'a-test-only-signing-key-that-is-never-used-in-production';
const request = (body = {}, cookie = '') => ({ body, query: {}, headers: { cookie } }) as VercelRequest;
const anonId = 'anon_12345678-1234-4234-8234-123456789abc';
test('an arbitrary email cannot grant another wallet', () => {
  assert.deepEqual(walletOwner(request({ anonId, email: 'victim@example.com' })), { type: 'anon_id', value: anonId });
  assert.throws(() => walletOwner(request({ email: 'victim@example.com' })));
});
test('only a signed, unexpired verification cookie grants email recovery', () => {
  let cookie = '';
  const res = { setHeader: (_: string, value: string) => { cookie = value; } } as VercelResponse;
  setVerifiedWallet(request(), res, ' Owner@Example.com ');
  assert.match(cookie, /HttpOnly; SameSite=Lax; Path=\/api/);
  assert.equal(verifiedWalletEmail(request({}, cookie)), 'owner@example.com');
  assert.deepEqual(walletOwner(request({ anonId, email: 'OWNER@example.com' }, cookie)), { type: 'email', value: 'owner@example.com' });
  const forged = cookie.replace(/babysim_wallet=./, 'babysim_wallet=x');
  assert.equal(verifiedWalletEmail(request({}, forged)), undefined);
  assert.deepEqual(walletOwner(request({ anonId, email: 'different@example.com' }, cookie)), { type: 'anon_id', value: anonId });
  const now = Date.now;
  try {
    Date.now = () => now() + 31 * 24 * 60 * 60 * 1000;
    assert.equal(verifiedWalletEmail(request({}, cookie)), undefined);
  } finally { Date.now = now; }
});
