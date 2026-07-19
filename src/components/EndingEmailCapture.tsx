import React, { useState } from 'react';
import { Box, TextField, Button, Typography, Fade } from '@mui/material';
import { styled } from '@mui/material/styles';
import { MailOutline } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { track } from '@vercel/analytics';
import { usePaymentStore } from '../stores/usePaymentStore';
import { logEvent } from '../services/eventLogger';

const CaptureCard = styled(Box)(({ theme }) => ({
  marginTop: theme.spacing(3),
  padding: theme.spacing(3),
  backgroundColor: 'rgba(255,255,255,0.7)',
  borderRadius: theme.spacing(2),
  border: `2px dashed rgba(139,69,19,0.3)`,
  textAlign: 'center',
}));

const DISMISSED_KEY = 'endingEmailCaptureDismissed';

interface EndingEmailCaptureProps {
  childName: string;
}

const emailLooksValid = (raw: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw);

export const EndingEmailCapture: React.FC<EndingEmailCaptureProps> = ({ childName }) => {
  const { t, i18n } = useTranslation();
  const {
    email: storeEmail,
    setEmail: setStoreEmail,
    anonId,
    kidId,
  } = usePaymentStore();

  const alreadySubmitted = !!storeEmail;
  const initialDismissed = (() => {
    try { return localStorage.getItem(DISMISSED_KEY) === '1'; } catch { return false; }
  })();

  const [emailInput, setEmailInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(alreadySubmitted);
  const [dismissed, setDismissed] = useState(initialDismissed);
  const [error, setError] = useState<string | null>(null);

  if (dismissed || done) return null;

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = emailInput.trim();
    if (!emailLooksValid(trimmed)) {
      setError(t('info.subscribeEmailRequired', { defaultValue: 'Please enter a valid email.' }));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const r = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmed }),
      });
      if (!r.ok) throw new Error(`subscribe failed ${r.status}`);
      setStoreEmail(trimmed);
      setDone(true);
      track('Ending Email Captured');
      if (anonId && kidId) logEvent(anonId, kidId, 'email_submitted', { source: 'ending_capture' });
    } catch {
      setError(t('messages.retry', { defaultValue: 'Something went wrong. Please try again.' }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDismiss = () => {
    try { localStorage.setItem(DISMISSED_KEY, '1'); } catch { /* ignore */ }
    setDismissed(true);
    if (anonId && kidId) logEvent(anonId, kidId, 'ending_email_dismissed', {});
  };

  return (
    <Fade in timeout={500}>
      <CaptureCard className="hide-in-export">
        <MailOutline sx={{ fontSize: 32, color: '#8D6E63', mb: 1 }} />
        <Typography variant="subtitle1" sx={{ color: '#5D4037', fontWeight: 700, mb: 0.5 }}>
          {i18n.language === 'zh'
            ? `想收藏 ${childName || '你的孩子'} 的完整故事吗？`
            : `Save ${childName ? `${childName}'s` : 'your'} full story`}
        </Typography>
        <Typography variant="body2" sx={{ color: '#6b5642', mb: 2 }}>
          {i18n.language === 'zh'
            ? '留下邮箱，我们把完整故事寄给你，之后有新玩法也会第一时间告诉你。'
            : "We'll email you the full story and let you know when we add new scenarios."}
        </Typography>
        <Box
          component="form"
          onSubmit={handleSubmit}
          sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1.5, justifyContent: 'center' }}
        >
          <TextField
            type="email"
            size="small"
            placeholder="you@email.com"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            error={!!error}
            helperText={error || ' '}
            sx={{ minWidth: { xs: '100%', sm: 260 } }}
            disabled={submitting}
            inputProps={{ 'aria-label': 'Email address' }}
          />
          <Button
            type="submit"
            variant="contained"
            disabled={submitting || !emailInput}
            sx={{
              borderRadius: 24,
              px: 3,
              textTransform: 'none',
              fontWeight: 600,
              background: 'linear-gradient(135deg, #FF6B35 0%, #E55A2B 100%)',
              boxShadow: '0 4px 14px rgba(255,107,53,0.35)',
              '&:hover': { background: 'linear-gradient(135deg, #FF8A5B 0%, #FF6B35 100%)' },
            }}
          >
            {i18n.language === 'zh' ? '寄给我' : 'Email it to me'}
          </Button>
        </Box>
        <Button
          size="small"
          onClick={handleDismiss}
          sx={{ mt: 0.5, textTransform: 'none', color: '#8a6f52' }}
        >
          {i18n.language === 'zh' ? '不用了' : 'No thanks'}
        </Button>
      </CaptureCard>
    </Fade>
  );
};

EndingEmailCapture.displayName = 'EndingEmailCapture';
