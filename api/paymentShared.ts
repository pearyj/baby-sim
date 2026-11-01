import Stripe from 'stripe';

// Feature flag
export const PAYWALL_VERSION = process.env.PAYWALL_VERSION || 'test';

// Stripe setup (test mode only in slice 1)
export const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || process.env.STRIPE_TEST_SECRET_KEY;
export const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;

export const stripe = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY, {
  apiVersion: '2023-10-16',
}) : null;

export { PRICE_CONFIG, calculateAmountAndCredits } from '../shared/economy';

// Display text explaining premium story usage for embedding in the paywall where needed
export const PREMIUM_NOTICE_EN =
  'Premium stories use Doubao Seed 2.1 Pro and cost 0.05 credits per AI response. Photos cost 0.15 credits each.';
export const PREMIUM_NOTICE_ZH =
  '高级故事使用 Doubao Seed 2.1 Pro，每次 AI 回复消耗 0.05 积分。每张照片消耗 0.15 积分。';
