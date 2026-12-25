import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import * as paymentService from '../services/paymentService';
import type { CheckoutSessionRequest, CheckoutSessionResponse } from '../types/payment';
import type { CheckoutConfirmation } from '../services/apiClient';
import { updateSessionFlags, logEvent } from '../services/eventLogger';

let creditFetchSequence = 0;
interface PaymentState {
  anonId: string;
  kidId: string;
  email: string;
  credits: number;
  creditsRevision: number;
  setCreditsFromServer: (credits: number, owner?: { anonId: string; email?: string }) => boolean;
  creditsLastFetched: number; // 积分最后获取时间戳
  creditsWalletKey: string;
  pendingCheckout: { sessionId: string; email: string; createdAt: number } | null;
  confirmCheckout: (sessionId: string, signal?: AbortSignal) => Promise<CheckoutConfirmation>;
  isLoading: boolean;
  error: string | null;

  // Actions
  initializeAnonymousId: () => void;
  setEmail: (email: string) => void;
  fetchCredits: (email?: string, forceRefresh?: boolean) => Promise<boolean>;
  createCheckoutSession: (request: Omit<CheckoutSessionRequest, 'anonId'> & { embedded?: boolean }) => Promise<CheckoutSessionResponse>;
  consumeCredit: (email?: string, amount?: number) => Promise<boolean>;
  resetError: () => void;
  setKidId: (kidId: string) => void;
  isCreditsCacheValid: () => boolean;

}

export const usePaymentStore = create<PaymentState>()(
  persist(
    (set, get) => ({
      anonId: '',
      kidId: '',
      email: '',
      credits: 0,
      creditsRevision: 0,
      creditsLastFetched: 0,
      creditsWalletKey: '',
      pendingCheckout: null,
      isLoading: false,
      error: null,

      initializeAnonymousId: () => {
        const anonId = paymentService.getOrCreateAnonymousId();
        if (anonId !== get().anonId) {
          creditFetchSequence++;
          set({ anonId, credits: 0, creditsRevision: get().creditsRevision + 1, isLoading: false, creditsLastFetched: 0, creditsWalletKey: '' });
        }
      },

      setEmail: (email: string) => {
        const normalized = email.trim().toLowerCase();
        if (normalized !== get().email) {
          creditFetchSequence++;
          set({ email: normalized, credits: 0, creditsRevision: get().creditsRevision + 1, isLoading: false, creditsLastFetched: 0, creditsWalletKey: '' });
        }
      },

      setCreditsFromServer: (credits, owner) => {
        const state = get();
        if (!Number.isFinite(credits) || credits < 0 || (owner && (owner.anonId !== state.anonId || (owner.email || '') !== state.email))) return false;
        set({ credits, creditsRevision: state.creditsRevision + 1, creditsLastFetched: Date.now(), creditsWalletKey: `${state.anonId}:${state.email}` });
        return true;
      },

      isCreditsCacheValid: () => {
        const { creditsLastFetched } = get();
        const now = Date.now();
        const CACHE_DURATION = 5 * 60 * 1000; // 5分钟缓存
        return now - creditsLastFetched < CACHE_DURATION;
      },

      fetchCredits: async (emailParam?: string, forceRefresh?: boolean) => {
        if (emailParam !== undefined) get().setEmail(emailParam);
        const { anonId, email, creditsRevision, isCreditsCacheValid } = get();
        if (!anonId) { set({ error: 'Anonymous ID not initialized' }); return false; }
        const emailToUse = (emailParam || email || '').trim().toLowerCase();
        const walletKey = `${anonId}:${emailToUse}`;
        if (!forceRefresh && get().creditsWalletKey === walletKey && isCreditsCacheValid()) return true;
        const sequence = ++creditFetchSequence;
        set({ isLoading: true, error: null });
        try {
          const result = await paymentService.fetchCredits(anonId, emailToUse || undefined);
          if (sequence !== creditFetchSequence || get().anonId !== anonId || get().email !== email) return false;
          if (get().creditsRevision === creditsRevision) {
            get().setCreditsFromServer(result.credits);
            set({ creditsWalletKey: walletKey });
          }
          set({ isLoading: false });
          return true;
        } catch (error) {
          if (sequence === creditFetchSequence) set({ error: error instanceof Error ? error.message : 'Failed to fetch credits', isLoading: false });
          return false;
        }
      },

      createCheckoutSession: async (request) => {
        const { anonId } = get();
        if (!anonId) {
          throw new Error('Anonymous ID not initialized');
        }

        creditFetchSequence++;
        set({ isLoading: true, error: null });
        try {
          const result = await paymentService.createCheckoutSession({
            ...request, anonId, kidId: get().kidId,
          });
          if (result.success && result.sessionId) set({ pendingCheckout: { sessionId: result.sessionId, email: (request.email || '').trim().toLowerCase(), createdAt: Date.now() } });
          const { kidId } = get();
          if (kidId) {
            updateSessionFlags(anonId, kidId, { checkoutInitiated: true });
            logEvent(anonId, kidId, 'checkout_initiated', {
              donatedUnits: request.donatedUnits,
              embedded: request.embedded,
            });
          }
          set({ isLoading: false });
          return result;
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : 'Failed to create checkout session';
          set({ error: errorMessage, isLoading: false });
          throw new Error(errorMessage);
        }
      },

      confirmCheckout: async (sessionId, signal) => {
        const { anonId, email } = get();
        const result = await paymentService.confirmCheckout(sessionId, anonId, email || undefined, signal);
        if (get().anonId === anonId && get().email === email && !signal?.aborted) {
          if (result.status === 'paid') {
            get().setCreditsFromServer(result.remainingCredits);
            set({ error: null });
          }
          if ((result.status === 'paid' || result.status === 'expired') && get().pendingCheckout?.sessionId === sessionId) set({ pendingCheckout: null });
        }
        return result;
      },

      consumeCredit: async (emailParam?: string, amount?: number) => {
        const { anonId, email, credits } = get();

        if (credits <= 0) {
          return false;
        }

        const emailToUse = emailParam || email || undefined;

        try {
          const result = await paymentService.consumeCreditAPI(anonId, emailToUse, amount);
          get().setCreditsFromServer(result.remaining, { anonId, email: emailToUse });
          return true;
        } catch {
          return false;
        }
      },

      resetError: () => {
        set({ error: null });
      },

      setKidId: (kidId: string) => set({ kidId }),
    }),
    {
      name: 'payment-store',
      partialize: (state) => ({
        anonId: state.anonId,
        kidId: state.kidId,
        email: state.email,
        credits: state.credits,
        creditsLastFetched: state.creditsLastFetched,
        pendingCheckout: state.pendingCheckout,
      }),
    }
  )
);
