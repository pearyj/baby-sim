import { createHmac, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const COOKIE = 'babysim_wallet';
const MAX_AGE = 30 * 24 * 60 * 60;
const secret = () => {
  const key = process.env.WALLET_SIGNING_SECRET || process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('wallet_auth_not_configured');
  return key;
};
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
const sign = (payload: string) => createHmac('sha256', secret()).update(`babysim-wallet:${payload}`).digest('base64url');

export function setVerifiedWallet(req: VercelRequest, res: VercelResponse, email: string) {
  const payload = Buffer.from(JSON.stringify({ email: normalizeEmail(email), expires: Date.now() + MAX_AGE * 1000 })).toString('base64url');
  const secure = process.env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${payload}.${sign(payload)}; HttpOnly; SameSite=Lax; Path=/api; Max-Age=${MAX_AGE}${secure ? '; Secure' : ''}`);
}

export function verifiedWalletEmail(req: VercelRequest): string | undefined {
  try {
    const cookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(`${COOKIE}=`));
    if (!cookie) return;
    const [payload, signature, extra] = cookie.slice(COOKIE.length + 1).split('.');
    if (!payload || !signature || extra) return;
    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(signature);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof data.email === 'string' && Number.isFinite(data.expires) && data.expires > Date.now()) return data.email;
  } catch { /* An invalid/expired cookie never grants access. */ }
}

export function walletOwner(req: VercelRequest): { type: 'email' | 'anon_id'; value: string } {
  const anonId = req.body?.anonId ?? req.query?.anonId;
  const email = req.body?.email ?? req.query?.email;
  if (typeof email === 'string' && verifiedWalletEmail(req) === normalizeEmail(email)) {
    return { type: 'email', value: normalizeEmail(email) };
  }
  // The existing anonymous ID is a private bearer credential. Never grant an
  // email wallet from a user-supplied email or a global "verified" database flag.
  if (typeof anonId === 'string' && /^anon_[a-zA-Z0-9_-]{12,100}$/.test(anonId)) {
    return { type: 'anon_id', value: anonId };
  }
  throw new Error('wallet_auth_required');
}
