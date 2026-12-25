import { paidChatRecovery } from './paidChatRecovery';
import { gameRequestSignal } from './gameRequests';
import logger from '../utils/logger';
import { performanceMonitor } from '../utils/performanceMonitor';
import { getEffectiveProviderKey, getProviderByKey } from './gptServiceUnified';
import { getOrCreateAnonymousId } from './paymentService';
import { API_CONFIG } from '../config/api';
import { throttledFetch } from '../utils/throttledFetch';
import { usePaymentStore } from '../stores/usePaymentStore';
import { readChatStream, type ChatUsage } from './chatStream';
import { parseGameJson } from '../../shared/gameJson';
import { prepareChatMessages, type ChatMessage } from '../../shared/chatMessages';

export interface StreamChunk {
  content: string;
  isComplete: boolean;
  usage?: ChatUsage;
}
export interface StreamOptions {
  onChunk: (chunk: StreamChunk) => void;
  onProgress: (partialContent: string) => void;
  onComplete: (fullContent: string, usage?: ChatUsage) => void;
  onError: (error: Error) => void;
  signal?: AbortSignal;
}

export const makeStreamingRequest = async (messages: ChatMessage[], options: StreamOptions): Promise<void> => {
  const providerKey = getEffectiveProviderKey();
  const provider = getProviderByKey(providerKey);
  const timing = `Streaming-API-${provider.name}-request`;
  performanceMonitor.startTiming(timing, 'api', { provider: provider.name, model: provider.model });
  const signal = AbortSignal.any([gameRequestSignal(), AbortSignal.timeout(45_000), ...(options.signal ? [options.signal] : [])]);
  try {
    const prepared = prepareChatMessages(messages);
    const direct = API_CONFIG.DIRECT_API_MODE;
    const wallet = { anonId: getOrCreateAnonymousId(), email: usePaymentStore.getState().email || undefined };
    const ticket = !direct && providerKey === 'gemini-pro' ? await paidChatRecovery.begin(wallet, providerKey, prepared) : undefined;
    const response = await throttledFetch(direct ? provider.apiUrl : API_CONFIG.SERVERLESS_API_URL, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(direct ? {
        Authorization: `Bearer ${provider.apiKey}`,
        ...(provider.name === 'gemini' ? { 'x-goog-api-key': provider.apiKey } : {}),
      } : {}) },
      body: JSON.stringify(direct ? {
        model: provider.model, messages: prepared, stream: true, max_tokens: 2048,
        ...(provider.name === 'volcengine' ? { thinking: { type: 'disabled' }, response_format: { type: 'json_object' } } : {}),
      } : {
        messages: prepared, provider: providerKey, streaming: true,
        ...wallet, requestId: ticket?.requestId || crypto.randomUUID(),
      }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      if (ticket) paidChatRecovery.rejectResponse(ticket, response.status, error);
      throw new Error(`generation_unavailable_${response.status}`);
    }
    if (!response.body) throw new Error('generation_stream_missing');
    const { content, usage } = await readChatStream(response.body, (delta, full) => {
      options.onChunk({ content: delta, isComplete: false });
      options.onProgress(full);
    });
    options.onChunk({ content: '', isComplete: true, usage });
    options.onComplete(content, usage);
    if (ticket) paidChatRecovery.complete(ticket);
    if (providerKey === 'gemini-pro') void usePaymentStore.getState().fetchCredits(undefined, true);
  } catch (error) {
    logger.error('Streaming generation failed', error);
    options.onError(error instanceof Error ? error : new Error('generation_failed'));
  } finally { performanceMonitor.endTiming(timing); }
};

export const makeStreamingJSONRequest = async (
  messages: ChatMessage[],
  options: {
    onProgress: (partialContent: string) => void;
    // Consumers validate the expected question, outcome, or ending shape.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onComplete: (parsedResult: any, usage?: ChatUsage) => void;
    onError: (error: Error) => void;
    signal?: AbortSignal;
  },
): Promise<void> => {
  await makeStreamingRequest(messages, {
    signal: options.signal,
    onChunk: () => {},
    onProgress: options.onProgress,
    onComplete: (content, usage) => options.onComplete(parseGameJson(content), usage),
    onError: options.onError,
  });
};
