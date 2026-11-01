import React, { useEffect, useState } from 'react';
import { Box, Typography, CircularProgress } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { usePaymentStore } from '../../stores/usePaymentStore';
import { PaywallUI } from './PaywallUI';
import { logEvent } from '../../services/eventLogger';
import { IMAGE_CREDIT_COST } from '../../../shared/economy';

interface PaywallGateProps {
  children: React.ReactNode;
  childName: string;
  requiresCredits?: boolean;
  onCreditConsumed?: () => void;
}

// Feature flag check (in real app, this would come from env or config)
const PAYWALL_VERSION = import.meta.env.VITE_PAYWALL_VERSION || 'test';

export const PaywallGate: React.FC<PaywallGateProps> = ({ 
  children, 
  childName, 
  requiresCredits = true,
  onCreditConsumed 
}) => {
  console.log('[PaywallGate] 组件被渲染, childName:', childName, 'requiresCredits:', requiresCredits);
  const { i18n } = useTranslation();
  const {
    anonId,
    kidId,
    credits,
    isLoading,
    error,
    initializeAnonymousId,
    fetchCredits,
    resetError,
    email
  } = usePaymentStore();
  
  const [showPaywall, setShowPaywall] = useState(false);
  const [hasInitialized, setHasInitialized] = useState(false);

  useEffect(() => {
    // Initialize payment store when PaywallGate is used
    if (!hasInitialized) {
      initializeAnonymousId();
      setHasInitialized(true);
    }
  }, [hasInitialized, initializeAnonymousId]);

  useEffect(() => {
    // Fetch credits when initialized
    if (anonId && hasInitialized) {
      fetchCredits(); // 使用缓存机制，不强制刷新
    }
  }, [anonId, hasInitialized, fetchCredits]);

  const openPaywall = (reason: 'no_email' | 'no_credits' | 'check') => {
    setShowPaywall(true);
    if (anonId && kidId) logEvent(anonId, kidId, 'paywall_shown', { reason, credits, hasEmail: !!email });
  };

  // Allow generation if credits available, but don't deduct yet.
  const handleGenerateImage = () => {
    // If credits already known and >0 allow, else open paywall / checker
    if (!requiresCredits) {
      return true;
    }

    if (credits >= IMAGE_CREDIT_COST) {
      return true;
    }

    // Credits 0 → open paywall to let user check / donate
    openPaywall('check');
    return false;
  };

  // The server settles the charge; this callback only refreshes the display.
  const createEnhancedProps = (childProps: any) => {
    const originalOnImageGenerated = childProps.onImageGenerated;
    return {
      onBeforeGenerate: handleGenerateImage,
      hasCredits: credits >= IMAGE_CREDIT_COST,
      creditsCount: credits,
      onImageGenerated: async (result: any) => {
        if (result?.success && requiresCredits) {
          await fetchCredits(undefined, true);
          onCreditConsumed?.();
        }
        originalOnImageGenerated?.(result);
      },
    };
  };

  const handlePaywallClose = () => {
    setShowPaywall(false);
    resetError();
  };

  // Loading state
  if (isLoading && !hasInitialized) {
    return (
      <Box sx={{ textAlign: 'center', py: 4 }}>
        <CircularProgress size={40} sx={{ color: '#8D6E63', mb: 2 }} />
        <Typography variant="body2" color="text.secondary">
          {i18n.language === 'zh' ? '初始化中...' : 'Initializing...'}
        </Typography>
      </Box>
    );
  }

  // Error state — silently swallow transient credits/API errors so the ending
  // page never surfaces raw "Invalid JSON response" style messages. The paywall
  // opens on click anyway (credits default to 0), and every fetch retries.
  if (error && !showPaywall) {
    if (import.meta.env.DEV) console.warn('[PaywallGate] suppressed error:', error);
  }

  // Clone children and inject the handleGenerateImage function if it's the AIImageGenerator
  const enhancedChildren = React.Children.map(children, (child) => {
    if (React.isValidElement(child) && child.type) {
      const componentName = (child.type as any).name || (child.type as any).displayName || 'Unknown';
      const hasGameState = (child.props as any)?.gameState;
      const hasEndingSummary = (child.props as any)?.endingSummary;
      
      // Check for AIImageGenerator by component name OR by having both gameState and endingSummary props
      if (componentName === 'AIImageGenerator' || (hasGameState && hasEndingSummary)) {
        return React.cloneElement(child as React.ReactElement<any>, {
          ...createEnhancedProps(child.props),
          isCheckingCredits: isLoading && credits === 0,
        });
      }
    }
    return child;
  });

  return (
    <>
      <Box>
        {/* Show credit info in test mode */}
        {PAYWALL_VERSION === 'test' && (
          <Box sx={{ 
            p: 1, 
            mb: 2, 
            bgcolor: 'rgba(139, 69, 19, 0.1)', 
            borderRadius: 1,
            fontSize: '0.8rem',
            color: 'text.secondary'
          }}>
            {i18n.language === 'zh' 
              ? `测试模式 | 积分: ${credits} | ID: ${anonId?.slice(-8)}` 
              : `Test Mode | Credits: ${credits} | ID: ${anonId?.slice(-8)}`
            }
          </Box>
        )}
        
        {enhancedChildren}
      </Box>

      <PaywallUI
        open={showPaywall}
        onClose={handlePaywallClose}
        childName={childName}
        mode={'image'}
      />
      {console.log('[PaywallGate] PaywallUI渲染状态 - open:', showPaywall, 'credits:', credits, 'anonId:', anonId)}
    </>
  );
};