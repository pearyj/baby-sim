import React, { useState, useEffect, useRef } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Typography,
  TextField,
  Slider,
  Box,
  IconButton,
  Alert,
  CircularProgress,
  Divider,
} from '@mui/material';
import { styled } from '@mui/material/styles';
import { Favorite, CreditCard, Shield } from '@mui/icons-material';
import Close from '@mui/icons-material/Close';
import { useTranslation } from 'react-i18next';
import { usePaymentStore } from '../../stores/usePaymentStore';
import { calculatePricing } from '../../services/paymentService';
import { EmbeddedCheckout } from './EmbeddedCheckout';
import { EmailVerificationDialog } from '../EmailVerificationDialog';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { isMobileDevice } from '../../utils/deviceDetection';
import { isApplePaySupported } from '../../utils/deviceDetection';
import { track } from '@vercel/analytics';
import { logEvent } from '../../services/eventLogger';
import type { CheckoutConfirmation } from '../../services/apiClient';
import { waitForCheckout } from '../../services/checkoutConfirmation';
import { currencyForLanguage, imageCountForCredits, premiumCountForCredits } from '../../../shared/economy';

interface PaywallUIProps {
  open: boolean;
  onClose: () => void;
  childName: string;
  mode?: 'llm' | 'image' | 'support';
  onCreditsGained?: (newCredits: number, prevCredits?: number) => void;
}

const StyledDialog = styled(Dialog)(({ theme }) => ({
  '& .MuiDialog-paper': {
    borderRadius: theme.spacing(2),
    maxWidth: 500,
    width: '90%',
  },
}));

const PriceDisplay = styled(Box)(({ theme }) => ({
  textAlign: 'center',
  padding: theme.spacing(2),
  backgroundColor: 'rgba(139, 69, 19, 0.1)',
  borderRadius: theme.spacing(1),
  margin: theme.spacing(2, 0),
}));

const DonationSlider = styled(Slider)(() => ({
  color: '#8D6E63',
  '& .MuiSlider-thumb': {
    backgroundColor: '#5D4037',
  },
  '& .MuiSlider-track': {
    backgroundColor: '#8D6E63',
  },
  '& .MuiSlider-rail': {
    backgroundColor: 'rgba(139, 69, 19, 0.3)',
  },
}));

const PAYWALL_VERSION = import.meta.env.VITE_PAYWALL_VERSION || 'test';

export const PaywallUI: React.FC<PaywallUIProps> = ({ open, onClose, childName, mode = 'image', onCreditsGained }) => {
  const { t, i18n } = useTranslation();
  const { createCheckoutSession, isLoading, error, resetError, setEmail, fetchCredits, anonId, kidId } = usePaymentStore();
  const [donatedUnits, setDonatedUnits] = useState(1);
  const [email, setEmailState] = useState('');
  const [emailError, setEmailError] = useState('');
  const [showEmbeddedCheckout, setShowEmbeddedCheckout] = useState(false);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [checkoutSessionId, setCheckoutSessionId] = useState<string | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const pendingCheckout = usePaymentStore(state => state.pendingCheckout);
  const [checkingCredits, setCheckingCredits] = useState(false);
  const [checkMessage, setCheckMessage] = useState<string | null>(null);
  const [showVerificationDialog, setShowVerificationDialog] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [verificationEnabled, setVerificationEnabled] = useState(true); // 邮箱验证功能是否启用
  const [bypassVerification, setBypassVerification] = useState(false);

  // References for popup handling
  const popupRef = useRef<Window | null>(null);
  const intervalRef = useRef<number | null>(null);
  const paymentStarting = useRef(false);
  const confirmationRef = useRef<AbortController | null>(null);
  const completedCheckoutRef = useRef<string | null>(null);

  const currency = currencyForLanguage(i18n.language);
  const pricing = calculatePricing(donatedUnits, currency);

  // Reset state when dialog closes
  useEffect(() => {
    if (open) {
      track('Paywall Shown', { mode });
      if (anonId && kidId) void logEvent(anonId, kidId, 'paywall_viewed', { mode });
    }
  }, [open, mode, anonId, kidId]);

  useEffect(() => {
    if (!open) {
      setShowEmbeddedCheckout(false);
      setClientSecret(null);
      setCheckoutSessionId(null);
      setPaymentMessage(null);
      setDonatedUnits(1);
      setEmailState('');
      setEmailError('');
      setShowVerificationDialog(false);
      setEmailVerified(false);
      setVerifiedEmail('');
      setVerificationEnabled(true);
      resetError();
    }
  }, [open, resetError, i18n.language]);

  // Check email verification status when email changes
  useEffect(() => {
    const checkEmailVerification = async () => {
      if (email && /^\S+@\S+\.\S+$/.test(email)) {
        try {
          const response = await fetch(`/api/check-email-verification?email=${encodeURIComponent(email)}`);
          const data = await response.json();
          const verificationNotEnabled = data.reason === 'verification_not_enabled';
          const verificationBypassed = data.verificationBypassed === true;
          const verified = data.verified === true || verificationBypassed;
          setVerificationEnabled(!verificationNotEnabled);
          setBypassVerification(verificationBypassed);
          setEmailVerified(verified);
          setVerifiedEmail(verified ? email : '');
          if (verified) {
            setShowVerificationDialog(false);
          }
        } catch (error) {
          console.error('Failed to check email verification:', error);
          setVerificationEnabled(true);
          setBypassVerification(false);
          setEmailVerified(false);
          setVerifiedEmail('');
        }
      } else {
        setVerificationEnabled(true);
        setBypassVerification(false);
        setEmailVerified(false);
        setVerifiedEmail('');
      }
    };

    checkEmailVerification();
  }, [email]);

  // 当邮箱验证状态变为已验证且与当前输入邮箱匹配时，自动关闭验证码弹窗
  useEffect(() => {
    const normalizedInput = email.trim().toLowerCase();
    const normalizedVerified = verifiedEmail.trim().toLowerCase();
    if (emailVerified && normalizedVerified && normalizedVerified === normalizedInput) {
      
      setShowVerificationDialog(false);
    }
  }, [emailVerified, email, verifiedEmail]);

  const validateEmail = (input: string) => {
    if (!input) {
      setEmailError(t('paywall.emailRequired'));
      return false;
    }
    // Basic email format check
    if (!/^\S+@\S+\.\S+$/.test(input)) {
      setEmailError(t('paywall.emailInvalid'));
      return false;
    }
    setEmailError('');
    return true;
  };

  // 当验证码刚刚通过时，使用一次性绕过标记以避免同一渲染周期内的竞态导致再次弹窗
  const justVerifiedEmailRef = useRef<string | null>(null);

  const handleEmailVerified = async (verifiedEmailAddress: string) => {
    // 标记本次已通过验证的邮箱，避免同一tick内重复打开验证弹窗
    justVerifiedEmailRef.current = verifiedEmailAddress;
    setEmailState(verifiedEmailAddress);
    setShowVerificationDialog(false);
    // 在查询积分前增加loading与短暂延时，确保状态同步
    setCheckingCredits(true);
    try {
      const response = await fetch(`/api/check-email-verification?email=${encodeURIComponent(verifiedEmailAddress)}`);
      const data = await response.json();
      const verificationNotEnabled = data.reason === 'verification_not_enabled';
      const verificationBypassed = data.verificationBypassed === true;
      const verified = data.verified === true || verificationBypassed;
      setVerificationEnabled(!verificationNotEnabled);
      setBypassVerification(verificationBypassed);
      setEmailVerified(verified);
      setVerifiedEmail(verified ? verifiedEmailAddress : '');
    } catch (error) {
      console.error('Failed to re-check email verification after verification:', error);
      setEmailVerified(false);
      setVerifiedEmail('');
      setBypassVerification(false);
    }
    await handleCheckCredits(verifiedEmailAddress);
  };

  const requireEmailVerification = (inputEmail?: string) => {
    const candidate = (inputEmail ?? email).trim();
    if (!validateEmail(candidate)) return false;

    // 刚刚完成验证的邮箱，在当前渲染周期内允许直接通过，避免竞态条件
    const normalizedCandidate = candidate.toLowerCase();
    const normalizedJustVerified = (justVerifiedEmailRef.current ?? '').trim().toLowerCase();
    if (normalizedJustVerified && normalizedJustVerified === normalizedCandidate) {
      return true;
    }

    const candidateNormalized = candidate.toLowerCase();
    const verifiedMatches = emailVerified && verifiedEmail.trim().toLowerCase() === candidateNormalized;

    // 统一依据后端状态：验证未启用、已验证、或被绕过，均无需弹窗
    if (verifiedMatches) {
      return true;
    }

    // 需要进行邮箱验证时，打开弹窗
    setShowVerificationDialog(true);
    return false;
  };

  const handleCheckoutSuccess = (result: Extract<CheckoutConfirmation, { status: 'paid' }>, sessionId = checkoutSessionId) => {
    if (!sessionId || completedCheckoutRef.current === sessionId) return;
    completedCheckoutRef.current = sessionId;
    onCreditsGained?.(result.remainingCredits, Math.max(0, result.remainingCredits - result.creditsAdded));
    setShowEmbeddedCheckout(false);
    setClientSecret(null);
    onClose();
  };

  const confirmRecentPayment = async (sessionId = pendingCheckout?.sessionId) => {
    if (!sessionId || confirmationRef.current) return;
    const controller = new AbortController();
    confirmationRef.current = controller;
    setConfirmingPayment(true);
    setPaymentMessage(null);
    try {
      const result = await waitForCheckout(signal => usePaymentStore.getState().confirmCheckout(sessionId, signal), controller.signal);
      if (result.status === 'paid') handleCheckoutSuccess(result, sessionId);
      else setPaymentMessage(t(result.status === 'expired' ? 'payment.expired' : result.status === 'open' ? 'payment.notCompleted' : 'payment.processing'));
    } catch {
      if (!controller.signal.aborted) setPaymentMessage(t('payment.confirmationFailed'));
    } finally {
      if (!controller.signal.aborted) setConfirmingPayment(false);
      if (confirmationRef.current === controller) confirmationRef.current = null;
    }
  };
  const confirmRecentRef = useRef(confirmRecentPayment);
  confirmRecentRef.current = confirmRecentPayment;

  const handlePayment = async () => {
    if (paymentStarting.current || !validateEmail(email.trim())) return;
    paymentStarting.current = true;
    resetError();
    confirmationRef.current?.abort();
    confirmationRef.current = null;
    setConfirmingPayment(false);
    setPaymentMessage(null);
    const trimmedEmail = email.trim().toLowerCase();
    const useEmbedded = currency === 'USD';
    // Open synchronously while the click still carries the browser's permission.
    const popup = useEmbedded ? null : window.open('about:blank', 'stripeCheckout', 'popup=yes,width=500,height=700');
    if (popup) popup.document.body.textContent = t('payment.loadingForm');
    popupRef.current = popup;
    setEmail(trimmedEmail);
    if (anonId && kidId) void logEvent(anonId, kidId, 'checkout_attempted', {
      currency, donatedUnits, hasEmail: true, mode,
      photoCount: imageCountForCredits(pricing.totalCredits), amount: pricing.totalAmount,
    });
    try {
      const result = await createCheckoutSession({ email: trimmedEmail, lang: i18n.language,
        donatedUnits, embedded: useEmbedded, isMobile: isMobileDevice(), isAppleDevice: isApplePaySupported() });
      if (!result.success || !result.sessionId) throw new Error('checkout_unavailable');
      setCheckoutSessionId(result.sessionId);
      if (useEmbedded && result.clientSecret) {
        setClientSecret(result.clientSecret);
        setShowEmbeddedCheckout(true);
      } else if (!useEmbedded && result.url) {
        if (!popup) window.location.assign(result.url);
        else if (popup.closed) setPaymentMessage(t('payment.notCompleted'));
        else {
          popup.location.href = result.url;
          if (intervalRef.current) clearInterval(intervalRef.current);
          intervalRef.current = window.setInterval(() => {
            if (popup.closed) {
              if (intervalRef.current) clearInterval(intervalRef.current);
              intervalRef.current = null;
              popupRef.current = null;
              void confirmRecentRef.current(result.sessionId);
            }
          }, 1000);
        }
      } else throw new Error('checkout_unavailable');
    } catch {
      popup?.close();
      setPaymentMessage(t('payment.checkoutFailed'));
      if (anonId && kidId) void logEvent(anonId, kidId, 'checkout_failed', { error: 'checkout_unavailable' });
    } finally { paymentStarting.current = false; }
  };

  const handleCheckoutCancel = () => {
    setShowEmbeddedCheckout(false);
    setClientSecret(null);
    // Reset form state
    setDonatedUnits(1);
    setEmailState('');
    setEmailError('');
    resetError();
  };

  const handleSliderChange = (_: Event, newValue: number | number[]) => {
    setDonatedUnits(Array.isArray(newValue) ? newValue[0] : newValue);
  };

  const formatPrice = (amount: number) => {
    if (currency === 'USD') {
      return `$${amount.toFixed(2)}`;
    } else {
      // 保留一位小数以正确显示9.9元等价格
      return `¥${amount.toFixed(1)}`;
    }
  };

  const handleCheckCredits = async (emailOverride?: string) => {
    // Guard against accidental event objects from onClick; only accept string overrides
    const raw = typeof emailOverride === 'string' ? emailOverride : email;
    const effectiveEmail = (raw ?? '').toString().trim();
    if (!requireEmailVerification(effectiveEmail)) return;
    const trimmedEmail = effectiveEmail;

    setEmail(trimmedEmail);
    setCheckingCredits(true);
    setCheckMessage(null);
    try {
      // Pass the email directly to ensure it's used for the lookup
      const prevCredits = usePaymentStore.getState().credits ?? 0;
      if (!await fetchCredits(trimmedEmail, true)) throw new Error('credits_unavailable');
      const c = usePaymentStore.getState().credits;
      if (c > 0) {
        if (typeof onCreditsGained === 'function' && c > prevCredits) {
          onCreditsGained(c, prevCredits);
        }
        setCheckMessage(t(mode === 'llm' ? 'paywall.creditsFound_llm' : 'paywall.creditsFound', { count: c }));
        // auto-close after brief delay - 可以注释掉以禁用自动关闭
        // setTimeout(() => {
        //   setCheckingCredits(false);
        //   onClose();
        // }, 1500);
      } else {
        setCheckMessage(t('paywall.noCreditsFound'));
      }
    } catch (err) {
      console.error('Credit check failed:', err);
      setCheckMessage(t('paywall.checkCreditsFailed'));
    } finally {
      setCheckingCredits(false);
      // 清除一次性绕过标记
      justVerifiedEmailRef.current = null;
    }
  };

  // Cleanup interval on unmount/dialog close
  useEffect(() => {
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      confirmationRef.current?.abort();
      confirmationRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const listener = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== popupRef.current) return;
      if (event.data?.type === 'babysim-checkout-complete' && event.data.sessionId === usePaymentStore.getState().pendingCheckout?.sessionId) {
        void confirmRecentRef.current(event.data.sessionId);
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [open]);

  return (
    <StyledDialog open={open} onClose={onClose} maxWidth={showEmbeddedCheckout ? "md" : "sm"}>
      {/* Top-right close button */}
      <IconButton
        aria-label={i18n.language === 'zh' ? '关闭' : 'Close'}
        onClick={onClose}
        disabled={isLoading}
        sx={{ position: 'absolute', right: 8, top: 8 }}
      >
        <Close />
      </IconButton>
      {showEmbeddedCheckout && clientSecret && checkoutSessionId ? (
        <EmbeddedCheckout
          clientSecret={clientSecret}
          sessionId={checkoutSessionId}
          onSuccess={result => handleCheckoutSuccess(result)}
          onCancel={handleCheckoutCancel}
          childName={childName}
        />
      ) : (
        <>
          <DialogTitle sx={{ textAlign: 'center', pb: 1 }}>
            <Favorite sx={{ color: '#8D6E63', mr: 1, verticalAlign: 'middle' }} />
            {t(
              mode === 'llm'
                ? 'paywall.title_llm'
                : mode === 'support'
                  ? 'paywall.title_support'
                  : 'paywall.title',
              { childName }
            )}
          </DialogTitle>
          
          <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3, textAlign: 'center' }}>
          {t(mode === 'image' ? 'paywall.photoSubtitle' : mode === 'llm' ? 'paywall.subtitle_llm' : 'paywall.subtitle')}
        </Typography>

        {/* Email Input */}
        <TextField
          fullWidth
          required
          label={t('paywall.email')}
          placeholder="you@example.com"
          autoComplete="email"
          type="email"
          value={email}
          onChange={(e) => setEmailState(e.target.value)}
          onBlur={(e) => validateEmail(e.target.value)}
          error={!!emailError}
          helperText={emailError || t('paywall.emailReceiptCopy')}
          InputProps={{
            endAdornment: (verificationEnabled && emailVerified) ? (
              <Shield sx={{ color: 'green', fontSize: 20 }} titleAccess={t('emailVerification.verified')} />
            ) : null
          }}
          sx={{
            mb: 2,
            // 保持所有状态下白色背景与黑色文字（含输入后、聚焦、悬停、自动填充）
            '& .MuiInputBase-root': {
              backgroundColor: 'white',
            },
            '& .MuiInputBase-root.Mui-focused': {
              backgroundColor: 'white',
            },
            '& .MuiOutlinedInput-root': {
              backgroundColor: 'white',
            },
            '& .MuiInputBase-input': {
              color: 'black',
            },
            '& .MuiOutlinedInput-input': {
              color: 'black',
            },
            '& input:-webkit-autofill': {
              WebkitBoxShadow: '0 0 0 1000px white inset',
              WebkitTextFillColor: '#000',
            },
          }}
        />

        {(verificationEnabled && emailVerified) && (
          <Alert severity="success" sx={{ mb: 2 }}>
            <Typography variant="body2">
              ✓ {t('emailVerification.emailVerifiedMessage', { email: verifiedEmail })}
            </Typography>
          </Alert>
        )}

        {/* Agreement line */}
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ mb: 2, display: 'block' }}
        >
          {t('paywall.emailAgreement')}
        </Typography>

        {/* Secondary path for returning donors — deliberately quiet so it does not
            compete with the single email + pay action below. */}
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 2 }}>
          <Button
            size="small"
            variant="text"
            onClick={() => handleCheckCredits()}
            disabled={checkingCredits || !!emailError || !email}
            sx={{ textTransform: 'none', color: 'text.secondary', fontSize: '0.8rem' }}
          >
            {t('paywall.checkCredits')}
          </Button>
        </Box>

        {checkingCredits && (
          <Alert severity="info" sx={{ mb:2 }} icon={<CircularProgress size={20} />}>
            <Typography variant="body2">
              {t('paywall.checkingCreditsProgress')}
            </Typography>
          </Alert>
        )}

        {checkMessage && (
          <Alert severity="info" sx={{ mb:2 }} icon={<CheckCircleIcon />}>
            {checkMessage}
          </Alert>
        )}

        <Box sx={{ mb: 3 }}>
          <Typography variant="subtitle2" sx={{ mb: 2 }}>
            {t('paywall.choosePack')}
          </Typography>
          
          <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
            {[1, 3, 5].map(units => {
              const pack = calculatePricing(units, currency);
              return (
                <Button key={units} variant={donatedUnits === units ? 'contained' : 'outlined'}
                  onClick={() => setDonatedUnits(units)} aria-pressed={donatedUnits === units}
                  sx={{ flex: 1, minWidth: 0, px: 1, py: 1.5, borderRadius: 2,
                    flexDirection: 'column', textTransform: 'none', whiteSpace: 'nowrap', fontSize: '0.8rem' }}>
                  <span>{formatPrice(pack.totalAmount)}</span>
                  <span>{t(mode === 'llm' ? 'paywall.premiumResponseCount' : 'paywall.photoCount', { count: mode === 'llm' ? premiumCountForCredits(pack.totalCredits) : imageCountForCredits(pack.totalCredits) })}</span>
                </Button>
              );
            })}
          </Box>
          <Box component="details" sx={{ mt: 1 }}>
            <Box component="summary" sx={{ cursor: 'pointer', fontSize: '0.85rem', mb: 2 }}>
              {t('paywall.otherPackSizes')}
            </Box>
          <DonationSlider
            value={donatedUnits}
            onChange={handleSliderChange}
            min={1}
            max={20}
            step={1}
            marks={[
              { value: 1, label: '1x' },
              { value: 5, label: '5x' },
              { value: 10, label: '10x' },
              { value: 15, label: '15x' },
              { value: 20, label: '20x' },
            ]}
            valueLabelDisplay="auto"
            sx={{ mb: 2 }}
          />
          </Box>
        </Box>

        {/* Donation UI */}

        <PriceDisplay>
          <Typography variant="h6" color="primary" sx={{ fontWeight: 600 }}>
            {formatPrice(pricing.totalAmount)}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t(mode === 'llm' ? 'paywall.premiumResponseCount' : 'paywall.photoCount', { count: mode === 'llm' ? premiumCountForCredits(pricing.totalCredits) : imageCountForCredits(pricing.totalCredits) })} · {t('paywall.creditAmount', { count: pricing.totalCredits })}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t('paywall.packExplanation')}
          </Typography>
        </PriceDisplay>

        <Divider sx={{ my: 2 }} />

        {paymentMessage && <Alert severity="info" sx={{ mb: 2 }}>{paymentMessage}</Alert>}
        {pendingCheckout && <Button disabled={confirmingPayment} onClick={() => void confirmRecentPayment()} sx={{ mb: 2 }}>
          {confirmingPayment ? <CircularProgress size={18} /> : t('payment.recentPayment')}
        </Button>}
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center' }}>
            {t('paywall.paymentSecure')}
          </Typography>

        {/* Reminder for post-payment refresh issues */}
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center', mt: 1 }}>
          {t('paywall.postPaymentReminder')}
        </Typography>

        {/* Premium model access reminder (LLM only) */}
        {mode === 'llm' && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            <Typography variant="body2">
              {t('paywall.premiumAccessWarning')}
            </Typography>
          </Alert>
        )}

        {/* Payment Test Notice – only show in test mode */}
        {PAYWALL_VERSION === 'test' && (
          <>
            {i18n.language === 'en' && (
              <Alert severity="warning" sx={{ mt: 2, mb: 0 }}>
                <Typography variant="body2" sx={{ color: 'red', fontWeight: 'bold' }}>
                  {t('paywall.paymenttestnotice')}
                </Typography>
              </Alert>
            )}
            {i18n.language === 'zh' && (
              <Alert severity="warning" sx={{ mt: 2, mb: 0 }}>
                <Typography variant="body2" sx={{ color: 'red', fontWeight: 'bold' }}>
                  {t('paywall.paymenttestnotice')}
                </Typography>
              </Alert>
            )}
          </>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 3 }}>
        <Button onClick={onClose} disabled={isLoading} sx={{ whiteSpace: 'nowrap', px: 1, minWidth: 'auto' }}>
          {t('paywall.cancel')}
        </Button>
        <Button
          variant="contained"
          onClick={handlePayment}
          disabled={isLoading || !!emailError || !email}
          startIcon={isLoading ? <CircularProgress size={20} /> : <CreditCard />}
          sx={{
            whiteSpace: 'nowrap', fontSize: '0.85rem', px: 1.5, flexShrink: 0,
            background: 'linear-gradient(45deg, #8D6E63 30%, #5D4037 90%)',
            '&:hover': {
              background: 'linear-gradient(45deg, #5D4037 30%, #3E2723 90%)',
            },
          }}
        >
          {isLoading 
            ? t('paywall.processing')
            : t('paywall.buyPack', { price: formatPrice(pricing.totalAmount) })
          }
        </Button>
          </DialogActions>
        </>
      )}

      {/* Email Verification Dialog */}
      <EmailVerificationDialog
        open={showVerificationDialog}
        onClose={() => setShowVerificationDialog(false)}
        onVerified={handleEmailVerified}
        initialEmail={email}
        bypassed={bypassVerification}
      />
    </StyledDialog>
  );
};
