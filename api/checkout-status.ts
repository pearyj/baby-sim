import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors, handlePreflight, rateLimit } from './_utils';
import { stripe } from './paymentShared';
import { CheckoutError, checkoutPurchase, fulfillCheckout } from './checkoutFulfillment';
import { walletOwner } from './walletAuth';
import { walletBalance } from './generationBilling';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handlePreflight(req, res)) return;
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!rateLimit(req, res, 'checkout-status', 30)) return;
  const sessionId = req.body?.sessionId;
  if (typeof sessionId !== 'string' || !/^cs_(test|live)_[a-zA-Z0-9_-]{8,200}$/.test(sessionId)) {
    return res.status(400).json({ error: 'invalid_checkout' });
  }
  if (!stripe) return res.status(503).json({ error: 'checkout_unavailable' });
  try {
    let owner;
    try { owner = walletOwner(req); } catch { throw new CheckoutError(401, 'wallet_auth_required'); }
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const purchase = checkoutPurchase(session);
    // The buyer may verify a different email between paying and confirming, so the
    // private anonymous ID that started the checkout always proves ownership.
    const ownsCheckout = purchase && (req.body?.anonId === purchase.anonId || (owner.type === 'email' && owner.value === purchase.email));
    if (!ownsCheckout) throw new CheckoutError(404, 'checkout_not_found');
    if (session.payment_status === 'paid') {
      const result = await fulfillCheckout(session);
      return res.status(200).json({ status: 'paid', creditsAdded: result.credits, remainingCredits: await walletBalance(req) });
    }
    const status = session.status === 'expired' ? 'expired' : session.status === 'complete' ? 'processing' : 'open';
    return res.status(200).json({ status });
  } catch (error) {
    if (error instanceof CheckoutError) return res.status(error.status).json({ error: error.message });
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    return res.status(code === 'resource_missing' ? 404 : 503).json({ error: code === 'resource_missing' ? 'checkout_not_found' : 'checkout_unavailable' });
  }
}
