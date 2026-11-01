import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Box, Card, CardContent, Typography, Button, CircularProgress, Alert, Stack } from '@mui/material';
import { CheckCircle, Home } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { usePaymentStore } from '../stores/usePaymentStore';
import type { CheckoutConfirmation } from '../services/apiClient';
import { waitForCheckout } from '../services/checkoutConfirmation';

export const PaymentSuccessPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get('session_id');
  const [checking, setChecking] = useState(true);
  const [result, setResult] = useState<CheckoutConfirmation | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setChecking(true);
    setError(false);
    setResult(null);
    if (!sessionId) { setError(true); setChecking(false); return () => controller.abort(); }
    usePaymentStore.getState().initializeAnonymousId();
    void waitForCheckout(signal => usePaymentStore.getState().confirmCheckout(sessionId, signal), controller.signal)
      .then(confirmation => { if (!controller.signal.aborted) setResult(confirmation); })
      .catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [sessionId, attempt]);

  useEffect(() => {
    if (result?.status !== 'paid' || !window.opener) return;
    window.opener.postMessage({ type: 'babysim-checkout-complete', sessionId }, window.location.origin);
    const timer = setTimeout(() => window.close(), 1500);
    return () => clearTimeout(timer);
  }, [result, sessionId]);

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'linear-gradient(135deg, #8D6E63 0%, #5D4037 100%)', p: 2 }}>
      <Card sx={{ maxWidth: 500, width: '100%', textAlign: 'center', borderRadius: 3 }}>
        <CardContent sx={{ p: 4 }}>
          {checking ? <Box role="status" aria-live="polite">
            <CircularProgress size={50} sx={{ mb: 3 }} />
            <Typography variant="h6">{t('payment.confirming')}</Typography>
          </Box> : result?.status === 'paid' ? <>
            <CheckCircle sx={{ fontSize: 72, color: 'success.main', mb: 2 }} />
            <Typography variant="h4" sx={{ mb: 2 }}>{t('payment.success')}</Typography>
            <Typography sx={{ mb: 3 }}>{t('payment.confirmedDetail', { count: result.creditsAdded })}</Typography>
          </> : <Alert severity={error || result?.status === 'expired' ? 'warning' : 'info'} sx={{ mb: 3 }}>
            {t(!sessionId ? 'payment.invalidSession' : error ? 'payment.confirmationFailed' : result?.status === 'expired' ? 'payment.expired' : result?.status === 'open' ? 'payment.notCompleted' : 'payment.processing')}
          </Alert>}
          {!checking && <Stack spacing={2} sx={{ mt: 2 }}>
            {sessionId && result?.status !== 'paid' && <Button variant="outlined" onClick={() => setAttempt(value => value + 1)}>{t('payment.checkAgain')}</Button>}
            <Button variant="contained" onClick={() => navigate('/')} startIcon={<Home />}>{t('payment.continuePlaying')}</Button>
          </Stack>}
        </CardContent>
      </Card>
    </Box>
  );
};
