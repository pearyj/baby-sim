import { isSamplePortrait } from '../../utils/portraitKind';
import React, { useRef, useState } from 'react';
import { Box, Paper, Typography, Button, Alert } from '@mui/material';
import { useTranslation } from 'react-i18next';
import useGameStore from '../../stores/useGameStore';
import { PaywallUI } from '../payment/PaywallUI';
import { usePaymentStore } from '../../stores/usePaymentStore';
import { generateEndingImage } from '../../services/imageGenerationService';
import { IMAGE_CREDIT_COST } from '../../../shared/economy';


interface ImageDisplayProps {
  currentAge: number;
}

export const ImageDisplay: React.FC<ImageDisplayProps> = ({ currentAge }) => {
  const { t } = useTranslation();
  const { history } = useGameStore();



  // Get the most recent generated image
  const currentImage = history.length > 0 ? history.find(i => (i.age) === currentAge) : null;
  // Only show when age is over 7
  if (!currentImage || (currentImage && !currentImage.imageUrl)) {
    return null;
  }

  return (
    <Paper 
      elevation={1} 
      sx={{ 
        p: 2, 
        mb: 2, 
        mt: 2,
        backgroundColor: 'background.paper',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 2
      }}
    >
      <Box className="image-display" sx={{ textAlign: 'center' }}>
        <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block' }}>
          {t('welcome.currentAge', {age: currentAge})}
        </Typography>
        <Box
          sx={{
            minHeight: '100px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'action.hover',
            borderRadius: 1,
            overflow: 'hidden',
          }}
        >
          {currentImage && currentImage.imageUrl ? (
            <BlurredImageContainer currentImage={currentImage} />
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
              {t('messages.noImageGenerated') || 'No generated image available'}
            </Typography>
          )}
        </Box>
      </Box>
    </Paper>
  );
};

// 模糊图片容器组件
const BlurredImageContainer: React.FC<{ currentImage: any }> = ({ currentImage }) => {
  const { t } = useTranslation();
  const [showPaywall, setShowPaywall] = useState(false);
  const { child, unlockedImageAges } = useGameStore();
  const inFlight = useRef(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 检查整个游戏中点击"我想见他"的次数
  // 判断是否应该显示模糊：第一次点击且年龄≤3岁且未解锁
  const isUnlocked = unlockedImageAges.includes(currentImage.age);
  const shouldShowBlurred = isSamplePortrait(currentImage) && !isUnlocked;

  const handleUnblurClick = async () => {
    if (inFlight.current) return;
    if (usePaymentStore.getState().credits < IMAGE_CREDIT_COST) {
      setShowPaywall(true);
      return;
    }
    const state = useGameStore.getState();
    if (!state.player || !state.child) return;
    inFlight.current = true;
    setIsGenerating(true);
    setError(null);
    try {
      const result = await generateEndingImage({
        player: state.player, child: { ...state.child, age: currentImage.age },
        history: state.history, finance: state.finance, marital: state.marital,
        isSingleParent: state.isSingleParent, playerDescription: state.playerDescription || '',
        childDescription: state.childDescription || '', currentQuestion: state.currentQuestion,
        feedbackText: state.feedbackText, endingSummaryText: state.endingSummaryText,
      }, currentImage.outcome || '', { size: '1920x640' });
      if (result.success) useGameStore.getState().unlockImage(currentImage.age);
      else setShowPaywall(true);
    } finally {
      inFlight.current = false;
      setIsGenerating(false);
    }
  };

  return (
    <>
      <Box sx={{
        width: '100%',
        borderRadius: '8px',
        overflow: 'hidden',
        boxShadow: '0 4px 20px rgba(0, 0, 0, 0.1)',
        position: 'relative',
      }}>
        <img 
          src={currentImage.imageUrl || `data:image/png;base64,${currentImage.imageBase64}`}
          alt="Generated AI image"
          style={{
            display: 'block',
            width: '100%',
            height: 'auto',
            maxHeight: '200px',
            objectFit: 'cover',
            filter: shouldShowBlurred ? 'blur(8px)' : 'none', // 根据游戏状态决定是否模糊
          }}
        />
        {/* 付费提示覆盖层 - 只在应该显示模糊时显示 */}
        {shouldShowBlurred && (
          <Box sx={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.3)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
          }}>
          <Typography 
            variant="body2" 
            sx={{ 
              color: 'white',
              textAlign: 'center',
              mb: 1,
              fontWeight: 500,
              textShadow: '0 1px 3px rgba(0, 0, 0, 0.5)'
            }}
          >
            {t('paywall.samplePortrait')}
          </Typography>
          <Button
            onClick={handleUnblurClick}
            disabled={isGenerating}
            variant="contained"
            size="small"
            sx={{
              backgroundColor: 'rgba(255, 255, 255, 0.9)',
              color: '#8D6E63',
              '&:hover': {
                backgroundColor: 'rgba(255, 255, 255, 1)',
              },
              fontSize: '0.75rem',
              py: 0.5,
              px: 1.5,
            }}
          >
            {t('messages.generateImage', { childName: child?.name || t('game.childName') })}
          </Button>
          </Box>
        )}
      </Box>
      
      {error && <Alert severity="warning" sx={{ mt: 1 }}>{error}</Alert>}
      <PaywallUI
        open={showPaywall}
        onClose={() => {
          setShowPaywall(false);
        }}
        childName={child?.name || 'Child'}
        mode="image"
        onCreditsGained={async () => {
          setShowPaywall(false);
          await handleUnblurClick();
        }}
      />
    </>
  );
};