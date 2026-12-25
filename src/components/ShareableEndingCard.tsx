import React, { useEffect, useRef, useState } from 'react';
import {
  Card,
  CardContent,
  Typography,
  Box,
  Chip,
  IconButton,
  Tooltip,
  Snackbar,
  Alert,
} from '@mui/material';
import { styled } from '@mui/material/styles';
import { Download, Share, ContentCopy } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import { formatJourneyText } from '../utils/formatJourney';
import { track } from '@vercel/analytics';
import { AIImageGenerator } from './AIImageGenerator';
import { EndingEmailCapture } from './EndingEmailCapture';
// import { MultiAgeImageGenerator } from './MultiAgeImageGenerator';
import { PaywallGate } from './payment/PaywallGate';
import type { GameState } from '../types/game';
import type { ImageGenerationResult } from '../services/imageGenerationService';
import useGameStore from '../stores/useGameStore';

interface ShareableEndingCardProps {
  childName: string;
  endingSummaryText: string;
  playerDescription?: string;
  childDescription?: string;
  gameState?: GameState; // Optional: for AI image generation
}

// Utility function to remove story_style comments from display text
const cleanEndingSummaryForDisplay = (text: string): string => {
  return text.replace(/<!--\s*story_style:\s*[^>]*?-->/gi, '').trim();
};

const ShareableCard = styled(Card)(({ theme }) => ({
  background: `url('${window.location.origin}/endingbkgd.jpg')`,
  backgroundSize: 'cover',
  backgroundPosition: 'bottom center',
  backgroundRepeat: 'no-repeat',
  position: 'relative',
  maxWidth: '2000px', // Base width for mobile
  width: '100%',
  margin: '0 auto',
  color: '#5D4037',
  [theme.breakpoints.up('sm')]: {
    maxWidth: '600px', // Original width on larger screens
  },
  '& .MuiTypography-root:not(.MuiChip-label)': {
    color: '#5D4037',
  },
  '& .MuiChip-root': {
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
  },
  // Adjust text container width based on language
  '& .MuiCardContent-root': {
    '& > div': {
      maxWidth: '100%',
      wordBreak: 'normal',
      overflowWrap: 'anywhere',
    },
    '& p': {
      maxWidth: '100%',
      wordBreak: 'normal',
      overflowWrap: 'anywhere',
    }
  }
}));

const ActionButtonsContainer = styled(Box)(({ theme }) => ({
  position: 'absolute',
  top: theme.spacing(2),
  right: theme.spacing(2),
  display: 'flex',
  gap: theme.spacing(1),
  zIndex: 10,
}));

const ActionButton = styled(IconButton)(() => ({
  backgroundColor: 'rgba(255, 255, 255, 0.9)',
  backdropFilter: 'blur(10px)',
  '&:hover': {
    backgroundColor: 'rgba(255, 255, 255, 1)',
    transform: 'scale(1.1)',
  },
  transition: 'all 0.2s ease-in-out',
}));

const PromotionText = styled(Typography)(({ theme }) => ({
  textAlign: 'center',
  marginTop: theme.spacing(3),
  padding: theme.spacing(2),
  backgroundColor: 'rgba(255, 255, 255, 0.5)',
  borderRadius: theme.spacing(1),
  fontWeight: 600,
  fontSize: '1.1rem',
  color: '#5D4037',
  border: `2px solid rgba(139, 69, 19, 0.6)`,
  backdropFilter: 'blur(10px)',
}));

export const ShareableEndingCard: React.FC<ShareableEndingCardProps> = ({
  childName,
  endingSummaryText,
  playerDescription,
  childDescription,
  gameState,
}) => {
  const { t } = useTranslation();
  const cardRef = useRef<HTMLDivElement>(null);
  const exporting = useRef(false);
  // Players arrive scrolled to the last choice; show them the finale from its title.
  useEffect(() => {
    const card = cardRef.current;
    const headerSpace = 72; // The fixed header would otherwise cover the title.
    if (card) window.scrollTo({ top: card.getBoundingClientRect().top + window.scrollY - headerSpace, behavior: 'instant' });
  }, []);
  const [generatedImageResult, setGeneratedImageResult] = useState<ImageGenerationResult | null>(() => {
    const state = useGameStore.getState();
    const image = state.child?.name === childName ? [...state.generatedImages].reverse().find(image => image.age === 18 && image.imageUrl) : undefined;
    return image ? { success: true, imageUrl: image.imageUrl, imageKind: 'generated' } : null;
  });
  const multiAgeImages: { [age: number]: ImageGenerationResult } = {};
  const [snackbar, setSnackbar] = useState<{
    open: boolean;
    message: string;
    severity: 'success' | 'error';
  }>({
    open: false,
    message: '',
    severity: 'success',
  });

  const handleDownload = async () => {
    const card = cardRef.current;
    if (!card || exporting.current) return;
    exporting.current = true;
    try {
      setSnackbar({ open: true, message: t('messages.downloadingImage'), severity: 'success' });
      const { default: html2canvas } = await import('html2canvas');
      const exportWidth = 1080;
      const scale = Math.min(2, Math.sqrt(12_000_000 / (exportWidth * Math.max(card.offsetHeight, 1))));
      const canvas = await html2canvas(card, {
        backgroundColor: null, scale, useCORS: true, allowTaint: false,
        foreignObjectRendering: false, logging: false,
        width: exportWidth, windowWidth: 1200,
        onclone: clonedDoc => {
          // Change only the screenshot's document. The live card stays usable
          // during export and after download/network/canvas failures.
          const clonedCard = clonedDoc.querySelector<HTMLElement>('[data-card-ref]');
          if (!clonedCard) return;
          clonedCard.style.width = `${exportWidth}px`;
          clonedCard.style.maxWidth = `${exportWidth}px`;
          clonedCard.style.backgroundImage = `url('${window.location.origin}/endingbkgd.jpg')`;
          clonedCard.querySelectorAll<HTMLElement>('[data-action-buttons], .hide-in-export').forEach(element => { element.style.display = 'none'; });
          clonedCard.querySelectorAll<HTMLElement>('.show-in-export-only').forEach(element => { element.style.display = 'block'; });
        },
      });
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('image_encoding_failed')), 'image/png'));
      const { saveAs } = await import('file-saver');
      saveAs(blob, `${childName}-parenting-journey-${Date.now()}.png`);
      track('Ending Image Saved');
      setSnackbar({ open: true, message: t('messages.downloadComplete'), severity: 'success' });
    } catch (error) {
      console.error('Error downloading image:', error);
      setSnackbar({ open: true, message: t('messages.downloadError'), severity: 'error' });
    } finally { exporting.current = false; }
  };

  const handleShare = async () => {
    // Clean the ending summary for sharing (remove markdown)
    const cleanedSummary = cleanEndingSummaryForDisplay(endingSummaryText || '');
    const shareText = `${cleanedSummary}\n\n${t('share.text', { childName })}`;

    // If we have a generated ending image, share a per-story rich-preview URL
    // (api/share.ts returns HTML with OG:image = the child's generated image).
    // Falls back to the plain homepage URL when no image is available.
    let shareUrl = 'https://babysim.fun/?utm_source=share&utm_medium=ending_card';
    const endingImageUrl = generatedImageResult?.imageUrl;
    if (endingImageUrl && /^https:\/\/[^/]+\.supabase\.co\//.test(endingImageUrl)) {
      const params = new URLSearchParams({
        img: endingImageUrl,
        name: childName || '',
        lang: (typeof navigator !== 'undefined' && navigator.language?.slice(0, 2)) || 'en',
      });
      shareUrl = `https://babysim.fun/api/share?${params.toString()}`;
    }

    if (navigator.share) {
      try {
        await navigator.share({
          title: t('share.title', { childName }),
          text: shareText,
          url: shareUrl, // Provide explicit URL to enable rich preview
        });
        track('Ending Shared');
      } catch (error) {
        console.error('Error sharing:', error);
      }
    } else {
      // Fallback: copy URL to clipboard
      try {
        await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
        track('Ending Share Copied');
        setSnackbar({
          open: true,
          message: t('share.linkCopied'),
          severity: 'success',
        });
      } catch (error) {
        console.error('Error copying to clipboard:', error);
      }
    }
  };

  // ───────────────────────────────────────────
  // COPY JOURNEY TEXT HANDLER
  // ───────────────────────────────────────────
  const handleCopy = async () => {
    try {
      if (!gameState) {
        throw new Error('No game state found')
      }
      const text = formatJourneyText(
        gameState.history || [],
        endingSummaryText,
        t,
        {
          playerDescription: playerDescription,
          childDescription: childDescription,
          childName: childName,
        }
      )
      await navigator.clipboard.writeText(text)
      setSnackbar({
        open: true,
        message: t('messages.copySuccess'),
        severity: 'success',
      })
    } catch (error) {
      console.error('Error copying journey text:', error)
      setSnackbar({
        open: true,
        message: t('messages.copyError'),
        severity: 'error',
      })
    }
  }

  const handleCloseSnackbar = () => {
    setSnackbar({ ...snackbar, open: false });
  };

  const handleImageGenerated = (imageResult: ImageGenerationResult) => {
    if (imageResult.success) {
      setGeneratedImageResult(imageResult);
      setSnackbar({
        open: true,
        message: t('messages.imageGenerated'),
        severity: 'success',
      });

      // The API already stored this portrait. Re-uploading its URL here would
      // duplicate the image and charge storage/egress a second time.

    }
  };

  // const handleMultiAgeImagesGenerated = (images: { [age: number]: ImageGenerationResult }) => {
  //   setMultiAgeImages(images);
  //   const successCount = Object.values(images).filter(img => img.success).length;
  //   setSnackbar({
  //     open: true,
  //     message: t('messages.multiAgeImagesGenerated', {
  //       count: successCount,
  //       defaultValue: `Generated ${successCount} images successfully!`
  //     }),
  //     severity: 'success',
  //   });
  // };

  return (
    <>
      <ShareableCard ref={cardRef} elevation={3} data-card-ref="true">
        <ActionButtonsContainer data-action-buttons>
          <Tooltip title="Download as Image">
            <ActionButton onClick={handleDownload} size="small">
              <Download />
            </ActionButton>
          </Tooltip>
          <Tooltip title={t('actions.copyJourney')}>
            <ActionButton onClick={handleCopy} size="small">
              <ContentCopy />
            </ActionButton>
          </Tooltip>
          <Tooltip title="Share">
            <ActionButton onClick={handleShare} size="small">
              <Share />
            </ActionButton>
          </Tooltip>
        </ActionButtonsContainer>

        <CardContent sx={{ p: 4, pt: { xs: 8, sm: 4 } }}>
          <Typography variant="h4" sx={{ 
            textAlign: 'center', 
            mb: 3, 
            fontWeight: 600,
            color: '#5D4037',
            textShadow: '0px 2px 4px rgba(255, 255, 255, 0.8)',
          }}>
            {t('messages.childJourneyTitle', { childName })}
          </Typography>
          
          <Box sx={{ textAlign: 'center', mb: 3 }} className="hide-in-export">
            <Chip 
              label={t('messages.childGrownUp', { childName })}
              color="primary"
              variant="outlined"
              sx={{ fontSize: '1rem', height: 'auto', py: 0.5, '& .MuiChip-label': { whiteSpace: 'normal' } }}
            />
          </Box>
          
          {/* Generated AI Image - Show in both view and export if available */}
          {generatedImageResult && generatedImageResult.success && (
            <Box sx={{ 
              mb: 4, 
              textAlign: 'center',
              p: 2,
              backgroundColor: 'rgba(255, 255, 255, 0.3)', 
              borderRadius: 2, 
              backdropFilter: 'blur(10px)',
            }}>
              <Box sx={{
                display: 'inline-block',
                maxWidth: '100%',
                borderRadius: '8px',
                overflow: 'hidden',
                boxShadow: '0 4px 20px rgba(0, 0, 0, 0.1)',
              }}>
                <img 
                  src={generatedImageResult.imageUrl || (generatedImageResult.imageBase64 ? `data:image/png;base64,${generatedImageResult.imageBase64}` : '')}
                  alt={`AI generated image for ${childName}'s parenting journey`}
                  style={{
                    display: 'block',
                    width: 'auto',
                    height: 'auto',
                    maxWidth: '100%',
                    maxHeight: '400px',
                  }}
                />
              </Box>
              
              {/* Helper text for downloading - only show on website, not in export */}
              <Typography 
                variant="caption" 
                className="hide-in-export"
                sx={{ 
                  display: 'block',
                  mt: 1,
                  color: '#8D6E63',
                  fontSize: '0.75rem',
                  fontStyle: 'italic',
                  opacity: 0.8
                }}
              >
                {t('messages.imageDownloadHelper')}
              </Typography>
            </Box>
          )}

          {/* Multi-Age Image Generator with Paywall wrapper */}
          {/* {gameState && Object.keys(multiAgeImages).length === 0 && !generatedImageResult && (
            <PaywallGate childName={childName} onCreditConsumed={() => {  }}>
              <MultiAgeImageGenerator
                gameState={gameState}
                endingSummary={endingSummaryText}
                onImagesGenerated={handleMultiAgeImagesGenerated}
                className="hide-in-export"
              />
            </PaywallGate>
          )} */}

          {/* Single Age Image Generator (fallback option) */}
          {gameState && Object.keys(multiAgeImages).length === 0 && !generatedImageResult && (
            <PaywallGate childName={childName} onCreditConsumed={() => { /* optional: could show message */ }}>
              <AIImageGenerator
                gameState={gameState}
                endingSummary={endingSummaryText}
                onImageGenerated={handleImageGenerated}
                className="hide-in-export"
              />
            </PaywallGate>
          )}

          <Box sx={{ 
            mb: 4, 
            p: 3, 
            backgroundColor: 'rgba(255, 255, 255, 0.5)', 
            borderRadius: 2, 
            backdropFilter: 'blur(10px)',
            '& *': {
              color: '#5D4037 !important',
              textAlign: 'left !important',
            },
            '& h1, & h2, & h3, & h4, & h5, & h6': {
              color: '#5D4037 !important',
              marginTop: '1rem',
              marginBottom: '0.5rem',
              textAlign: 'left !important',
            },
            '& p': {
              color: '#5D4037 !important',
              marginBottom: '1rem',
              textAlign: 'left !important',
            },
            '& strong': {
              color: '#3E2723 !important',
              fontWeight: 'bold',
            },
            '& em': {
              color: '#5D4037 !important',
              fontStyle: 'italic',
            },
          }}>
            <Typography variant="body1" component="div" sx={{ lineHeight: 1.7, color: '#5D4037', textAlign: 'left' }}>
              <ReactMarkdown>{cleanEndingSummaryForDisplay(endingSummaryText || t('messages.endingComplete'))}</ReactMarkdown>
            </Typography>
          </Box>

          {/* Background Information */}
          {(playerDescription || childDescription) && (
            <Box sx={{ mb: 4, p: 3, backgroundColor: 'rgba(255, 255, 255, 0.5)', borderRadius: 2, backdropFilter: 'blur(10px)' }}>
              <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 700 }}>{t('messages.familyBeginning')}</Typography>
              {playerDescription && (
                <Box sx={{ mb: 2 }}>
                  <Typography variant="body1" sx={{ 
                    lineHeight: 1.7,
                    color: '#5D4037',
                    textAlign: 'left'
                  }}>
                    {playerDescription}
                  </Typography>
                </Box>
              )}
              
              {childDescription && (
                <Box>
                  <Typography variant="body1" sx={{ 
                    lineHeight: 1.7,
                    color: '#5D4037',
                    textAlign: 'left'
                  }}>
                    {childDescription}
                  </Typography>
                </Box>
              )}
            </Box>
          )}
          
          {/* Optional sign-up for news about new scenarios */}
          <EndingEmailCapture />

          <PromotionText className="show-in-export-only" sx={{ display: 'none' }}>
            {t('messages.sharePromotionText')}
          </PromotionText>

          {/* Bottom share prompt & action buttons (hidden in export) */}
          <Box className="hide-in-export" sx={{ mt: 4, textAlign: 'center' }}>
            <Typography variant="subtitle1" sx={{ 
              mb: 2, 
              fontWeight: 600, 
              color: 'white !important',
            }}>
              {t('messages.sharePrompt')}
            </Typography>
            <Box sx={{ display: 'flex', justifyContent: 'center', gap: 2 }}>
              <Tooltip title={t('actions.copyJourney')}>
                <ActionButton onClick={handleCopy} size="medium">
                  <ContentCopy />
                </ActionButton>
              </Tooltip>
              <Tooltip title="Download as Image">
                <ActionButton onClick={handleDownload} size="medium">
                  <Download />
                </ActionButton>
              </Tooltip>
              <Tooltip title="Share">
                <ActionButton onClick={handleShare} size="medium">
                  <Share />
                </ActionButton>
              </Tooltip>
            </Box>
          </Box>
        </CardContent>
      </ShareableCard>

      <Snackbar
        open={snackbar.open}
        autoHideDuration={3000}
        onClose={handleCloseSnackbar}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert onClose={handleCloseSnackbar} severity={snackbar.severity}>
          {snackbar.message}
        </Alert>
      </Snackbar>
    </>
  );
};