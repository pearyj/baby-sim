import React, { useEffect, useState, useRef, useCallback } from 'react';
import { loadStripe } from '@stripe/stripe-js';
import { Box, Typography, CircularProgress, Alert, Button } from '@mui/material';
import { ArrowBack } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { usePaymentStore } from '../../stores/usePaymentStore';
import type { CheckoutConfirmation } from '../../services/apiClient';
import { waitForCheckout } from '../../services/checkoutConfirmation';
import { acquireEmbeddedCheckout } from '../../services/embeddedCheckoutManager';

type PaidCheckout = Extract<CheckoutConfirmation, { status: 'paid' }>;
interface EmbeddedCheckoutProps {
  clientSecret: string;
  sessionId: string;
  onSuccess: (confirmation: PaidCheckout) => void;
  onCancel: () => void;
  childName: string;
}
const stripePromise = loadStripe(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY || '');

export const EmbeddedCheckout: React.FC<EmbeddedCheckoutProps> = ({ clientSecret, sessionId, onSuccess, onCancel, childName }) => {
  const { t } = useTranslation();
  const [isLoading, setIsLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const callback = useRef(onSuccess);
  callback.current = onSuccess;
  const confirmation = useRef<AbortController | null>(null);
  const completed = useRef(false);

  const confirm = useCallback(async () => {
    if (confirmation.current || completed.current) return;
    const controller = new AbortController();
    confirmation.current = controller;
    setConfirming(true);
    setError(null);
    try {
      const result = await waitForCheckout(signal => usePaymentStore.getState().confirmCheckout(sessionId, signal), controller.signal);
      if (result.status === 'paid') {
        completed.current = true;
        callback.current(result);
      } else setError(t(result.status === 'expired' ? 'payment.expired' : result.status === 'open' ? 'payment.notCompleted' : 'payment.processing'));
    } catch {
      if (!controller.signal.aborted) setError(t('payment.confirmationFailed'));
    } finally {
      if (!controller.signal.aborted) setConfirming(false);
      if (confirmation.current === controller) confirmation.current = null;
    }
  }, [sessionId, t]);
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;

  useEffect(() => {
    let active = true;
    completed.current = false;
    setIsLoading(true);
    setError(null);
    const lease = acquireEmbeddedCheckout(clientSecret, async onComplete => {
      const stripe = await stripePromise;
      if (!stripe) throw new Error('stripe_unavailable');
      return stripe.initEmbeddedCheckout({ clientSecret, onComplete });
    }, () => { void confirmRef.current(); });
    if (containerRef.current) void lease.mount(containerRef.current).then(() => {
      if (active) setIsLoading(false);
    }, () => {
      if (active) { setError(t('payment.formFailed')); setIsLoading(false); }
    });
    return () => {
      active = false;
      confirmation.current?.abort();
      confirmation.current = null;
      lease.release();
    };
  }, [clientSecret, attempt, t]);

  return (
    <Box sx={{ width: '100%', maxWidth: 500, mx: 'auto', p: 2 }}>
      <Button onClick={onCancel} startIcon={<ArrowBack />} sx={{ mb: 2 }}>{t('payment.back')}</Button>
      <Typography variant="h6" sx={{ mb: 2, textAlign: 'center' }}>{t('payment.checkoutTitle', { childName })}</Typography>
      {(isLoading || confirming) && <Box role="status" aria-live="polite" sx={{ textAlign: 'center', py: 3 }}>
        <CircularProgress size={36} sx={{ mb: 2 }} />
        <Typography>{t(confirming ? 'payment.confirming' : 'payment.loadingForm')}</Typography>
      </Box>}
      {error && <Alert severity="warning" action={<Button disabled={confirming} onClick={() => {
        if (error === t('payment.formFailed')) setAttempt(value => value + 1);
        else void confirm();
      }}>{t('payment.checkAgain')}</Button>} sx={{ mb: 2 }}>{error}</Alert>}
      <div ref={containerRef} style={{ width: '100%', display: confirming ? 'none' : 'block' }} />
    </Box>
  );
};
