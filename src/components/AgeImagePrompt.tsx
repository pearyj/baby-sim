import { isSamplePortrait } from '../utils/portraitKind';
import React, { useState, useRef } from 'react';
import {
  Box,
  Typography,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Alert,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@mui/material';
import { styled } from '@mui/material/styles';
import { CameraAlt, Close, LockOpen } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { generateEndingImage } from '../services/imageGenerationService';
import type { GameState } from '../types/game';
import type { ImageGenerationResult } from '../services/imageGenerationService';
import useGameStore from '../stores/useGameStore';
import { PaywallUI } from './payment/PaywallUI';
import { usePaymentStatus } from '../hooks/usePaymentStatus';
import { RACE_GENDER_IMAGE_MAP } from '../constants/contants';
import { logEvent } from '../services/eventLogger';
import { usePaymentStore } from '../stores/usePaymentStore';
import { IMAGE_CREDIT_COST } from '../../shared/economy';

interface AgeImagePromptProps {
  gameState: GameState;
  currentAge: number;
  onImageGenerated?: (imageResult: ImageGenerationResult) => void;
  onDismiss?: () => void;
}

const PromptCard = styled(Card)(({ theme }) => ({
  position: 'fixed',
  top: '50%',
  left: '50%',
  transform: 'translate(-50%, -50%)',
  zIndex: 1300,
  maxWidth: '400px',
  width: '90%',
  backgroundColor: 'rgba(255, 255, 255, 0.95)',
  backdropFilter: 'blur(10px)',
  boxShadow: theme.shadows[10],
  borderRadius: theme.spacing(2),
}));

const Overlay = styled(Box)(() => ({
  position: 'fixed',
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: 'rgba(0, 0, 0, 0.5)',
  zIndex: 1299,
}));

const BlurredImageContainer = styled(Box)(({ theme }) => ({
  position: 'relative',
  display: 'inline-block',
  borderRadius: theme.spacing(1),
  overflow: 'hidden',
}));

const BlurOverlay = styled(Box)(({ theme }) => ({
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: 'rgba(0, 0, 0, 0.5)',
  borderRadius: theme.spacing(1),
  zIndex: 10,
}));

const UnlockButton = styled(Button)(() => ({
  backgroundColor: '#8D6E63',
  '&:hover': {
    backgroundColor: '#6D4C41',
  },
}));

const GeneratedImage = styled('img')(({ theme }) => ({
  width: '100%',
  maxWidth: '300px',
  height: 'auto',
  borderRadius: theme.spacing(1),
  marginTop: theme.spacing(2),
}));

export const AgeImagePrompt: React.FC<AgeImagePromptProps> = ({
  gameState,
  onImageGenerated,
  onDismiss,
}) => {
  const { t, i18n } = useTranslation();
  const getCurrentLanguageString = React.useCallback(
    (key: string) => {
      const resource = i18n.getResource(i18n.language, 'translation', key);
      return typeof resource === 'string' ? resource : undefined;
    },
    [i18n]
  );
  const translateWithFallback = React.useCallback(
    (primaryKey: string, fallbackKey: string | null, defaultText: string) => {
      return (
        getCurrentLanguageString(primaryKey) ??
        (fallbackKey ? getCurrentLanguageString(fallbackKey) : undefined) ??
        defaultText
      );
    },
    [getCurrentLanguageString]
  );
  const skipConfirmTitleText = translateWithFallback(
    'ui.skipConfirmTitle',
    'actions.skipConfirmTitle',
    'Skip Image Generation?'
  );
  const skipConfirmMessageText = translateWithFallback(
    'ui.skipConfirmMessage',
    'actions.skipConfirmMessage',
    "Are you sure you want to skip generating an image for this milestone? You won't be prompted again for future milestones."
  );
  const skipConfirmCancelText = translateWithFallback(
    'ui.skipConfirmCancel',
    'actions.skipConfirmCancel',
    'Cancel'
  );
  const skipConfirmConfirmText = translateWithFallback(
    'ui.skipConfirmConfirm',
    'actions.skipConfirmConfirm',
    'Skip All Future Images'
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedImage, setGeneratedImage] = useState<ImageGenerationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPaywall, setShowPaywall] = useState(false);
  const [showSkipConfirm, setShowSkipConfirm] = useState(false);
  const { hasPaid } = usePaymentStatus();
  const { anonId, kidId } = usePaymentStore(state => ({ anonId: state.anonId, kidId: state.kidId }));
  const generationInFlight = useRef(false);
  
  // Get the correct age from history
  const { history } = useGameStore();
  const history_curage = history && history.length ? history[history.length - 1].age : 0;
  
  // 检查整个游戏中是否已经点击过"我想见他"按钮（查看是否有任何年龄有图片）
  const hasEverClickedGenerate = history.some(entry => entry.imageUrl);
    
  // 检查当前年龄是否已经生成过图片
  const currentAgeHasImage = history.some(entry => entry.age === history_curage && entry.imageUrl);

  // Get random default image from available images
  const getRandomDefaultImage = () => {
    const { race, gender } = gameState.child;
    const raceMap = RACE_GENDER_IMAGE_MAP[race as keyof typeof RACE_GENDER_IMAGE_MAP];
    const imageUrls = raceMap?.[gender as 'male' | 'female'];
    if (imageUrls && Array.isArray(imageUrls) && imageUrls.length > 0) {
      const randomIndex = Math.floor(Math.random() * imageUrls.length);
      const selectedImageUrl = imageUrls[randomIndex];
      return {
        success: true, imageKind: 'sample',
        imageUrl: selectedImageUrl,
      } as ImageGenerationResult;
    }
    return null;
  };

  const createPersonalizedPortrait = async () => {
    if (generationInFlight.current) return;
    if (usePaymentStore.getState().credits < IMAGE_CREDIT_COST) {
      setShowPaywall(true);
      return;
    }
    generationInFlight.current = true;
    setIsGenerating(true);
    setError(null);
    try {
      const portraitState = { ...gameState, child: { ...gameState.child, age: history_curage } };
      const outcome = gameState.history.find(entry => entry.age === history_curage)?.outcome || `${gameState.child.name} at age ${history_curage}`;
      const result = await generateEndingImage(portraitState, outcome, { size: '1920x640', quality: 'standard' });
      if (!result.success) {
        if (result.errorCode === 'no_credits') setShowPaywall(true);
        throw new Error(t('messages.imageGenerationFailed'));
      }
      setGeneratedImage(result);
      useGameStore.getState().unlockImage(history_curage);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('messages.imageGenerationFailed'));
    } finally {
      generationInFlight.current = false;
      setIsGenerating(false);
    }
  };

  const handleGenerateImage = async () => {
    if (usePaymentStore.getState().credits < IMAGE_CREDIT_COST && !hasEverClickedGenerate && history_curage <= 3) {
      const sample = getRandomDefaultImage();
      if (sample) {
        setGeneratedImage(sample);
        useGameStore.getState().addGeneratedImage(history_curage, sample);
      }
      return;
    }
    await createPersonalizedPortrait();
  };

  const handleDismiss = () => {
    setShowSkipConfirm(true);
  };

  const handleConfirmSkip = async () => {
    if (anonId && kidId) {
      await logEvent(anonId, kidId, 'image_generation_skipped', {
        age: history_curage,
        childName: gameState.child.name,
        childGender: gameState.child.gender,
        childRace: gameState.child.race,
        hasPaid,
        skipReason: 'user_manual_skip',
        timestamp: new Date().toISOString()
      });
    }
    
    const { skipImageGeneration } = useGameStore.getState();
    skipImageGeneration();
    useGameStore.setState({ shouldGenerateImage: false });
    setShowSkipConfirm(false);
    onDismiss?.();
  };

  const handleCancelSkip = () => {
    setShowSkipConfirm(false);
  };

  const handleContinue = () => {
    if (generatedImage) {
      onImageGenerated?.(generatedImage);
    }
    useGameStore.setState({ shouldGenerateImage: false });
    onDismiss?.();
  };

  const handleUnlockImage = createPersonalizedPortrait;

  // 判断是否应该显示模糊效果


  return (
    <div className='age-image-prompt'>
      <Overlay onClick={handleDismiss} />
      <PromptCard>
        <CardContent>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
            <Typography variant="h6" sx={{ fontWeight: 600, color: '#5D4037' }}>
              {t('ui.ageImagePromptTitle', {
                childName: gameState.child.name,
                age: history_curage,
                defaultValue: `${gameState.child.name} is ${history_curage} years old!`
              })}
            </Typography>
            <Button size="small" onClick={handleDismiss} sx={{ minWidth: 'auto', p: 0.5 }}>
              <Close />
            </Button>
          </Box>

          <Typography variant="body2" sx={{ mb: 3, color: '#666' }}>
            {t('ui.ageImagePromptDescription', { 
              childName: gameState.child.name,
              age: history_curage 
            })}
          </Typography>

          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}

          {generatedImage && generatedImage.success && (
            <Box sx={{ textAlign: 'center', mb: 2 }}>
              {/* 第一次点击且年龄≤3岁且未解锁时显示模糊图片，其他情况显示清晰图片 */}
              {isSamplePortrait(generatedImage) ? (
                <BlurredImageContainer>
                  <GeneratedImage
                    src={generatedImage.imageUrl}
                    alt={t('ui.generatedImageAlt', {
                      age: history_curage,
                      gender: gameState.child.gender,
                    })}
                    style={{ filter: 'blur(8px)' }}
                  />
                  <BlurOverlay>
                    <UnlockButton
                      variant="contained"
                      startIcon={<LockOpen />}
                      onClick={handleUnlockImage}
                      disabled={isGenerating}
                      size="small"
                    >
                      {t('actions.unlock', { defaultValue: 'Unlock' })}
                    </UnlockButton>
                  </BlurOverlay>
                </BlurredImageContainer>
              ) : (
                <GeneratedImage
                  src={generatedImage.imageUrl || `data:image/png;base64,${generatedImage.imageBase64}`}
                  alt={t('ui.generatedImageAlt', {
                    age: history_curage,
                    gender: gameState.child.gender,
                  })}
                />
              )}
              <Typography variant="caption" sx={{ display: 'block', mt: 1, color: '#666' }}>
                {isSamplePortrait(generatedImage) ? t('paywall.samplePortrait') : t('paywall.portraitReady')}
              </Typography>
            </Box>
          )}

          <Box sx={{ display: 'flex', gap: 2, justifyContent: 'center' }}>
            <Button
              variant="contained"
              onClick={handleGenerateImage}
              disabled={isGenerating || currentAgeHasImage}
              startIcon={isGenerating ? <CircularProgress size={20} /> : <CameraAlt />}
              sx={{
                backgroundColor: '#8D6E63',
                '&:hover': { backgroundColor: '#6D4C41' },
              }}
            >
              {isGenerating
                ? t('actions.generating', { defaultValue: 'Generating...' })
                : gameState.child.gender === 'male' 
                  ? t('actions.wantToSeeHim', { defaultValue: '我想见他' })
                  : t('actions.wantToSeeHer', { defaultValue: '我想见她' })
              }
            </Button>
            
            <Button
              variant="outlined"
              onClick={generatedImage ? handleContinue : handleDismiss}
              sx={{
                borderColor: '#8D6E63',
                color: '#8D6E63',
                '&:hover': {
                  borderColor: '#6D4C41',
                  backgroundColor: 'rgba(141, 110, 99, 0.04)',
                },
              }}
            >
              {generatedImage
                ? t('actions.continue', { defaultValue: 'Continue' })
                : t('actions.skip', { defaultValue: 'Skip' })
              }
            </Button>
          </Box>
        </CardContent>
      </PromptCard>
      
      <PaywallUI 
        open={showPaywall}
        onClose={() => setShowPaywall(false)}
        childName={gameState.child?.name || 'Child'}
        mode="image"
        onCreditsGained={async () => {
          setShowPaywall(false);
          await createPersonalizedPortrait();
        }}
      />
      
      <Dialog open={showSkipConfirm} onClose={handleCancelSkip}>
        <DialogTitle>{skipConfirmTitleText}</DialogTitle>
        <DialogContent>
          <Typography>{skipConfirmMessageText}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCancelSkip}>{skipConfirmCancelText}</Button>
          <Button onClick={handleConfirmSkip} variant="contained">
            {skipConfirmConfirmText}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
};
