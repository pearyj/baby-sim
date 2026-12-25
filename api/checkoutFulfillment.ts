import type Stripe from 'stripe';
import { supabaseAdmin } from './supabaseAdmin';
import { calculateAmountAndCredits, PRICE_CONFIG } from '../shared/economy';
import { normalizeEmail } from './walletAuth';

export class CheckoutError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function checkoutPurchase(session: Stripe.Checkout.Session) {
  const metadata = session.metadata || {};
  if (metadata.app !== 'babysim' && !(metadata.anonId && metadata.totalCredits && metadata.currency)) return null;
  const { anonId, currency } = metadata;
  if (session.mode !== 'payment' || !/^anon_[a-zA-Z0-9_-]{12,100}$/.test(anonId || '') || !['USD', 'RMB'].includes(currency || '')) {
    throw new CheckoutError(400, 'invalid_checkout');
  }
  const creditCount = Number(metadata.totalCredits);
  const priceCurrency = currency as keyof typeof PRICE_CONFIG;
  // Legacy sessions predate donatedUnits. Derive their pack size from the
  // server-owned credit schedule instead of accepting arbitrary metadata.
  const units = metadata.donatedUnits ? Number(metadata.donatedUnits) : creditCount - PRICE_CONFIG[priceCurrency].baseCredits + 1;
  let expected;
  try { expected = calculateAmountAndCredits(units, priceCurrency); }
  catch { throw new CheckoutError(400, 'invalid_checkout'); }
  if (creditCount !== expected.credits || session.amount_total !== expected.amount || session.currency !== (currency === 'USD' ? 'usd' : 'cny')) {
    throw new CheckoutError(400, 'checkout_amount_mismatch');
  }
  // The payment email lets a buyer restore credits on another device after verifying it.
  const email = metadata.email || session.customer_details?.email;
  return { anonId, currency: priceCurrency, credits: expected.credits, amount: expected.amount,
    email: email ? normalizeEmail(email) : null, kidId: metadata.kidId || null };
}

export async function fulfillCheckout(session: Stripe.Checkout.Session) {
  const purchase = checkoutPurchase(session);
  if (!purchase || session.payment_status !== 'paid') return { applied: false, credits: 0 };
  const production = process.env.VERCEL_ENV === 'production';
  const creditsTable = process.env.CREDITS_TABLE || (production ? 'credits' : 'credits_shadow');
  const purchasesTable = process.env.PURCHASES_TABLE || (production ? 'purchases' : 'purchases_shadow');
  const { data: applied, error } = await supabaseAdmin.rpc('babysim_apply_purchase', {
    p_credits_table: creditsTable, p_purchases_table: purchasesTable,
    p_session: session.id, p_anon: purchase.anonId, p_email: purchase.email,
    p_credits: purchase.credits, p_currency: purchase.currency, p_amount: purchase.amount,
  });
  if (error) {
    console.error('Checkout fulfillment failed:', error.code);
    throw new CheckoutError(503, 'purchase_fulfillment_pending');
  }
  if (applied) {
    // Purchases are the authoritative record. Analytics must never make a paid
    // purchase fail, and a browser cannot manufacture this trusted event.
    const eventsTable = process.env.EVENTS_TABLE || (production ? 'game_events' : 'game_events_shadow');
    const sessionsTable = process.env.SESSIONS_TABLE || (eventsTable.endsWith('_shadow') ? 'game_sessions_shadow' : 'game_sessions');
    try {
      let query = supabaseAdmin.from(sessionsTable).select('id').eq('anon_id', purchase.anonId);
      if (purchase.kidId) query = query.eq('kid_id', purchase.kidId);
      const { data: sessions } = await query.order('started_at', { ascending: false }).limit(1);
      const sessionId = sessions?.[0]?.id;
      await supabaseAdmin.from(eventsTable).insert({ session_id: sessionId || null,
        anon_id: purchase.anonId, kid_id: purchase.kidId, type: 'checkout_completed',
        payload: { trusted: true, credits: purchase.credits, currency: purchase.currency,
          amount: purchase.amount, stripe_session: session.id }, occurred_at: new Date().toISOString() });
      if (sessionId) await supabaseAdmin.from(sessionsTable).update({ checkout_completed: true }).eq('id', sessionId);
    } catch { console.warn('Checkout analytics unavailable'); }
  }
  return { applied: applied === true, credits: purchase.credits };
}
