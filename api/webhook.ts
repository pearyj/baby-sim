import type { VercelRequest, VercelResponse } from '@vercel/node';
import { stripe, STRIPE_WEBHOOK_SECRET } from './paymentShared';
import { CheckoutError, fulfillCheckout } from './checkoutFulfillment';

export const config = { api: { bodyParser: false } };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!stripe || !STRIPE_WEBHOOK_SECRET) return res.status(503).json({ error: 'checkout_unavailable' });
  const signature = req.headers['stripe-signature'];
  if (typeof signature !== 'string') return res.status(400).json({ error: 'invalid_signature' });
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > 256 * 1024) return res.status(413).json({ error: 'payload_too_large' });
      chunks.push(buffer);
    }
    let event;
    try { event = stripe.webhooks.constructEvent(Buffer.concat(chunks), signature, STRIPE_WEBHOOK_SECRET); }
    catch { return res.status(400).json({ error: 'invalid_signature' }); }
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      await fulfillCheckout(event.data.object);
    }
    return res.status(200).json({ received: true });
  } catch (error) {
    return res.status(error instanceof CheckoutError ? error.status : 503).json({ error: error instanceof CheckoutError ? error.message : 'purchase_fulfillment_pending' });
  }
}
