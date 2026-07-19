import React, { useEffect, useState, useRef } from 'react';
import {
  Card,
  CardContent,
  Button,
  Box,
  Typography,
  Fade,
  Zoom,
  LinearProgress,
} from '@mui/material';
import { styled } from '@mui/material/styles';
import { PlayArrow, Flag, Start, CameraAlt, Refresh, Replay } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { TextDisplay } from '../../components/ui/TextDisplay';
import { StreamingTextDisplay } from '../../components/ui/StreamingTextDisplay';
import { AgeImagePrompt } from '../../components/AgeImagePrompt';
import logger from '../../utils/logger';
import { logEvent } from '../../services/eventLogger';
import { usePaymentStore } from '../../stores/usePaymentStore';

interface FeedbackDisplayProps {
  feedback: string;
  onContinue: () => void;
  isEnding?: boolean;
  isFirstQuestion?: boolean;
  isLoadingFirstQuestion?: boolean;
  childName?: string;
  isStreaming?: boolean;
  streamingContent?: string;
  gameState?: {
    player: any;
    child: any;
    history: any[];
    playerDescription: string;
    childDescription: string;
    finance: number;
    marital: number;
    isSingleParent: boolean;
  };
  currentAge?: number;
}

const StyledCard = styled(Card)(({ theme }) => ({
  position: 'relative',
  background: theme.palette.background.paper,
  overflow: 'visible',
  '&::before': {
    content: '""',
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    background: `linear-gradient(90deg, ${theme.palette.success.main} 0%, ${theme.palette.info.main} 100%)`,
    borderRadius: '12px 12px 0 0',
  },
}));

const ContinueButton = styled(Button)(({ theme }) => ({
  borderRadius: theme.spacing(3),
  padding: theme.spacing(1.5, 4),
  fontSize: '1.125rem',
  fontWeight: 600,
  textTransform: 'none',
  minHeight: 56,
  transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
  '&:hover': {
    transform: 'translateY(-2px)',
  },
  '&:active': {
    transform: 'translateY(0)',
  },
}));

// Detect if feedback text is an error message (from failed API calls)
const isErrorFeedback = (text: string): boolean => {
  if (!text) return false;
  const errorPatterns = [
    'Failed to',
    'Error:',
    'error:',
    'Bad Request',
    'bad request',
    'technical issue',
    'SyntaxError',
    'Failed serverless',
    'Failed streaming',
    'Failed direct',
    '技术问题',
    '错误详情',
    '发生错误',
  ];
  return errorPatterns.some(pattern => text.includes(pattern));
};

export const FeedbackDisplay: React.FC<FeedbackDisplayProps> = ({
  feedback,
  onContinue,
  isEnding = false,
  isFirstQuestion = false,
  isLoadingFirstQuestion = false,
  childName = '',
  isStreaming = false,
  streamingContent = '',
  gameState,
  currentAge,
}) => {
  const { t } = useTranslation();
  const isError = isErrorFeedback(feedback);
  const [isVisible, setIsVisible] = useState(false);
  const [showAgeImagePrompt, setShowAgeImagePrompt] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const continueButtonRef = useRef<HTMLButtonElement>(null);
  const firstQuestionLoggedRef = useRef(false);
  
  // Animation effect when component mounts
  useEffect(() => {
    const timer = setTimeout(() => setIsVisible(true), 100);
    return () => clearTimeout(timer);
  }, []);
  
  // Fire a one-time "first_question_shown" event so we can measure the bounce funnel
  useEffect(() => {
    if (firstQuestionLoggedRef.current) return;
    if (!isFirstQuestion || !feedback || isLoadingFirstQuestion || isStreaming) return;
    const { anonId, kidId } = usePaymentStore.getState();
    if (!anonId || !kidId) return;
    firstQuestionLoggedRef.current = true;
    logEvent(anonId, kidId, 'first_question_shown', { childName });
  }, [isFirstQuestion, feedback, isLoadingFirstQuestion, isStreaming, childName]);

  // Auto scroll for the first-question feedback: scroll the CTA button into view
  // (not the top of the container). The intro text can be tall and pushes the
  // "Start Raising X" button below the fold on first render — many users bounce
  // without ever scrolling far enough to click it.
  useEffect(() => {
    if (isVisible && isFirstQuestion) {
      const timer = setTimeout(() => {
        const target = continueButtonRef.current ?? containerRef.current;
        target?.scrollIntoView({
          behavior: 'smooth',
          block: 'end',
          inline: 'nearest'
        });
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [isVisible, isFirstQuestion, isLoadingFirstQuestion, isStreaming]);
  
  // Scroll to top when streaming content begins
  useEffect(() => {
    if (isStreaming && streamingContent && containerRef.current) {
      const timer = setTimeout(() => {
        containerRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
          inline: 'nearest'
        });
      }, 100);
      
      return () => clearTimeout(timer);
    }
  }, [isStreaming, streamingContent]);
  
  // Determine button text and styling
  const buttonText = 
    isStreaming
      ? t('actions.generating')
      : isLoadingFirstQuestion && isFirstQuestion 
        ? t('actions.loading')
        : isEnding 
          ? t('actions.endGame')
          : isFirstQuestion && childName
            ? t('actions.startRaisingChild', { childName })
          : isFirstQuestion
            ? t('actions.startRaising')
            : t('actions.continue');

  const getButtonIcon = () => {
    if (isStreaming) return null;
    if (isLoadingFirstQuestion && isFirstQuestion) return null;
    if (isEnding) return <Flag sx={{ mr: 1 }} />;
    if (isFirstQuestion) return <Start sx={{ mr: 1 }} />;
    return <PlayArrow sx={{ mr: 1 }} />;
  };
  
  const handleContinue = () => {
    logger.debug("DEBUG: FeedbackDisplay handleContinue - TOP");
    logger.debug("Continue button clicked in FeedbackDisplay", {
      isEnding,
      isFirstQuestion,
      onContinueType: typeof onContinue,
      isFunction: typeof onContinue === 'function'
    });
    
    try {
      if (typeof onContinue === 'function') {
        onContinue();
      } else {
        logger.error("Error: onContinue is not a function", onContinue);
        setTimeout(() => {
          window.location.reload();
        }, 5000);
      }
    } catch (err) {
      logger.error("Error in handleContinue:", err);
      alert(t('messages.continueError'));
    }
  };
  
  useEffect(() => {
    if (feedback) {
      logger.debug('Feedback text updated:', feedback);
      logger.debug('Current streaming state:', { isStreaming, streamingContent });
    }
  }, [feedback, isStreaming, streamingContent]);
  
  return (
    <Box className="feedback-display" sx={{ width: '100%', marginLeft: { xs: 0, sm: '24px' }, px: { xs: 2, sm: 3 } }} ref={containerRef}>
      <Box sx={{ maxWidth: '48rem', mx: 'auto' }}>
        <Fade in={isVisible} timeout={500}>
          <StyledCard elevation={3} variant="glass">
            <CardContent sx={{ p: { xs: 3, sm: 4, md: 5 } }}>
              {isLoadingFirstQuestion && isFirstQuestion && (
                <Box sx={{ mb: 3 }}>
                  <LinearProgress 
                    color="primary" 
                    sx={{ 
                      borderRadius: 1,
                      height: 6,
                      backgroundColor: 'rgba(0,0,0,0.1)'
                    }} 
                  />
                </Box>
              )}
              
              <Box sx={{ mb: 3 }}>
                {isStreaming && streamingContent ? (
                  <StreamingTextDisplay
                    content={streamingContent}
                    isStreaming={isStreaming}
                    isComplete={!isStreaming}
                    showTypewriter={true}
                    placeholder={t('intro.generatingResult')}
                    onStreamingStart={() => {
                      // Scroll to the top of the new feedback block
                      setTimeout(() => {
                        containerRef.current?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'start',
                          inline: 'nearest'
                        });
                      }, 50);
                    }}
                    onStreamingComplete={() => {
                      // Force a re-render to show the static content when streaming completes
                      // This helps ensure proper transition from streaming to static display
                    }}
                  />
                ) : isError ? (
                  <Box sx={{ textAlign: 'center', py: 2 }}>
                    <Typography
                      variant="body1"
                      sx={{
                        color: 'error.main',
                        mb: 3,
                        fontSize: { xs: '0.95rem', sm: '1.05rem' },
                        lineHeight: 1.6,
                      }}
                    >
                      {feedback}
                    </Typography>
                    <Box sx={{ display: 'flex', gap: 2, justifyContent: 'center', flexWrap: 'wrap' }}>
                      <Button
                        variant="contained"
                        color="primary"
                        startIcon={<Replay />}
                        onClick={onContinue}
                        sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 600 }}
                      >
                        {t('messages.retry', { defaultValue: 'Retry' })}
                      </Button>
                      <Button
                        variant="outlined"
                        color="secondary"
                        startIcon={<Refresh />}
                        onClick={() => window.location.reload()}
                        sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 600 }}
                      >
                        {t('messages.refreshPage', { defaultValue: 'Refresh Page' })}
                      </Button>
                    </Box>
                  </Box>
                ) : (
                  <Typography
                    component="div"
                    sx={{
                      fontSize: { xs: '1rem', sm: '1.125rem' },
                      lineHeight: 1.8,
                      color: 'text.primary',
                      fontWeight: 400,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      '& .text-display p': {
                        marginBottom: '0.75em',
                      },
                    }}
                  >
                    <TextDisplay
                      text={feedback}
                      animated={false}
                      delay={200}
                      paragraphClassName=""
                    />
                  </Typography>
                )}
              </Box>
              
              <Zoom in={isVisible && !isError} timeout={700} style={{ transitionDelay: '300ms' }}>
                <Box>
                  {/* Show photo button alongside continue button when it's actions.continue and we have game state */}
                  {buttonText === t('actions.continue') && gameState && currentAge ? (
                    <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
                      <ContinueButton
                        fullWidth
                        variant="contained"
                        className='continue-button'
                        color={isEnding ? 'warning' : 'primary'}
                        onClick={handleContinue}
                        disabled={(isLoadingFirstQuestion && isFirstQuestion) || isStreaming}
                        sx={{
                          ...(isStreaming && {
                            backgroundColor: '#424242',
                            color: '#ffffff',
                            '&:hover': {
                              backgroundColor: '#424242',
                            },
                            '&.Mui-disabled': {
                              backgroundColor: '#424242',
                              color: '#ffffff',
                            },
                          }),
                          ...(isEnding && !isStreaming && {
                            background: 'linear-gradient(135deg, #6750A4 0%, #7D5260 100%)',
                            '&:hover': {
                              background: 'linear-gradient(135deg, #4F378B 0%, #633B48 100%)',
                            },
                          }),
                        }}
                        startIcon={getButtonIcon()}
                      >
                        {buttonText}
                      </ContinueButton>
                      
                      <Button
                        variant="outlined"
                        color="primary"
                        onClick={() => setShowAgeImagePrompt(true)}
                        disabled={(isLoadingFirstQuestion && isFirstQuestion) || isStreaming}
                        startIcon={<CameraAlt />}
                        sx={{
                          borderRadius: 3,
                          padding: '12px 24px',
                          fontSize: '1.125rem',
                          fontWeight: 600,
                          textTransform: 'none',
                          minHeight: 56,
                          minWidth: 140,
                          transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                          borderColor: '#8D6E63',
                          color: '#8D6E63',
                          '&:hover': {
                            borderColor: '#6D4C41',
                            backgroundColor: 'rgba(141, 110, 99, 0.04)',
                            transform: 'translateY(-2px)',
                          },
                          '&:active': {
                            transform: 'translateY(0)',
                          },
                        }}
                      >
                        {t('actions.takePhoto', { defaultValue: '拍照' })}
                      </Button>
                    </Box>
                  ) : (
                    <ContinueButton
                      ref={continueButtonRef}
                      fullWidth
                      variant="contained"
                      className='continue-button'
                      color={isEnding ? 'warning' : 'primary'}
                      onClick={handleContinue}
                      disabled={(isLoadingFirstQuestion && isFirstQuestion) || isStreaming}
                      sx={{
                        ...(isStreaming && {
                          backgroundColor: '#424242',
                          color: '#ffffff',
                          '&:hover': {
                            backgroundColor: '#424242',
                          },
                          '&.Mui-disabled': {
                            backgroundColor: '#424242',
                            color: '#ffffff',
                          },
                        }),
                        ...(isEnding && !isStreaming && {
                          background: 'linear-gradient(135deg, #6750A4 0%, #7D5260 100%)',
                          '&:hover': {
                            background: 'linear-gradient(135deg, #4F378B 0%, #633B48 100%)',
                          },
                        }),
                      }}
                      startIcon={getButtonIcon()}
                    >
                      {buttonText}
                    </ContinueButton>
                  )}
                </Box>
              </Zoom>
            </CardContent>
          </StyledCard>
        </Fade>
      </Box>
      
      {/* Age Image Prompt Modal */}
      {showAgeImagePrompt && gameState && currentAge && (
        <AgeImagePrompt
          gameState={{
            player: gameState.player,
            child: gameState.child,
            history: gameState.history,
            playerDescription: gameState.playerDescription,
            childDescription: gameState.childDescription,
            finance: gameState.finance,
            marital: gameState.marital,
            isSingleParent: gameState.isSingleParent,
            pendingChoice: null,
            currentQuestion: null,
            feedbackText: null,
            endingSummaryText: null
          }}
          currentAge={currentAge}
          onDismiss={() => setShowAgeImagePrompt(false)}
          onImageGenerated={(imageResult) => {
            // Handle image generation result if needed
            console.log('Image generated:', imageResult);
            setShowAgeImagePrompt(false);
          }}
        />
      )}
    </Box>
  );
};
