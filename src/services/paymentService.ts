import type { CreditInfo, CheckoutSessionRequest, CheckoutSessionResponse } from '../types/payment';
import { request, CreditInfoSchema, CheckoutSessionResponseSchema, ConsumeCreditSchema, CheckoutConfirmationSchema } from './apiClient';

import { calculateAmountAndCredits, IMAGE_CREDIT_COST } from '../../shared/economy';

const API_BASE = '/api';

export async function fetchCredits(anonId: string, email?: string): Promise<CreditInfo> {
  const params = new URLSearchParams();
  if (anonId) params.append('anonId', anonId);
  if (email) params.append('email', email);
  
  const url = `${API_BASE}/credits?${params}`;
  
  return request(url, CreditInfoSchema);
}

export async function createCheckoutSession(req: CheckoutSessionRequest & { embedded?: boolean }): Promise<CheckoutSessionResponse> {
  return request(`${API_BASE}/create-checkout-session`, CheckoutSessionResponseSchema, {
    method: 'POST',
    body: { ...req, requestId: req.requestId || crypto.randomUUID() },
    retryNetwork: true,
  });
}

export async function confirmCheckout(sessionId: string, anonId: string, email?: string, signal?: AbortSignal) {
  return request(`${API_BASE}/checkout-status`, CheckoutConfirmationSchema, {
    method: 'POST', body: { sessionId, anonId, email }, signal, retryNetwork: true,
  });
}

// Consume one credit via backend; returns remaining credits
export async function consumeCreditAPI(anonId: string, email?: string, amount: number = IMAGE_CREDIT_COST): Promise<{ remaining: number }> {
  const resp = await request(`${API_BASE}/consume-credit`, ConsumeCreditSchema, {
    method: 'POST',
    body: { anonId, email, amount, requestId: crypto.randomUUID() },
  });
  if (resp.ok === false || typeof resp.remaining !== 'number') {
    throw new Error(resp.error || 'Failed to consume credit');
  }
  return { remaining: resp.remaining };
}

// Generate or retrieve anonymous ID from localStorage
export function getOrCreateAnonymousId(): string {
  const key = 'baby-simulator-anon-id';
  let anonId = localStorage.getItem(key);
  
  if (!anonId) {
    anonId = `anon_${crypto.randomUUID()}`;
    localStorage.setItem(key, anonId);
  }
  
  return anonId;
}

export { PRICE_CONFIG } from '../../shared/economy';
export function calculatePricing(donatedUnits: number, currency: 'USD' | 'RMB') {
  const { amount, credits } = calculateAmountAndCredits(donatedUnits, currency);
  return { totalAmount: amount / 100, totalCredits: credits, currency };
}
