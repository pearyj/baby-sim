import { extractEndingSections } from '../utils/endingSections';
import { PendingPortraits } from './pendingPortraits';
import { API_CONFIG } from '../config/api';
import type { GameState } from '../types/game';
import logger from '../utils/logger';
import { performanceMonitor } from '../utils/performanceMonitor';
import type { SupportedLanguage } from '../utils/languageDetection';
import { makePromptGetter, getCurrentLanguage as getLangUtil } from './promptUtils';
import useGameStore from '../stores/useGameStore';
import { processAndStoreImage, saveImageUrl } from './imageStorageService';
import i18n from '../i18n';
import { usePaymentStore } from '../stores/usePaymentStore';
import { getOrCreateAnonymousId } from './paymentService';

// Import prompt files
import zhPrompts from '../i18n/prompts/zh.json';
import enPrompts from '../i18n/prompts/en.json';
import jaPrompts from '../i18n/prompts/ja.json';
import esPrompts from '../i18n/prompts/es.json';

// Security: Maximum length for custom art style to prevent jailbreaking (language-specific)
const getMaxCustomArtStyleLength = (language: SupportedLanguage): number => {
  return language === 'zh' ? 30 : 60; // 30 for Chinese, 60 for others
};

type PromptResources = {
  [key in SupportedLanguage]: unknown;
};

const promptResources: PromptResources = {
  zh: zhPrompts,
  en: enPrompts,
  ja: jaPrompts,
  es: esPrompts
};

// Image generation interfaces
export interface ImageGenerationOptions {
  /**
   * Optional free-form art style description supplied by the user (e.g., "Watercolor", "Oil painting", "赛博朋克").
   * When provided it will be appended to the prompt as "Style: {customArtStyle}.".
   */
  customArtStyle?: string;
  size?: '512x512' | '768x768' | '1024x1024' | '1920x640';
  quality?: 'standard' | 'hd';
}

export interface ImageGenerationResult {
  imageKind?: 'sample' | 'generated';
  success: boolean;
  imageUrl?: string;
  imageBase64?: string;
  error?: string;
  errorCode?: string;
  remainingCredits?: number;
}

/**
 * Get the current language from i18n with proper fallback
 */
const getCurrentLanguage = (): SupportedLanguage => getLangUtil();

/**
 * Get a prompt by key path with fallback to English then Chinese
 */
const getPrompt = makePromptGetter(promptResources);

/**
 * Helper function to get nested property by dot notation path
 */
// Note: prompt path resolution handled by promptUtils via makePromptGetter

/**
 * Validate and sanitize custom art style input
 */
const validateAndSanitizeCustomArtStyle = (customArtStyle?: string): string | undefined => {
  if (!customArtStyle) return undefined;
  
  // Trim whitespace
  const trimmed = customArtStyle.trim();
  
  // Check length limit
  const maxLength = getMaxCustomArtStyleLength(getCurrentLanguage());
  if (trimmed.length > maxLength) {
    logger.warn(`Custom art style too long (${trimmed.length} chars), truncating to ${maxLength}`);
    return trimmed.substring(0, maxLength);
  }
  
  // Basic sanitization - remove potentially dangerous characters
  const sanitized = trimmed.replace(/[<>{}]/g, '');
  
  if (sanitized.length === 0) {
    logger.warn('Custom art style is empty after sanitization');
    return undefined;
  }
  
  return sanitized;
};

const truncateOutcomeLocally = (outcome: string, targetLength: number): string => {
  const cleaned = outcome.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= targetLength) {
    return cleaned;
  }

  const truncated = cleaned.substring(0, targetLength - 3);
  const lastSpace = truncated.lastIndexOf(' ');

  if (lastSpace > targetLength * 0.7) {
    return truncated.substring(0, lastSpace) + '...';
  }

  return truncated + '...';
};

/**
 * Generate image prompt based on game state and ending summary
 */
const generateImagePrompt = async (
  gameState: GameState,
  endingSummary: string,
  options: ImageGenerationOptions = {}
): Promise<string> => {
  const { customArtStyle } = options;
  
  // Get current language from i18n
  const lang = getCurrentLanguage();
  
  // Extract key information from game state using i18n labels
  const childGender = gameState.child.gender === 'male' 
    ? getPrompt('image.genderLabels.childMale') 
    : getPrompt('image.genderLabels.childFemale');
  const parentGender = gameState.player.gender === 'male'
    ? getPrompt('image.genderLabels.parentMale')
    : gameState.player.gender === 'female'
      ? getPrompt('image.genderLabels.parentFemale')
      : getPrompt('image.genderLabels.parentNonBinary');
  
  // Analyze ending summary to extract relationship dynamic and child's status at 18
  const sections = extractEndingSections(endingSummary, getPrompt('ending.formatPrefix'));
  const relationshipDynamic = truncateOutcomeLocally(sections.parentEvaluation, lang === 'zh' || lang === 'ja' ? 150 : 250) || '';
  const childStatusAt18 = sections.childStatus;
  
  // Debug log the extracted sections
  logger.debug("🔍 Extracted relationship dynamic:", relationshipDynamic.substring(0, 100) + (relationshipDynamic.length > 100 ? "..." : ""));
  logger.debug("🔍 Extracted child status at 18:", childStatusAt18.substring(0, 100) + (childStatusAt18.length > 100 ? "..." : ""));
  
  // Extract first three sentences from AI generated text if provided

  
  
  // Get template from i18n (only future_vision template now)
  const template = getPrompt('image.templates.current_age_vision');
  
  // Validate and sanitize custom art style
  let resolvedArtStyle = validateAndSanitizeCustomArtStyle(customArtStyle);
  if (!resolvedArtStyle || resolvedArtStyle.length === 0) {
    resolvedArtStyle = getPrompt('image.defaultArtStyle');
  }
  
  // Build a richer child description using the ending-card field when available

  
  // Find the outcome for the current age from history
  const currentAge = gameState.child.age;
  const currentAgeHistory = gameState.history.find(h => h.age === currentAge) || gameState.history.find(h => h.age === currentAge - 1);
  const rawChildCurAgeDescription = currentAge >= 18 && childStatusAt18 ? childStatusAt18 : currentAgeHistory?.outcome || endingSummary;
  
  // Truncate extremely long descriptions to keep the prompt concise
  // English: 160 chars (more verbose), Chinese: 120 chars (more information-dense)
  const maxLength = currentAge >= 18 ? (lang === 'zh' || lang === 'ja' ? 220 : 350) : (lang === 'zh' || lang === 'ja' ? 120 : 180);
  
  const childCurAgeStatusForImage = truncateOutcomeLocally(rawChildCurAgeDescription, maxLength);

  const childHairColor = i18n.t(`game.${gameState.child.haircolor}`);
  const childRace = i18n.t(`game.${gameState.child.race}`);
  console.log("childRacechildRace", childRace)
  return (
    template
      .replace('{childGender}', childGender)
      .replace('{parentGender}', parentGender)
      .replace('{childAge}', (gameState.child.age).toString())
      .replace('{relationshipDynamic}', relationshipDynamic)
      .replace('{aiOutcome}', childCurAgeStatusForImage)
      .replace('{childHairColor}', childHairColor)
      .replace('{childRace}', childRace)
      .replace('{childEnv}', '') // Keep for backward compatibility with existing templates
      .replace('{childStatusforImage}', childCurAgeStatusForImage) // Keep for future_vision template compatibility
    + ` Depict the child at age ${gameState.child.age} and the parent at age ${gameState.player.age}, with age-appropriate faces and clothing. Keep this to a single present-day scene, not a collage of different ages. No readable text, lettering, or captions. Character: ${gameState.child.name}. ${gameState.child.age <= 3 ? `Early-life traits: ${gameState.childDescription.slice(0, 350)}.` : ''} ${relationshipDynamic ? `Parent-child relationship: ${relationshipDynamic}.` : ''} Art style: ${resolvedArtStyle}.`
  );
};

/**
 * Make image generation API request to Volcano Engine
 */
const makeImageGenerationRequest = async (
  prompt: string,
  options: ImageGenerationOptions = {},
  requestId: string = crypto.randomUUID(),
  wallet = { anonId: getOrCreateAnonymousId(), email: usePaymentStore.getState().email || undefined }
): Promise<ImageGenerationResult> => {
  const { size = '768x768', quality = 'standard' } = options;
  
  // Debug log when sending request to API
  logger.debug("🚀 Sending image generation request to API with prompt:", prompt.substring(0, 100) + "...");
  
  // Use serverless function
  try {
    const requestBody = {
      prompt,
      size,
      quality,
      provider: 'doubao',
      anonId: wallet.anonId,
      email: wallet.email,
      requestId
    };
    
    // Debug log the full request payload
    logger.debug("📤 API Request payload:", requestBody);
    
    const response = await fetch(API_CONFIG.SERVERLESS_API_URL.replace('/chat', '/image'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody), signal: AbortSignal.timeout(110_000),
    });

    if (!response.ok) {
      const errorText = await response.text();
      logger.error(`❌ Image Generation Serverless API Error:`, response.status, errorText);
      let errorCode = 'image_generation_failed';
      try { errorCode = JSON.parse(errorText).error || errorCode; } catch { /* Keep the generic message. */ }
      if (errorCode === 'no_credits') await usePaymentStore.getState().fetchCredits(undefined, true);
      return { success: false, errorCode,
        error: i18n.t(errorCode === 'no_credits' ? 'paywall.notEnoughCredits' : 'messages.imageGenerationFailed') };

    }

    const data = await response.json();
    if (!data.success || (typeof data.imageUrl !== 'string' && typeof data.imageBase64 !== 'string')) throw new Error('invalid_image_response');
    if (typeof data.remainingCredits === 'number' && getOrCreateAnonymousId() === wallet.anonId && (usePaymentStore.getState().email || undefined) === wallet.email) {
      usePaymentStore.getState().setCreditsFromServer(data.remainingCredits, wallet);
    }
    console.log('🌐 imageData API Response data:', data);
    console.log('🔗 imageData API returned imageUrl?', !!data.imageUrl);
    console.log('📸 imageData API returned imageBase64?', !!data.imageBase64);
    
    const result: ImageGenerationResult = {
      success: true, imageKind: 'generated', remainingCredits: data.remainingCredits,
      imageUrl: data.imageUrl,
      imageBase64: data.imageBase64
    };
    console.log('✅ imageData Final result from makeImageGenerationRequest:', result);
    
    return result;
  } catch (error) {
    logger.error(`❌ Exception in image generation API call:`, error);
    return {
      success: false,
      errorCode: 'network_error',
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    };
  }
};

/**
 * Compose the portrait brief from the player's 18-year history using local data
 * ONLY — no network calls, so a player who never pays never costs us anything.
 * The ending UI can prepare the brief without spending provider tokens.
 */
export const prepareEndingImagePrompt = async (
  gameState: GameState,
  endingSummary: string,
  options: ImageGenerationOptions = {}
): Promise<string> => {
  return generateImagePrompt(gameState, endingSummary, options);
};

/**
 * Main function to generate ending card image
 */
// Keep the same payload and ID after an uncertain network outcome, so Retry
// recovers a paid result instead of creating and charging for another image.
let pendingImageRequests: PendingPortraits;
try { pendingImageRequests = new PendingPortraits(localStorage); }
catch { pendingImageRequests = new PendingPortraits(); }

export const generateEndingImage = async (
  gameState: GameState,
  endingSummary: string,
  options: ImageGenerationOptions = {}
): Promise<ImageGenerationResult> => {
  logger.info("🎨 Starting image generation for ending card");

  return performanceMonitor.timeAsync('generateEndingImage', 'api', async () => {
    try {
      // Validate options first
      if (!validateImageGenerationOptions(options)) {
        logger.error("❌ Invalid image generation options provided");
        return {
          success: false,
          error: 'Invalid image generation options'
        };
      }

      const wallet = { anonId: getOrCreateAnonymousId(), email: usePaymentStore.getState().email || undefined };
      const kidId = usePaymentStore.getState().kidId;
      const identity = JSON.stringify({ wallet, kidId, language: getCurrentLanguage(),
        child: { name: gameState.child.name, gender: gameState.child.gender, age: gameState.child.age, haircolor: gameState.child.haircolor, race: gameState.child.race },
        parent: { gender: gameState.player.gender, age: gameState.player.age },
        playerDescription: gameState.playerDescription, childDescription: gameState.childDescription, endingSummary,
        options: { size: options.size || '768x768', quality: options.quality || 'standard', artStyle: options.customArtStyle?.trim() || '' } });
      const logicalKey = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
      let pending = pendingImageRequests.get(logicalKey);
      if (!pending) {
        pending = { prompt: await generateImagePrompt(gameState, endingSummary, options), requestId: crypto.randomUUID(), createdAt: Date.now() };
        pendingImageRequests.set(logicalKey, pending);
      }
      const { prompt, requestId } = pending;

      // Debug log the full prompt for debugging purposes
      logger.debugImagePrompt(prompt, options);
      
      // Regular info log with truncated prompt for normal logging
      logger.info("📝 Generated image prompt:", prompt.substring(0, 200) + "...");
      
      // Make the API request
      const result = await makeImageGenerationRequest(prompt, options, requestId, wallet);
      if (result.success || !['network_error', 'credits_unavailable', 'generation_in_progress'].includes(result.errorCode || '')) {
        pendingImageRequests.delete(logicalKey);
      }
      
      if (result.success && result.imageUrl) saveImageUrl(kidId || gameState.child.name, { age: gameState.child.age, imageUrl: result.imageUrl, uploadedAt: new Date().toISOString() });
      const stillSameGame = usePaymentStore.getState().kidId === kidId && useGameStore.getState().child?.name === gameState.child.name;
      if (result.success && stillSameGame) {
        logger.info("✅ Image generation successful");
        
        // Store the generated image using new image storage service
        if (result.imageBase64) {
          console.log('💾 imageGenerationService processing and storing image for age:', gameState.child.age);
          
          // 使用新的图片存储服务：上传到Supabase并存储URL
          const storageKidId = kidId || gameState.child.name || 'unknown';
          const storageResult = await processAndStoreImage(
            result.imageBase64,
            gameState.child.age,
            storageKidId
          );
          
          if (storageResult.success && storageResult.imageUrl) {
            const { addGeneratedImage } = useGameStore.getState();
            addGeneratedImage(gameState.child.age, {
              imageUrl: storageResult.imageUrl,
              // 保留base64用于立即显示，但不存储到localStorage
              imageBase64: result.imageBase64
            });
            console.log('✅ imageGenerationService image uploaded and URL stored successfully');
          } else {
            console.warn('⚠️ imageGenerationService: Failed to upload image, falling back to base64 storage');
            // 如果上传失败，仍然存储base64作为备选方案
            const { addGeneratedImage } = useGameStore.getState();
            addGeneratedImage(gameState.child.age, {
              imageBase64: result.imageBase64
            });
          }
        } else if (result.imageUrl) {
          useGameStore.getState().addGeneratedImage(gameState.child.age, { imageUrl: result.imageUrl });
        }
      } else {
        logger.error("❌ Image generation failed:", result.error);
      }
      
      return result;
    } catch (error) {
      logger.error('❌ Error in generateEndingImage:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  });
};

/**
 * Validate image generation options
 */
export const validateImageGenerationOptions = (options: ImageGenerationOptions): boolean => {
  const validSizes = ['512x512', '768x768', '1024x1024', '1920x640'];
  const validQualities = ['standard', 'hd'];
  
  if (options.size && !validSizes.includes(options.size)) {
    logger.warn('Invalid image size provided:', options.size);
    return false;
  }
  
  if (options.quality && !validQualities.includes(options.quality)) {
    logger.warn('Invalid image quality provided:', options.quality);
    return false;
  }
  
  // Validate custom art style
  if (options.customArtStyle) {
    const trimmed = options.customArtStyle.trim();
    
    // Check length limit
    const maxLength = getMaxCustomArtStyleLength(getCurrentLanguage());
    if (trimmed.length > maxLength) {
      logger.warn(`Custom art style too long (${trimmed.length} chars), exceeds limit of ${maxLength}`);
      return false;
    }
    
    // Check for potentially dangerous characters
    const dangerousChars = /[<>{}]/;
    if (dangerousChars.test(trimmed)) {
      logger.warn('Custom art style contains potentially dangerous characters');
      return false;
    }
  }
  
  return true;
};
