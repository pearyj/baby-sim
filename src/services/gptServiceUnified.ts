import { prepareChatMessages } from '../../shared/chatMessages';
import { paidChatRecovery } from './paidChatRecovery';
import { withGenerationRetry } from './generationRetry';
import { normalizeInitialResponse, normalizeOutcomeResponse } from '../utils/normalizeGameResponse';
import { gameRequestSignal } from './gameRequests';
import { parseGameJson } from '../../shared/gameJson';
import { API_CONFIG } from '../config/api';
import { normalizeQuestion } from '../utils/normalizeQuestion';
import i18n from '../i18n';
import { throttledFetch } from '../utils/throttledFetch';
import type { Question, GameState } from '../types/game';
import logger from '../utils/logger';
import { performanceMonitor } from '../utils/performanceMonitor';
import { makeStreamingJSONRequest } from './streamingService';
import { getOrCreateAnonymousId } from './paymentService';
import { usePaymentStore } from '../stores/usePaymentStore';
import {
  generateSystemPrompt as generateSystemPromptI18n,
  type GameStyle,
  setActiveGameStyle,
  generateQuestionPrompt as generateQuestionPromptI18n,
  generateOutcomeAndNextQuestionPrompt as generateOutcomeAndNextQuestionPromptI18n,
  generateInitialStatePrompt as generateInitialStatePromptI18n,
  generateEndingPrompt as generateEndingPromptI18n,
  generateRecentHistoryContext as generateRecentHistoryContextI18n,
  generateEndingHistoryContext as generateEndingHistoryContextI18n,
  generateOutcomeUserLines as generateOutcomeUserLinesI18n,
  getGpt5UltraGuardrails as getGpt5UltraGuardrailsI18n,
  formatEndingResult
} from './promptService';

// Shared interfaces
export interface ModelProvider {
  name: string;
  apiUrl: string;
  apiKey: string;
  model: string;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface OpenAIResponse {
  choices: Array<{
    message: {
      content: string;
      role?: string;
    };
    index: number;
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  id?: string;
  model?: string;
  created?: number;
}

interface TokenUsageStats {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  apiCalls: number;
  estimatedCost: number;
}

// Global token usage tracking
let globalTokenUsage: TokenUsageStats = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  apiCalls: 0,
  estimatedCost: 0
};

// Provider management functions
export const getActiveProvider = (): ModelProvider => {
  const provider = API_CONFIG.ACTIVE_PROVIDER;
  return getProviderByKey(provider);
};

export const getProviderByKey = (
  key: 'openai' | 'deepseek' | 'volcengine' | 'gemini-flash' | 'gemini-pro' | 'gpt5'
): ModelProvider => {
  // Helper to read provider keys from Vite env ─ only needed for DIRECT_API_MODE=true.
  const env = import.meta.env;
  const geminiApiUrl = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  const geminiApiKey = env.VITE_GEMINI_API_KEY || env.GEMINI_API_KEY || '';

  const providers: Record<string, ModelProvider> = {
    openai: {
      name: 'openai',
      apiUrl: 'https://api.openai.com/v1/chat/completions',
      apiKey: env.VITE_OPENAI_API_KEY || '',
      model: 'gpt-4o-mini',
    },
    deepseek: {
      name: 'deepseek',
      apiUrl: 'https://api.deepseek.com/v1/chat/completions',
      apiKey: env.VITE_DEEPSEEK_API_KEY || '',
      model: 'deepseek-chat',
    },
    volcengine: {
      name: 'volcengine',
      apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
      apiKey: env.VITE_VOLCENGINE_LLM_API_KEY || '',
      model: import.meta.env.VITE_VOLCENGINE_CHAT_MODEL || 'doubao-seed-character-260628',
    },
    'gemini-flash': {
      name: 'gemini',
      apiUrl: geminiApiUrl,
      apiKey: geminiApiKey,
      model: 'gemini-2.5-flash',
    },
    // Legacy key retained for stored games; premium now uses the Ark allowance.
    'gemini-pro': {
      name: 'volcengine',
      apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
      apiKey: env.VITE_VOLCENGINE_LLM_API_KEY || '',
      model: 'doubao-seed-2-1-pro-260915',
    }
  };

  if (key === 'gpt5') {
    logger.info('🔁 Legacy provider key "gpt5" detected, redirecting to Doubao Seed 2.1 Pro');
    return providers['gemini-pro'];
  }

  return providers[key] || providers.volcengine;
};

// Development-only: expose a helper to print current model and masked key prefix
export const debugPrintActiveModel = (): void => {
  try {
    if (!import.meta.env.DEV) return;
    const provider = getActiveProvider();
    // Only reveal key prefix when DIRECT_API_MODE is enabled (key is in browser env)
    const showKey = API_CONFIG.DIRECT_API_MODE;
    const keyPrefix = showKey && provider.apiKey ? `${provider.apiKey.slice(0, 6)}...` : '(hidden)';
    // eslint-disable-next-line no-console
    console.log(
      `🤖 Active provider: ${provider.name} | model: ${provider.model} | key: ${keyPrefix} | direct=${API_CONFIG.DIRECT_API_MODE}`
    );
  } catch (_) {
    // ignore
  }
};

export const switchProvider = (): ModelProvider => {
  const providers = ['openai', 'gemini-pro', 'gemini-flash', 'deepseek', 'volcengine'] as const;
  const currentIndex = providers.indexOf(API_CONFIG.ACTIVE_PROVIDER as any);
  const nextIndex = (currentIndex + 1) % providers.length;
  
  API_CONFIG.ACTIVE_PROVIDER = providers[nextIndex];
  logger.info(`🔄 Switched to ${API_CONFIG.ACTIVE_PROVIDER} model provider`);
  try {
    window.dispatchEvent(new CustomEvent('model-provider-changed'));
  } catch (_) {}
  return getActiveProvider();
};

export const getCurrentModel = (): string => {
  const provider = getActiveProvider();
  return `${provider.name} - ${provider.model}`;
};

// Token usage management
export const getTokenUsageStats = (): TokenUsageStats => {
  return { ...globalTokenUsage };
};

export const resetTokenUsageStats = (): void => {
  globalTokenUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    apiCalls: 0,
    estimatedCost: 0
  };
  logger.info('🔄 Token usage statistics have been reset');
};

// ─────────────────────────────────────────────────────────────
// Game Style Handling
// ─────────────────────────────────────────────────────────────

// Local persistence helpers (scoped here to avoid cross-module coupling)
const GAME_STYLE_STORAGE_KEY = 'childSimGameStyle';
const PROVIDER_OVERRIDE_STORAGE_KEY = 'childSimProvider'; // allowed: 'volcengine' | 'gemini-flash'
const isLocalStorageAvailableForStyle = (): boolean => {
  try {
    const testKey = '__styleLocalStorageTest__';
    localStorage.setItem(testKey, testKey);
    localStorage.removeItem(testKey);
    return true;
  } catch (_) {
    return false;
  }
};

const readPersistedGameStyle = (): GameStyle | null => {
  if (!isLocalStorageAvailableForStyle()) return null;
  try {
    const raw = localStorage.getItem(GAME_STYLE_STORAGE_KEY);
    if (raw === 'realistic' || raw === 'fantasy' || raw === 'cool' || raw === 'ultra') {
      return raw as GameStyle;
    }
    return null;
  } catch (_) {
    return null;
  }
};

const writePersistedGameStyle = (style: GameStyle): void => {
  if (!isLocalStorageAvailableForStyle()) return;
  try {
    localStorage.setItem(GAME_STYLE_STORAGE_KEY, style);
  } catch (_) {
    // ignore persistence failures
  }
};

type ProviderOverrideKey = 'volcengine' | 'gemini-flash' | null;

const readPersistedProviderOverride = (): ProviderOverrideKey => {
  if (!isLocalStorageAvailableForStyle()) return null;
  try {
    const raw = localStorage.getItem(PROVIDER_OVERRIDE_STORAGE_KEY);
    if (raw === 'volcengine' || raw === 'gemini-flash') return raw;
    if (raw === 'deepseek') return 'volcengine'; // legacy alias
    if (raw === 'gpt5') return null; // legacy premium override not allowed anymore
    return null;
  } catch (_) {
    return null;
  }
};

const writePersistedProviderOverride = (key: ProviderOverrideKey): void => {
  if (!isLocalStorageAvailableForStyle()) return;
  try {
    if (!key) localStorage.removeItem(PROVIDER_OVERRIDE_STORAGE_KEY);
    else localStorage.setItem(PROVIDER_OVERRIDE_STORAGE_KEY, key);
  } catch (_) {
    // ignore
  }
};

// Prefer persisted style if available, otherwise default to realistic for all languages
const persistedStyle = readPersistedGameStyle();
let activeGameStyle: GameStyle = persistedStyle ?? 'realistic';
let providerOverride: ProviderOverrideKey = readPersistedProviderOverride();
// Keep promptService in sync with the resolved style at startup
setActiveGameStyle(activeGameStyle);
// Initialize provider by style. If ultra, ignore persisted overrides and lock to premium Gemini
if (activeGameStyle === 'ultra') {
  (API_CONFIG as any).ACTIVE_PROVIDER = 'gemini-pro';
  providerOverride = null; // lock mode: overrides disabled in ultra
} else if (providerOverride) {
  (API_CONFIG as any).ACTIVE_PROVIDER = providerOverride;
} else {
  // Default to Volcengine DeepSeek variant in non-ultra mode
  (API_CONFIG as any).ACTIVE_PROVIDER = 'volcengine';
}
try {
  window.dispatchEvent(new CustomEvent('model-provider-changed'));
  window.dispatchEvent(new CustomEvent('game-style-changed', { detail: { style: activeGameStyle } }));
} catch (_) {}
// Store current special requirements to ensure they are passed to every system prompt
let currentSpecialRequirements: string | undefined = undefined;

export const setSpecialRequirements = (requirements?: string) => {
  currentSpecialRequirements = requirements?.trim() || undefined;
  if (currentSpecialRequirements) {
    logger.info(`📌 Stored special requirements for prompts: ${currentSpecialRequirements}`);
  } else {
    logger.info('📌 Cleared special requirements for prompts');
  }
};

// ──────────────────────────────────────────────────────────────────────────────
// |                    INITIAL STATE NORMALIZATION HELPERS                      |
// ──────────────────────────────────────────────────────────────────────────────

const KNOWN_HAIR_COLORS = new Set(['black', 'light', 'darkcurly', 'blonde', 'curlyligh']);

const HAIR_COLOR_MAP: Record<string, string> = {
  black: 'black',
  'black hair': 'black',
  '黑发': 'black',
  '黑色': 'black',
  '乌黑': 'black',
  '乌黑头发': 'black',
  '深色': 'black',
  'dark': 'black',
  'dark hair': 'black',
  'dark-haired': 'black',
  'jet black': 'black',
  '深色头发': 'black',
  'dark curly': 'darkcurly',
  'dark curls': 'darkcurly',
  'curly hair': 'darkcurly',
  '卷发': 'darkcurly',
  '卷曲的头发': 'darkcurly',
  '卷曲的黑发': 'darkcurly',
  '自然卷': 'darkcurly',
  'blonde': 'blonde',
  'blond': 'blonde',
  'blonde hair': 'blonde',
  '金发': 'blonde',
  '金色': 'blonde',
  '金色头发': 'blonde',
  'light': 'light',
  'light hair': 'light',
  '浅色': 'light',
  '浅色头发': 'light',
  '浅发': 'light',
  '浅棕': 'light',
  '棕色': 'light',
  '棕发': 'light',
  brown: 'light',
  'brown hair': 'light',
  'auburn': 'light',
  'auburn hair': 'light',
  'red hair': 'light',
  'ginger': 'light',
  '浅金': 'light',
  'ash blonde': 'light',
  'strawberry blonde': 'light',
  'light brown': 'light',
  'bronze': 'light',
  'caramel': 'light',
  '浅色卷发': 'curlyligh',
  'curly light': 'curlyligh',
  'soft curls': 'curlyligh',
  '金色卷发': 'curlyligh',
};

const HAIR_COLOR_KEYWORDS: Array<{ key: string; keywords: string[] }> = [
  { key: 'blonde', keywords: ['blonde', 'blond', '金发', '金色'] },
  { key: 'curlyligh', keywords: ['curly light', '浅色卷发', '金色卷发', '浅卷发'] },
  { key: 'darkcurly', keywords: ['dark curly', 'curly hair', '卷发', '自然卷', '螺旋卷'] },
  { key: 'light', keywords: ['light hair', '浅色', '浅发', 'fair hair', 'fair-haired', '浅棕'] },
  { key: 'black', keywords: ['black hair', '乌黑', '黑发', '深色头发', 'jet black'] },
];

const KNOWN_RACES = new Set(['whitePeople', 'asianPeople', 'blackPeople', 'LatinPeople']);

const RACE_MAP: Record<string, string> = {
  white: 'whitePeople',
  'white people': 'whitePeople',
  caucasian: 'whitePeople',
  european: 'whitePeople',
  '白人': 'whitePeople',
  '高加索': 'whitePeople',
  '高加索人': 'whitePeople',
  asian: 'asianPeople',
  'asian people': 'asianPeople',
  chinese: 'asianPeople',
  japanese: 'asianPeople',
  korean: 'asianPeople',
  'asian-american': 'asianPeople',
  '亚洲人': 'asianPeople',
  '汉族': 'asianPeople',
  '黄种人': 'asianPeople',
  black: 'blackPeople',
  'black people': 'blackPeople',
  african: 'blackPeople',
  afro: 'blackPeople',
  '非洲人': 'blackPeople',
  '黑人': 'blackPeople',
  latin: 'LatinPeople',
  latino: 'LatinPeople',
  latina: 'LatinPeople',
  hispanic: 'LatinPeople',
  '拉丁裔': 'LatinPeople',
  '拉丁人': 'LatinPeople',
  '拉美裔': 'LatinPeople',
  '拉美人': 'LatinPeople',
  '拉丁': 'LatinPeople',
  mixed: 'LatinPeople',
  'mixed race': 'LatinPeople',
  'mixed heritage': 'LatinPeople',
  biracial: 'LatinPeople',
  '混血': 'LatinPeople',
  '混血儿': 'LatinPeople',
};

const RACE_KEYWORDS: Array<{ key: string; keywords: string[] }> = [
  { key: 'whitePeople', keywords: ['caucasian', 'white', '欧洲人', '白人'] },
  { key: 'asianPeople', keywords: ['asian', '亚洲', '汉族', '东亚', '华裔', '日裔', '韩裔'] },
  { key: 'blackPeople', keywords: ['african', '黑人', '非洲裔', 'black'] },
  { key: 'LatinPeople', keywords: ['latin', 'latino', 'latina', '拉丁', 'hispanic', '墨西哥裔', '南美裔'] },
];

const DEFAULT_HAIR_COLOR_BY_LANG: Record<string, string> = {
  zh: 'black',
  ja: 'black',
  es: 'light',
  en: 'light',
};

const DEFAULT_RACE_BY_LANG: Record<string, string> = {
  zh: 'asianPeople',
  ja: 'asianPeople',
  es: 'LatinPeople',
  en: 'whitePeople',
};

const normalizeHairColor = (input?: string, contextTexts: Array<string | undefined> = []): string => {
  const normalizedInput = (() => {
    if (!input) return undefined;
    const trimmed = input.trim();
    if (!trimmed) return undefined;
    const lower = trimmed.toLowerCase();
    if (KNOWN_HAIR_COLORS.has(lower)) return lower;
    if (HAIR_COLOR_MAP[lower]) return HAIR_COLOR_MAP[lower];
    if (HAIR_COLOR_MAP[trimmed]) return HAIR_COLOR_MAP[trimmed];
    const compact = lower.replace(/\s+/g, '');
    if (KNOWN_HAIR_COLORS.has(compact)) return compact;
    if (HAIR_COLOR_MAP[compact]) return HAIR_COLOR_MAP[compact];
    return undefined;
  })();

  if (normalizedInput) return normalizedInput;

  const context = contextTexts.filter(Boolean).join(' ').toLowerCase();
  for (const { key, keywords } of HAIR_COLOR_KEYWORDS) {
    if (keywords.some(keyword => context.includes(keyword.toLowerCase()))) {
      return key;
    }
  }

  const lang = i18n.language?.split('-')[0] || 'zh';
  return DEFAULT_HAIR_COLOR_BY_LANG[lang] || 'black';
};

const normalizeRace = (input?: string, contextTexts: Array<string | undefined> = []): string => {
  const normalizedInput = (() => {
    if (!input) return undefined;
    const trimmed = input.trim();
    if (!trimmed) return undefined;
    const lower = trimmed.toLowerCase();
    if (KNOWN_RACES.has(lower)) return lower;
    if (RACE_MAP[lower]) return RACE_MAP[lower];
    if (RACE_MAP[trimmed]) return RACE_MAP[trimmed];
    const compact = lower.replace(/\s+/g, '');
    if (KNOWN_RACES.has(compact)) return compact;
    if (RACE_MAP[compact]) return RACE_MAP[compact];
    return undefined;
  })();

  if (normalizedInput && KNOWN_RACES.has(normalizedInput)) return normalizedInput;

  const context = contextTexts.filter(Boolean).join(' ').toLowerCase();
  for (const { key, keywords } of RACE_KEYWORDS) {
    if (keywords.some(keyword => context.includes(keyword.toLowerCase()))) {
      return key;
    }
  }

  const lang = i18n.language?.split('-')[0] || 'zh';
  return DEFAULT_RACE_BY_LANG[lang] || 'asianPeople';
};

const enrichInitialStateChild = (state: GameState, specialRequirements?: string): GameState => {
  if (!state?.child) {
    logger.warn('⚠️ Initial state missing child data, returning as-is');
    return state;
  }

  const contextSources = [state.childDescription, state.playerDescription, specialRequirements];
  const haircolor = normalizeHairColor(state.child.haircolor, contextSources);
  const race = normalizeRace(state.child.race, contextSources);

  if (state.child.haircolor !== haircolor) {
    const original = state.child.haircolor ?? 'undefined';
    logger.info(`🎨 Child haircolor normalized from "${original}" to "${haircolor}"`);
  }

  if (state.child.race !== race) {
    const original = state.child.race ?? 'undefined';
    logger.info(`🌍 Child race normalized from "${original}" to "${race}"`);
  }

  return {
    ...state,
    child: {
      ...state.child,
      haircolor,
      race,
    },
  };
};

export const setGameStyle = (style: GameStyle) => {
  activeGameStyle = style;
  setActiveGameStyle(style);
  logger.info(`🎨 Game style set to ${style}`);
  // Persist selection so it survives page refreshes
  writePersistedGameStyle(style);
  // Enforce provider policy per style
  if (style === 'ultra') {
    // Lock to Doubao Seed 2.1 Pro and clear any override
    providerOverride = null;
    (API_CONFIG as any).ACTIVE_PROVIDER = 'gemini-pro';
    logger.info('🔒 Ultra mode: locking to Doubao Seed 2.1 Pro and disabling overrides');
  } else {
    // Non-ultra: default Volcengine unless user has an override
    (API_CONFIG as any).ACTIVE_PROVIDER = providerOverride || 'volcengine';
    logger.info(`🎯 Non‑ultra mode: ACTIVE_PROVIDER ${API_CONFIG.ACTIVE_PROVIDER}`);
  }
  try {
    window.dispatchEvent(new CustomEvent('model-provider-changed'));
  } catch (_) {}
  try {
    window.dispatchEvent(new CustomEvent('game-style-changed', { detail: { style } }));
  } catch (_) {}
};

export const isPremiumStyleActive = (): boolean => activeGameStyle === 'ultra';

export const getProviderOverride = (): ProviderOverrideKey => providerOverride;

export const setProviderOverride = (key: ProviderOverrideKey): void => {
  // If ultra is active, ignore overrides and keep Doubao Seed 2.1 Pro
  if (activeGameStyle === 'ultra') {
    providerOverride = null;
    (API_CONFIG as any).ACTIVE_PROVIDER = 'gemini-pro';
    writePersistedProviderOverride(providerOverride);
    try { window.dispatchEvent(new CustomEvent('model-provider-changed')); } catch (_) {}
    return;
  }
  providerOverride = key;
  // If user explicitly chooses a provider, apply immediately; if cleared, fall back to Volcengine
  (API_CONFIG as any).ACTIVE_PROVIDER = key || 'volcengine';
  writePersistedProviderOverride(providerOverride);
  try {
    window.dispatchEvent(new CustomEvent('model-provider-changed'));
  } catch (_) {}
};

export const getEffectiveProviderKey = (): 'openai' | 'volcengine' | 'gemini-pro' | 'gemini-flash' | 'deepseek' => {
  // Ultra style is locked to Doubao Seed 2.1 Pro
  if (activeGameStyle === 'ultra') return 'gemini-pro';
  // Public standard play stays on the allowance-covered provider. Provider
  // comparisons and legacy overrides remain available in development.
  if (import.meta.env.PROD) return 'volcengine';
  // Otherwise respect explicit override, fallback to Volcengine
  if (providerOverride === 'volcengine' || providerOverride === 'gemini-flash') return providerOverride;
  return 'volcengine';
};

// Shared prompt generation functions (now using i18n)
export const generateSystemPrompt = (): string => {
  return generateSystemPromptI18n(activeGameStyle, currentSpecialRequirements);
};

export const generateQuestionPrompt = (
  gameState: GameState,
  includeDetailedRequirements: boolean = true,
  includeHistoryContext: boolean = true
): string => {
  return generateQuestionPromptI18n(gameState, includeDetailedRequirements, includeHistoryContext);
};

export const generateOutcomeAndNextQuestionPrompt = (
  gameState: GameState,
  question: string,
  choice: string,
  shouldGenerateNextQuestion: boolean,
  includeHistoryContext: boolean = true,
  includeChoiceLines: boolean = true
): string => {
  return generateOutcomeAndNextQuestionPromptI18n(
    gameState,
    question,
    choice,
    shouldGenerateNextQuestion,
    includeHistoryContext,
    includeChoiceLines
  );
};

export const generateInitialStatePrompt = (
  specialRequirements?: string,
  includeRequirements: boolean = true
): string => {
  return generateInitialStatePromptI18n(specialRequirements, includeRequirements);
};

export const generateEndingPrompt = (gameState: GameState, includeHistoryContext: boolean = true): string => {
  return generateEndingPromptI18n(gameState, includeHistoryContext);
};

// Unified service interface
export interface GPTServiceOptions {
  streaming?: boolean;
  onProgress?: (partialContent: string) => void;
}

// One parser is shared by streamed, buffered, and paid responses.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const safeJsonParse: (content: string) => any = parseGameJson;

// Helper function to make API requests with the (possibly overridden) provider
const makeModelRequest = async (messages: ChatMessage[]): Promise<OpenAIResponse> => {
  const effectiveProviderKey = getEffectiveProviderKey();
  const activeProvider = getActiveProvider();
  const provider = getProviderByKey(effectiveProviderKey);
  logger.info(
    `📤 Sending API request with provider key ${effectiveProviderKey} (effective=${provider.name}/${provider.model}, active=${activeProvider.name}/${activeProvider.model})`
  );
  
  // ─────────────────────────────────────────────────────────────
  // FULL PROMPT LOGGING - Log complete messages array
  // ─────────────────────────────────────────────────────────────
  logger.info("📋 FULL PROMPT BEING SENT TO API:");
  messages.forEach((message, index) => {
    logger.info(`  [${index}] ${message.role.toUpperCase()}:`);
    logger.info(message.content);
  });
  logger.info("─────────────────────────────────────────────────────────────");

  // Dev-only: console group with full messages for easier manual inspection
  try {
    if (import.meta.env && import.meta.env.DEV) {
      console.group('🔍 FULL MESSAGES ARRAY (Non-Streaming)');
      messages.forEach((m, i) => {
        console.log(`[${i}] role=${m.role}`);
        console.log(m.content);
      });
      console.groupEnd();
    }
  } catch (_) {}
  
  performanceMonitor.startTiming(`API-${provider.name}-request`, 'api', {
    provider: provider.name,
    model: provider.model,
    messageCount: messages.length
  });
  
  const cleanedMessages = JSON.parse(JSON.stringify(messages));
  
  // Check if we should use direct API mode (for development)
  const useDirectAPI = API_CONFIG.DIRECT_API_MODE;
  
  if (useDirectAPI) {
    // Legacy direct API call (for development only) - use effective provider
    return makeDirectAPIRequest(messages, provider);
  }
  
  // Use serverless function
  const wallet = { anonId: getOrCreateAnonymousId(), email: usePaymentStore.getState().email || undefined };
  const ticket = effectiveProviderKey === 'gemini-pro' ? await paidChatRecovery.begin(wallet, effectiveProviderKey, prepareChatMessages(cleanedMessages)) : undefined;
  try {
    const response = await throttledFetch(API_CONFIG.SERVERLESS_API_URL, {
      method: 'POST',
      signal: AbortSignal.any([gameRequestSignal(), AbortSignal.timeout(45_000)]),
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: cleanedMessages,
        provider: effectiveProviderKey as any,
        streaming: false,
        ...wallet,
        requestId: ticket?.requestId || crypto.randomUUID()
      })
    });

    const responseText = await response.text();
    if (!response.ok) {
      if (ticket) {
        let payload: unknown;
        try { payload = JSON.parse(responseText); } catch { /* Keep an uncertain gateway response recoverable. */ }
        paidChatRecovery.rejectResponse(ticket, response.status, payload);
      }
      performanceMonitor.endTiming(`API-${provider.name}-request`);
      logger.error(`❌ Serverless API Error:`, response.status, responseText);
      throw new Error(`Failed serverless request: ${response.statusText || responseText}`);
    }

    let data;
    try {
      data = JSON.parse(responseText);
    } catch (e) {
      performanceMonitor.endTiming(`API-${provider.name}-request`);
      logger.error(`Failed to parse serverless response as JSON: ${responseText}`);
      throw new Error(`Serverless function returned invalid JSON: ${e}`);
    }
    
    performanceMonitor.endTiming(`API-${provider.name}-request`);

    if (ticket) paidChatRecovery.complete(ticket);
    if (effectiveProviderKey === 'gemini-pro') void usePaymentStore.getState().fetchCredits(undefined, true);
    return data as OpenAIResponse;
  } catch (error) {
    performanceMonitor.endTiming(`API-${provider.name}-request`);
    logger.error(`❌ Exception in serverless API call:`, error);
    throw error;
  }
};

// Legacy direct API function (for development only)
const makeDirectAPIRequest = async (messages: ChatMessage[], provider: ModelProvider): Promise<OpenAIResponse> => {
  // ─────────────────────────────────────────────────────────────
  // FULL PROMPT LOGGING - Log complete messages array (Direct API)
  // ─────────────────────────────────────────────────────────────
  logger.info("📋 FULL PROMPT BEING SENT TO DIRECT API:");
  messages.forEach((message, index) => {
    logger.info(`  [${index}] ${message.role.toUpperCase()}:`);
    logger.info(message.content);
  });
  logger.info("─────────────────────────────────────────────────────────────");

  // Dev-only: console group with full messages for easier manual inspection
  try {
    if (import.meta.env && import.meta.env.DEV) {
      console.group('🔍 FULL MESSAGES ARRAY (Direct API)');
      messages.forEach((m, i) => {
        console.log(`[${i}] role=${m.role}`);
        console.log(m.content);
      });
      console.groupEnd();
    }
  } catch (_) {}
  
  let requestBody: any = {
    model: provider.model,
    messages: messages,
  };
  
  if (provider.name === 'deepseek') {
    requestBody = {
      ...requestBody,
      max_tokens: 2048,
      stream: false,
      top_p: 0.8,
      frequency_penalty: 0,
      presence_penalty: 0,
    };
  } else {
    // Include a gentle temperature for providers that support it
    requestBody = {
      ...requestBody,
      temperature: 0.7,
    };
  }
  
  const response = await fetch(provider.apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${provider.apiKey}`,
      ...(provider.name === 'gemini' ? { 'x-goog-api-key': provider.apiKey } : {})
    },
    body: JSON.stringify(requestBody)
  });

  const responseText = await response.text();
  if (!response.ok) {
    logger.error(`❌ Direct API Error from ${provider.name}:`, response.status, responseText);
    throw new Error(`Failed direct API request to ${provider.name}: ${response.statusText || responseText}`);
  }

  return JSON.parse(responseText) as OpenAIResponse;
};

const logTokenUsage = (functionName: string, data: OpenAIResponse): void => {
  if (data.usage) {
    const { prompt_tokens, completion_tokens, total_tokens } = data.usage;
    
    globalTokenUsage.promptTokens += prompt_tokens;
    globalTokenUsage.completionTokens += completion_tokens;
    globalTokenUsage.totalTokens += total_tokens;
    globalTokenUsage.apiCalls += 1;
    
    const provider = getActiveProvider();
    let costPer1kTokens = 0;
    
    if (provider.name === 'openai') {
      costPer1kTokens = 0.002; // Approximate cost for GPT-3.5-turbo
    } else if (provider.name === 'deepseek') {
      costPer1kTokens = 0.0014; // DeepSeek pricing
    }
    
    const estimatedCost = (total_tokens / 1000) * costPer1kTokens;
    globalTokenUsage.estimatedCost += estimatedCost;
    
    logger.info(`📊 Token usage for ${functionName}:`, {
      prompt_tokens,
      completion_tokens,
      total_tokens,
      estimated_cost: estimatedCost.toFixed(4),
      provider: provider.name
    });
  }
};

// Unified service interface
export interface GPTServiceOptions {
  streaming?: boolean;
  onProgress?: (partialContent: string) => void;
}

export interface InitialStateType {
  player: {
    gender: 'male' | 'female' | 'nonBinary';
    age: number;
  };
  child: {
    name: string;
    gender: 'male' | 'female';
    age: number;
    haircolor?: string;
    race?: string;
  };
  playerDescription: string;
  childDescription: string;
  finance?: number;
  marital?: number;
  isSingleParent: boolean;
}

interface GenerateInitialStateOptions {
  specialRequirements?: string;
  preloadedState?: InitialStateType;
}

const standardGeneration = <T>(operation: () => Promise<T>, onProgress?: (content: string) => void) => withGenerationRetry(operation, {
  standard: getEffectiveProviderKey() === 'volcengine', signal: gameRequestSignal(), onRetry: () => onProgress?.(''),
});

// Unified service functions
export const generateQuestion = async (
  gameState: GameState, 
  options: GPTServiceOptions = {}
): Promise<Question & { isExtremeEvent: boolean }> => {
  const { streaming = false, onProgress } = options;
  
  if (streaming && onProgress) {
    return standardGeneration(() => generateQuestionStreaming(gameState, onProgress), onProgress);
  } else {
    return standardGeneration(() => generateQuestionSync(gameState));
  }
};

export const generateOutcomeAndNextQuestion = async (
  gameState: GameState,
  question: string,
  choice: string,
  options: GPTServiceOptions = {}
): Promise<{
  outcome: string;
  nextQuestion?: Question & { isExtremeEvent: boolean };
  isEnding?: boolean;
}> => {
  const { streaming = false, onProgress } = options;
  
  if (streaming && onProgress) {
    return standardGeneration(() => generateOutcomeAndNextQuestionStreaming(gameState, question, choice, onProgress), onProgress);
  } else {
    return standardGeneration(() => generateOutcomeAndNextQuestionSync(gameState, question, choice));
  }
};

export const generateInitialState = async (
  options?: GenerateInitialStateOptions
): Promise<GameState> => {
  const { specialRequirements, preloadedState } = options || {};
  setSpecialRequirements(specialRequirements);
  
  if (preloadedState) {
    return performanceMonitor.timeSync('generateInitialState-preloaded', 'local', () => {
      logger.info("🔄 Using preloaded initial state:", preloadedState);
      return {
        ...preloadedState,
        child: {
          ...preloadedState.child,
          haircolor: preloadedState.child.haircolor || 'black',
          race: preloadedState.child.race || '汉族'
        },
        history: [],
        currentQuestion: null,
        feedbackText: null,
        endingSummaryText: null,
        finance: preloadedState.finance ?? 5,
        isSingleParent: preloadedState.isSingleParent || false,
      } as GameState;
    });
  }
  
  return standardGeneration(() => generateInitialStateSync(specialRequirements));
};

export const generateEnding = async (
  gameState: GameState,
  options: GPTServiceOptions = {}
): Promise<string> => {
  const { streaming = false, onProgress } = options;
  
  if (streaming && onProgress) {
    return standardGeneration(() => generateEndingStreaming(gameState, onProgress), onProgress);
  } else {
    return standardGeneration(() => generateEndingSync(gameState));
  }
};



// Synchronous implementations
const generateQuestionSync = async (gameState: GameState): Promise<Question & { isExtremeEvent: boolean }> => {
  logger.info(`🚀 Function called: generateQuestion(child.age=${gameState.child.age})`);
  
  return performanceMonitor.timeAsync('generateQuestion', 'api', async () => {
    const systemPrompt = generateSystemPrompt();
    const assistantHistory = generateRecentHistoryContextI18n(gameState);
  const systemQuestionPrompt = generateQuestionPrompt(gameState, true, false);
    
    // 🐛 COMPREHENSIVE LOGGING - FULL PROMPTS (development only)
    if (import.meta.env.DEV) {
      console.log('\n🔍 ===== GENERATE QUESTION DEBUG =====');
      console.log('🎯 SYSTEM PROMPT (FULL):');
      console.log(systemPrompt);
      console.log('\n📝 SYSTEM QUESTION PROMPT (FULL):');
      console.log(systemQuestionPrompt);
      console.log('\n📊 GAME STATE SENT TO LLM:');
      console.log(JSON.stringify(gameState, null, 2));
    }
    
    const conciseNote = (getEffectiveProviderKey() === 'gemini-pro') ? getGpt5UltraGuardrailsI18n() : '';
    const combinedSystem = `${systemPrompt}\n\n${systemQuestionPrompt}${conciseNote ? `\n\n${conciseNote}` : ''}`;
    const messages: ChatMessage[] = [
      { role: 'system', content: combinedSystem },
      ...(assistantHistory ? [{ role: 'assistant', content: assistantHistory }] as ChatMessage[] : [])
    ];

    try {
      const data = await makeModelRequest(messages);
      logger.info('📥 Received API response for question');
      
      logTokenUsage('generateQuestion', data);
      
      const content = data.choices[0].message.content;
      
      // 🐛 COMPREHENSIVE LOGGING - FULL RESPONSE (development only)
      if (import.meta.env.DEV) {
        console.log('\n📦 LLM RESPONSE (FULL):');
        console.log(content);
        console.log('\n🔄 PARSING RESPONSE...');
      }
      
      logger.info('📄 API response content (question):', content.substring(0, 300) + (content.length > 300 ? "..." : ""));
      
      const result = performanceMonitor.timeSync('safeJsonParse-question', 'local', () => {
        return safeJsonParse(content);
      });
      
      // 🐛 LOG PARSED RESULT (development only)
      if (import.meta.env.DEV) {
        console.log('\n✅ PARSED RESULT:');
        console.log(JSON.stringify(result, null, 2));
        console.log('\n📋 EXTRACTED OPTIONS WITH DELTAS:');
        if (result.options) {
          result.options.forEach((opt: any, index: number) => {
            console.log(`Option ${index + 1}: ${opt.text}`);
            console.log(`  - financeDelta: ${opt.financeDelta || 0}`);
            console.log(`  - maritalDelta: ${opt.maritalDelta || 0}`);
            console.log(`  - cost (legacy): ${opt.cost || 0}`);
          });
        }
        console.log('🔍 ===== END GENERATE QUESTION DEBUG =====\n');
      }
      
      const question: Question & { isExtremeEvent: boolean } = {
        id: `q_${Date.now()}`,
        question: result.question,
        options: result.options,
        isExtremeEvent: result.isExtremeEvent || false
      };

      return normalizeQuestion(question, gameState.isSingleParent);
    } catch (error) {
      logger.error('❌ Error generating question:', error);
      throw error;
    }
  });
};

const generateOutcomeAndNextQuestionSync = async (
  gameState: GameState,
  question: string,
  choice: string
): Promise<{
  outcome: string;
  nextQuestion?: Question & { isExtremeEvent: boolean };
  isEnding?: boolean;
}> => {
  logger.info(`🚀 Function called: generateOutcomeAndNextQuestion(child.age=${gameState.child.age})`);
  
  const shouldGenerateNextQuestion = gameState.child.age < 17;
  
  return performanceMonitor.timeAsync('generateOutcomeAndNextQuestion', 'api', async () => {
    const systemPrompt = generateSystemPrompt();
    const assistantHistory = generateRecentHistoryContextI18n(gameState);
    const systemOutcomePrompt = generateOutcomeAndNextQuestionPrompt(
      gameState,
      question,
      choice,
      shouldGenerateNextQuestion,
      false,
      true
    );
    const userChoiceLines = generateOutcomeUserLinesI18n(question, choice);
    
    // 🐛 COMPREHENSIVE LOGGING - FULL PROMPTS (development only)
    if (import.meta.env.DEV) {
      console.log('\n🔍 ===== GENERATE OUTCOME DEBUG =====');
      console.log('🎯 SYSTEM PROMPT (FULL):');
      console.log(systemPrompt);
      console.log('\n📝 SYSTEM OUTCOME PROMPT (FULL):');
      console.log(systemOutcomePrompt);
      console.log('\n📊 GAME STATE SENT TO LLM:');
      console.log(JSON.stringify(gameState, null, 2));
      console.log('\n🎯 SELECTED CHOICE:');
      console.log(`Question: ${question}`);
      console.log(`Choice: ${choice}`);
      console.log(`Should generate next question: ${shouldGenerateNextQuestion}`);
    }
    
    // Append concise note whenever premium Gemini is active
    const conciseNote = (getEffectiveProviderKey() === 'gemini-pro') ? getGpt5UltraGuardrailsI18n() : '';
    const combinedSystem = `${systemPrompt}\n\n${systemOutcomePrompt}${conciseNote ? `\n\n${conciseNote}` : ''}`;
    const messages: ChatMessage[] = [
      { role: 'system', content: combinedSystem },
      ...(assistantHistory ? [{ role: 'assistant', content: assistantHistory }] as ChatMessage[] : []),
      { role: 'user', content: userChoiceLines }
    ];

    try {
      const data = await makeModelRequest(messages);
      logger.info('📥 Received API response for outcome and next question');
      
      logTokenUsage('generateOutcomeAndNextQuestion', data);
      
      const content = data.choices[0].message.content;
      
      // 🐛 COMPREHENSIVE LOGGING - FULL RESPONSE (development only)
      if (import.meta.env.DEV) {
        console.log('\n📦 LLM RESPONSE (FULL):');
        console.log(content);
        console.log('\n🔄 PARSING RESPONSE...');
      }
      
      logger.info('📄 API response content (outcome):', content.substring(0, 300) + (content.length > 300 ? "..." : ""));
      
      const result = performanceMonitor.timeSync('safeJsonParse-outcome', 'local', () => {
        return safeJsonParse(content);
      });
      
      // 🐛 LOG PARSED RESULT (development only)
      if (import.meta.env.DEV) {
        console.log('\n✅ PARSED RESULT:');
        console.log(JSON.stringify(result, null, 2));
        console.log('\n📋 NEXT QUESTION OPTIONS (if any):');
        if (result.nextQuestion && result.nextQuestion.options) {
          result.nextQuestion.options.forEach((opt: any, index: number) => {
            console.log(`Option ${index + 1}: ${opt.text}`);
            console.log(`  - financeDelta: ${opt.financeDelta || 0}`);
            console.log(`  - maritalDelta: ${opt.maritalDelta || 0}`);
            console.log(`  - cost (legacy): ${opt.cost || 0}`);
          });
        }
        console.log('🔍 ===== END GENERATE OUTCOME DEBUG =====\n');
      }
      
      const response = normalizeOutcomeResponse(result, gameState.child.age, gameState.isSingleParent);
      return response;
    } catch (error) {
      logger.error('❌ Error generating outcome and next question:', error);
      throw error;
    }
  });
};

const generateInitialStateSync = async (specialRequirements?: string): Promise<GameState> => {
  logger.info("🚀 Function called: generateInitialState()" + (specialRequirements ? " with special requirements" : ""));
  
  // Store the special requirements so subsequent prompts include them
  setSpecialRequirements(specialRequirements);
  
  return performanceMonitor.timeAsync('generateInitialState-full', 'api', async () => {
    const systemPrompt = generateSystemPrompt();
    const systemInitPrompt = generateInitialStatePrompt(specialRequirements, false);
    const conciseNote = (getEffectiveProviderKey() === 'gemini-pro') ? getGpt5UltraGuardrailsI18n() : '';
    const combinedSystem = `${systemPrompt}\n\n${systemInitPrompt}${conciseNote ? `\n\n${conciseNote}` : ''}`;
    const messages: ChatMessage[] = [
      { role: 'system', content: combinedSystem }
    ];

    try {
      const data = await makeModelRequest(messages);
      logger.info('📥 Received API response for initial state');
      
      logTokenUsage('generateInitialState', data);
      
      const content = data.choices[0].message.content;
      logger.info('📄 API response content (initial state):', content.substring(0, 300) + (content.length > 300 ? "..." : ""));
      
      const parsedState = performanceMonitor.timeSync('safeJsonParse-initialState', 'local', () => {
        return normalizeInitialResponse(safeJsonParse(content));
      });

      return enrichInitialStateChild(parsedState, specialRequirements);
    } catch (error) {
      logger.error('❌ Error generating initial state:', error);
      throw error;
    }
  });
};

const generateEndingSync = async (gameState: GameState): Promise<string> => {
  logger.info("🚀 Function called: generateEnding()");
  
  return performanceMonitor.timeAsync('generateEnding', 'api', async () => {
    const systemPrompt = generateSystemPrompt();
    const systemEndingPrompt = generateEndingPrompt(gameState, false);
    const assistantHistory = generateEndingHistoryContextI18n(gameState);
    const combinedSystem = `${systemPrompt}\n\n${systemEndingPrompt}`;
    const messages: ChatMessage[] = [
      { role: 'system', content: combinedSystem },
      ...(assistantHistory ? [{ role: 'assistant', content: assistantHistory }] as ChatMessage[] : [])
    ];

    try {
      const data = await makeModelRequest(messages);
      logger.info('📥 Received API response for ending');
      
      logTokenUsage('generateEnding', data);
      
      const content = data.choices[0].message.content;
      logger.info('📄 API response content (ending):', content.substring(0, 300) + (content.length > 300 ? "..." : ""));
      
      const result = performanceMonitor.timeSync('safeJsonParse-ending', 'local', () => {
        return safeJsonParse(content);
      });
      
      const formatted = formatEndingResult(result);
      return formatted;
    } catch (error) {
      logger.error('❌ Error generating ending:', error);
      throw error;
    }
  });
};



// Streaming implementations

const generateQuestionStreaming = async (
  gameState: GameState,
  onProgress: (partialContent: string) => void
): Promise<Question & { isExtremeEvent: boolean }> => {
  logger.info(`🚀 Streaming function called: generateQuestion(child.age=${gameState.child.age})`);
  
  const systemPrompt = generateSystemPrompt();
  const systemQuestionPrompt = generateQuestionPrompt(gameState, false, false);
  const assistantHistory = generateRecentHistoryContextI18n(gameState);
  const streamingGuardrails = (getEffectiveProviderKey() === 'gemini-pro') ? getGpt5UltraGuardrailsI18n() : '';
  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'system', content: systemQuestionPrompt + (streamingGuardrails ? `\n\n${streamingGuardrails}` : '') },
    ...(assistantHistory ? [{ role: 'assistant', content: assistantHistory }] as ChatMessage[] : [])
  ];

  return new Promise((resolve, reject) => {
    makeStreamingJSONRequest(messages, {
      onProgress: (partialContent) => {
        onProgress(partialContent);
      },
      onComplete: (result, usage) => {
        logger.info('📥 Received streaming question response');
        
        if (usage) {
          logger.info('Token usage for generateQuestion:', usage);
        }
        
        try {
          if (!result.question || !result.options || !Array.isArray(result.options)) {
            throw new Error('Invalid question format received from API');
          }
          
          const question: Question & { isExtremeEvent: boolean } = {
            id: `q_${Date.now()}`,
            question: result.question,
            options: result.options,
            isExtremeEvent: result.isExtremeEvent || false
          };
          
          resolve(normalizeQuestion(question, gameState.isSingleParent));
        } catch (error) {
          logger.error('❌ Error processing streaming question result:', error);
          reject(error);
        }
      },
      onError: (error) => {
        logger.error('❌ Error in streaming generateQuestion:', error);
        reject(error);
      }
    });
  });
};

const generateOutcomeAndNextQuestionStreaming = async (
  gameState: GameState,
  question: string,
  choice: string,
  onProgress: (partialContent: string) => void
): Promise<{
  outcome: string;
  nextQuestion?: Question & { isExtremeEvent: boolean };
  isEnding?: boolean;
}> => {
  logger.info(`🚀 Streaming function called: generateOutcomeAndNextQuestion(child.age=${gameState.child.age})`);
  
  const shouldGenerateNextQuestion = gameState.child.age < 17;
  
  const systemPrompt = generateSystemPrompt();
  const systemOutcomePrompt = generateOutcomeAndNextQuestionPrompt(
    gameState,
    question,
    choice,
    shouldGenerateNextQuestion,
    false,
    true
  );
  const assistantHistory = generateRecentHistoryContextI18n(gameState);
  const userChoiceLines = generateOutcomeUserLinesI18n(question, choice);
  const streamingGuardrails2 = (getEffectiveProviderKey() === 'gemini-pro') ? getGpt5UltraGuardrailsI18n() : '';
  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'system', content: systemOutcomePrompt + (streamingGuardrails2 ? `\n\n${streamingGuardrails2}` : '') },
    ...(assistantHistory ? [{ role: 'assistant', content: assistantHistory }] as ChatMessage[] : []),
    { role: 'user', content: userChoiceLines }
  ];

  return new Promise((resolve, reject) => {
    makeStreamingJSONRequest(messages, {
      onProgress: (partialContent) => {
        onProgress(partialContent);
      },
      onComplete: (result, usage) => {
        logger.info('📥 Received streaming outcome and next question response');
        
        if (usage) {
          logger.info('Token usage for generateOutcomeAndNextQuestion:', usage);
        }
        
        try {
          const response = normalizeOutcomeResponse(result, gameState.child.age, gameState.isSingleParent);
          resolve(response);
        } catch (error) {
          logger.error('❌ Error processing streaming outcome result:', error);
          reject(error);
        }
      },
      onError: (error) => {
        logger.error('❌ Error in streaming generateOutcomeAndNextQuestion:', error);
        reject(error);
      }
    });
  });
};

const generateEndingStreaming = async (
  gameState: GameState,
  onProgress: (partialContent: string) => void
): Promise<string> => {
  logger.info("🚀 Streaming function called: generateEnding()");
  
  const systemPrompt2 = generateSystemPrompt();
  const systemEndingPrompt = generateEndingPrompt(gameState, false);
  const assistantHistory2 = generateEndingHistoryContextI18n(gameState);
  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt2 },
    { role: 'system', content: systemEndingPrompt },
    ...(assistantHistory2 ? [{ role: 'assistant', content: assistantHistory2 }] as ChatMessage[] : [])
  ];

  return new Promise((resolve, reject) => {
    makeStreamingJSONRequest(messages, {
      onProgress: (partialContent) => {
        onProgress(partialContent);
      },
      onComplete: (result, usage) => {
        logger.info('📥 Received streaming ending response');
        
        if (usage) {
          logger.info('Token usage for generateEnding:', usage);
        }
        
        try {
          const formattedEnding = formatEndingResult(result);
          resolve(formattedEnding);
        } catch (error) {
          logger.error('❌ Error processing streaming ending result:', error);
          reject(error);
        }
      },
      onError: (error) => {
        logger.error('❌ Error in streaming generateEnding:', error);
        reject(error);
      }
    });
  });
};
