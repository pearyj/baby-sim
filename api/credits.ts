import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors, handlePreflight, rateLimit } from './_utils';
import { BillingError, walletBalance } from './generationBilling';
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handlePreflight(req, res)) return;
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!rateLimit(req, res, 'credits', 120)) return;
  try { return res.status(200).json({ credits: await walletBalance(req) }); }
  catch (error) { return res.status(error instanceof BillingError ? error.status : 401).json({ error: error instanceof BillingError ? error.message : 'wallet_auth_required' }); }
}
