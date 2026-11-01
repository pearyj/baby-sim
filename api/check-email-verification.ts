import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors, handlePreflight, rateLimit } from './_utils';
import { isEmailVerificationWhitelisted } from './emailVerificationWhitelist';
import { normalizeEmail, verifiedWalletEmail } from './walletAuth';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handlePreflight(req, res)) return;
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!rateLimit(req, res, 'check-email-verification', 60)) return;
  const email = req.query.email;
  if (typeof email !== 'string' || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email.trim())) {
    return res.status(400).json({ error: 'email_required' });
  }
  const normalized = normalizeEmail(email);
  const developmentBypass = isEmailVerificationWhitelisted(normalized);
  return res.status(200).json({ verified: verifiedWalletEmail(req) === normalized || developmentBypass,
    verificationBypassed: developmentBypass });
}
