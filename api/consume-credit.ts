import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors, handlePreflight, rateLimit } from './_utils';
import { BillingError, reserveGeneration, finishGeneration, walletBalance } from './generationBilling';
import { IMAGE_CREDIT_COST } from '../shared/economy';
// Compatibility for existing preview unlocks. Generation itself is billed only
// by /image or /chat, never by a separate browser request.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handlePreflight(req, res)) return;
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!rateLimit(req, res, 'consume-credit', 30)) return;
  if (req.body?.amount !== IMAGE_CREDIT_COST) return res.status(400).json({ error: 'invalid_credit_amount' });
  try {
    const job = await reserveGeneration(req, IMAGE_CREDIT_COST, { kind: 'preview_unlock' });
    if (!job.replay) await finishGeneration(job, true, { ok: true });
    return res.status(200).json({ ok: true, remaining: await walletBalance(req) });
  } catch (error) {
    return res.status(error instanceof BillingError ? error.status : 503).json({ ok: false, error: error instanceof BillingError ? error.message : 'credits_unavailable' });
  }
}
