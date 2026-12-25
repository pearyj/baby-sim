import { VercelRequest, VercelResponse } from '@vercel/node';
import { stripe, calculateAmountAndCredits } from './paymentShared';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { applyCors, handlePreflight, rateLimit } from './_utils';
import { currencyForLanguage } from '../shared/economy';
import { siteOrigin } from './siteOrigin';

const checkoutRequest = z.object({
  anonId: z.string().regex(/^anon_[a-zA-Z0-9_-]{12,100}$/),
  // Stripe collects the email itself; one is only sent when the player already gave it.
  email: z.union([z.literal(''), z.string().trim().max(254).regex(/^\S+@\S+\.\S+$/).transform(email => email.toLowerCase())]).optional(),
  lang: z.string().max(20).default('en'), donatedUnits: z.number().int().min(1).max(20),
  embedded: z.boolean().default(false), isMobile: z.boolean().default(false),
  isAppleDevice: z.boolean().default(false), kidId: z.string().max(100).optional(),
  requestId: z.string().uuid().optional(),
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handlePreflight(req, res)) return;
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (!rateLimit(req, res, 'checkout-create', 15)) return;
  if (!stripe) return res.status(503).json({ error: 'checkout_unavailable' });
  const parsed = checkoutRequest.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_checkout_request' });
  const { anonId, email, lang, donatedUnits, embedded, isMobile, isAppleDevice, kidId, requestId = randomUUID() } = parsed.data;

  // Internal currency tag for pricing logic
  const currency = currencyForLanguage(lang);
  const { amount, credits } = calculateAmountAndCredits(donatedUnits, currency);

  const MAX_AMOUNT_USD_CENTS = 500 * 100;
  const MAX_AMOUNT_RMB_FEN = 3000 * 100;

  if (currency === 'USD' && amount > MAX_AMOUNT_USD_CENTS) {
    return res.status(400).json({ error: 'Amount exceeds the limit of $500.' });
  }
  if (currency === 'RMB' && amount > MAX_AMOUNT_RMB_FEN) {
    return res.status(400).json({ error: 'Amount exceeds the limit of 3000 RMB.' });
  }

  // Stripe requires ISO currency codes (cny/usd)
  const stripeCurrency = currency === 'RMB' ? 'cny' : 'usd';

  try {
    // Determine payment method types based on currency and device
    let paymentMethodTypes: Stripe.Checkout.SessionCreateParams.PaymentMethodType[];
    let paymentMethodOptions: Stripe.Checkout.SessionCreateParams.PaymentMethodOptions | undefined;

    if (currency === 'USD') {
      // For USD (English users) – Stripe Checkout automatically supports Apple Pay when using the "card" type, so just specify "card".
      paymentMethodTypes = ['card'];
    } else {
      // For RMB (Chinese users) — support Apple Pay (via card), WeChat Pay, and Alipay

      if (isAppleDevice) {
        // Apple device: Apple Pay (card) default, then WeChat Pay, then Alipay
        paymentMethodTypes = ['card', 'wechat_pay', 'alipay'];
      } else {
        // Non-Apple device: WeChat Pay default, then Apple Pay (card), then Alipay
        paymentMethodTypes = ['wechat_pay', 'card', 'alipay'];
      }

      // Configure payment method options – Stripe requires client to be 'web', 'ios', or 'android'
      // Stripe Checkout currently supports only 'web' for wechat_pay client.
      paymentMethodOptions = {
        wechat_pay: {
          client: 'web',
        },
        alipay: {},
      };
    }

    const sessionConfig: Stripe.Checkout.SessionCreateParams = {
      payment_method_types: paymentMethodTypes,
      line_items: [
        {
          price_data: {
            currency: stripeCurrency,
            product_data: { name: 'Baby Simulator Credits' },
            unit_amount: amount,
          },
          quantity: 1,
        },
      ],
      metadata: {
        app: 'babysim',
        pricingVersion: '1',
        kidId: kidId || '',
        anonId,
        email: email || '',
        lang,
        donatedUnits: String(donatedUnits),
        totalCredits: String(credits),
        currency,
        isMobile: String(isMobile),
      },
      mode: 'payment',
      customer_email: email || undefined,
      payment_method_options: paymentMethodOptions,
    };

    if (embedded && currency === 'USD') {
      // Embedded checkout configuration
      sessionConfig.ui_mode = 'embedded';
      sessionConfig.redirect_on_completion = 'never';

    } else {
      // Redirect checkout configuration
      sessionConfig.success_url = `${siteOrigin(req)}/payment/success?session_id={CHECKOUT_SESSION_ID}`;
      sessionConfig.cancel_url = `${siteOrigin(req)}/`;

    }

    const session = await stripe.checkout.sessions.create(sessionConfig, { idempotencyKey: `babysim:${anonId}:${requestId}` });

    return res.status(200).json({
      success: true,
      sessionId: session.id,
      url: session.url,
      clientSecret: embedded ? session.client_secret : undefined
    });
  } catch {
    return res.status(503).json({ error: 'checkout_unavailable' });
  }
}
