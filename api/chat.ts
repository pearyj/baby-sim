import { createGenerationTelemetry } from './generationTelemetry';
import { normalizeInitialResponse } from '../src/utils/normalizeGameResponse';
import { parseGameJson } from '../shared/gameJson';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors, handlePreflight, rateLimit } from './_utils';
import { matchBlockedPattern } from './abuseFilter';
import { BillingError, reserveGeneration, finishGeneration } from './generationBilling';
import { PREMIUM_TURN_CREDIT_COST } from '../shared/economy';
import { prepareChatMessages } from '../shared/chatMessages';
import { normalizeQuestion } from '../src/utils/normalizeQuestion';

// Allow up to ~2 minutes so volcengine's server-side queue (X-Ark-Max-Wait-Timeout-Ms,
// configured to 20s below) plus the actual model response time still fits.
export const config = { maxDuration: 120 };

// Volcengine Ark queue wait. When set, Ark queues the request server-side for up
// to this many ms instead of immediately returning 429 under TPM pressure.
// Keep this < maxDuration so the function still has time for the model response.
const VOLCENGINE_QUEUE_WAIT_MS = 20_000;

// Retry policy for volcengine 429s (modeled on the tenacity example in the Ark docs:
// wait_random_exponential(min=1, max=60), stop_after_attempt(6)). Caps adjusted so
// the total upper bound fits inside maxDuration alongside the queue wait.
const VOLCENGINE_MAX_ATTEMPTS = 3;
const VOLCENGINE_BACKOFF_BASE_MS = 1_000;
const VOLCENGINE_BACKOFF_CAP_MS = 15_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// wait_random_exponential analogue: random in [0, min(cap, base * 2^attempt)].
const computeBackoff = (attempt: number): number => {
  const ceiling = Math.min(VOLCENGINE_BACKOFF_CAP_MS, VOLCENGINE_BACKOFF_BASE_MS * Math.pow(2, attempt));
  return Math.random() * ceiling;
};

// Types
interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ModelProvider {
  name: string;
  apiUrl: string;
  apiKey: string;
  model: string;
}

interface ModelResponse {
  choices: { message: { content: string }; finish_reason?: string }[];
  usage?: unknown;
  [key: string]: unknown;
}

interface RequestBody {
  messages: ChatMessage[];
  provider?: 'openai' | 'deepseek' | 'volcengine' | 'gemini-flash' | 'gemini-pro' | 'gpt5';
  streaming?: boolean;
}

// Provider configurations - using environment variables
const getProvider = (providerName: string): ModelProvider => {
  switch (providerName) {
    case 'openai':
      return {
        name: 'openai',
        apiUrl: 'https://api.openai.com/v1/chat/completions',
        apiKey: process.env.OPENAI_API_KEY || process.env.VITE_OPENAI_API_KEY || '',
        model: 'gpt-4o-mini',
      };
    case 'deepseek':
      return {
        name: 'deepseek',
        apiUrl: 'https://api.deepseek.com/v1/chat/completions',
        apiKey: process.env.DEEPSEEK_API_KEY || process.env.VITE_DEEPSEEK_API_KEY || '',
        model: 'deepseek-chat',
      };
    case 'gemini-flash':
      return {
        name: 'gemini',
        apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
        apiKey: process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '',
        model: 'gemini-2.5-flash',
      };
    case 'gemini-pro':
    case 'gpt5': // Retain old premium aliases for saved clients.
      return {
        name: 'volcengine',
        apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
        apiKey: process.env.ARK_API_KEY || process.env.VOLCENGINE_LLM_API_KEY || process.env.VITE_VOLCENGINE_LLM_API_KEY || '',
        model: process.env.VOLCENGINE_PREMIUM_MODEL || 'doubao-seed-2-1-pro-260915',
      };
    case 'volcengine':
      return {
        name: 'volcengine',
        apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
        apiKey: process.env.ARK_API_KEY || process.env.VOLCENGINE_LLM_API_KEY || process.env.VITE_VOLCENGINE_LLM_API_KEY || '',
        // Server-owned model selection; callers cannot spend against arbitrary
        // model IDs. Keep reasoning off for short, interactive game turns.
        model: process.env.VOLCENGINE_CHAT_MODEL || 'doubao-seed-character-260628',
      };
    default:
      return {
        name: 'volcengine',
        apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
        apiKey: process.env.VOLCENGINE_LLM_API_KEY || process.env.VITE_VOLCENGINE_LLM_API_KEY || '',
        model: process.env.VOLCENGINE_CHAT_MODEL || 'doubao-seed-character-260628',
      };
  }
};


function normalizePaidContent(data: ModelResponse) {
  const content = data.choices?.[0]?.message?.content;
  if (!content || data.choices[0].finish_reason === 'length') throw new Error('incomplete_generation');
  const parsed = parseGameJson(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Object.keys(parsed).length) throw new Error('invalid_generation');
  if (typeof parsed.question === 'string') Object.assign(parsed, normalizeQuestion(parsed));
  else if (typeof parsed.outcome === 'string' && parsed.outcome.trim()) {
    if (parsed.nextQuestion) parsed.nextQuestion = normalizeQuestion(parsed.nextQuestion);
  } else if (parsed.player && parsed.child && typeof parsed.playerDescription === 'string' && typeof parsed.childDescription === 'string') {
    Object.assign(parsed, normalizeInitialResponse(parsed));
  } else if (!['child_status_at_18', 'parent_evaluation', 'future_outlook'].every(field => typeof parsed[field] === 'string' && parsed[field].trim())) {
    throw new Error('invalid_generation');
  }
  data.choices[0].message.content = JSON.stringify(parsed);
}

// CORS applied per request using applyCors

export default async function handler(req: VercelRequest, res: VercelResponse) {
  let telemetry: ReturnType<typeof createGenerationTelemetry> | undefined;
  const disconnected = new AbortController();
  res.once?.('close', () => { if (!res.writableEnded) { disconnected.abort(); telemetry?.disconnect(); } });
  let billingJob: Awaited<ReturnType<typeof reserveGeneration>> | undefined;
  let billingSettled = false;
  // Add security headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  
  // CORS preflight
  if (handlePreflight(req, res)) return;



  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    applyCors(req, res);
    if (!rateLimit(req, res, 'chat', 60)) return; // ~60 req/min per IP
    const { messages, provider = 'volcengine', streaming = false }: RequestBody = req.body || {};

    // Input validation
    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: 'Messages array is required' });
    }

    // Validate messages structure and content
    if (messages.length === 0 || messages.length > 50) {
      return res.status(400).json({ error: 'Messages array must contain 1-50 messages' });
    }

    for (const message of messages) {
      if (!message || !message.role || !message.content) {
        return res.status(400).json({ error: 'Each message must have role and content' });
      }
      if (!['system', 'user', 'assistant'].includes(message.role)) {
        return res.status(400).json({ error: 'Invalid message role' });
      }
      if (typeof message.content !== 'string' || message.content.length > 20000) {
        return res.status(400).json({ error: 'Message content must be a string under 20000 characters' });
      }
    }
    if (messages.reduce((total, message) => total + message.content.length, 0) > 60000) {
      return res.status(400).json({ error: 'Prompt is too large' });
    }

    // The client's session-init call is fire-and-forget, so this is the gate
    // that actually stops scripted abuse from reaching the paid LLM call.
    for (const message of messages) {
      const blockReason = matchBlockedPattern(message.content);
      if (blockReason) {
        console.warn('chat blocked (pattern):', blockReason);
        return res.status(400).json({ error: 'blocked_content' });
      }
    }

    // Validate provider (allow alias 'gpt5')
    if (!['openai', 'deepseek', 'volcengine', 'gemini-flash', 'gemini-pro', 'gpt5'].includes(provider)) {
      return res.status(400).json({ error: 'Invalid provider' });
    }

    const normalizedProvider = provider === 'gpt5' ? 'gemini-pro' : provider;
    if (process.env.NODE_ENV !== 'development' && ['openai', 'deepseek', 'gemini-flash'].includes(normalizedProvider)) {
      return res.status(400).json({ error: 'provider_not_available' });
    }
    const providerConfig = getProvider(normalizedProvider);
    
    if (!providerConfig.apiKey) {
      return res.status(500).json({ error: `API key not configured for ${provider}` });
    }
    const premium = normalizedProvider === 'gemini-pro';
    const sendResult = (data: ModelResponse) => {
      if (res.destroyed || res.writableEnded) return;
      if (streaming) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: data.choices[0].message.content }, finish_reason: 'stop' }], usage: data.usage })}\n\n`);
        res.end('data: [DONE]\n\n');
      } else res.status(200).json(data);
    };
    if (premium) {
      billingJob = await reserveGeneration(req, PREMIUM_TURN_CREDIT_COST, { kind: 'premium_chat', messages, model: providerConfig.model });
      if (billingJob.replay) return sendResult(billingJob.replay);
    }

    // Prepare request body
    const supportsTemperature = true;
    let requestBody: Record<string, unknown> = {
      model: providerConfig.model,
      messages: prepareChatMessages(messages),
      ...(supportsTemperature ? { temperature: 0.7 } : {}),
      max_tokens: 2048,
      // Premium responses are settled before delivery. Standard play retains
      // true streaming, while paid retries can replay one persisted result.
      ...(streaming && !premium ? { stream: true } : {}),
    };

    // Add provider-specific parameters
    if (normalizedProvider === 'deepseek') {
      requestBody = {
        ...requestBody,
        max_tokens: 2048,
        top_p: 0.8,
        frequency_penalty: 0,
        presence_penalty: 0,
      };
    } else if (normalizedProvider === 'openai') {
      requestBody = {
        ...requestBody,
        max_tokens: 2048,
      };
    } else if (providerConfig.name === 'volcengine') {
      // Short game turns use bounded output and structured JSON without reasoning.
      requestBody = {
        ...requestBody,
        max_tokens: 2048,
        top_p: 0.8,
        thinking: { type: 'disabled' },
        response_format: { type: 'json_object' },
      };
    }

    const buildHeaders = (): Record<string, string> => ({
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${providerConfig.apiKey}`,
      ...(providerConfig.name === 'gemini' ? { 'x-goog-api-key': providerConfig.apiKey } : {}),
      ...(streaming ? { 'Accept': 'text/event-stream' } : {}),
      // Volcengine Ark: queue server-side instead of returning 429 immediately.
      ...(providerConfig.name === 'volcengine'
        ? { 'X-Ark-Max-Wait-Timeout-Ms': String(VOLCENGINE_QUEUE_WAIT_MS) }
        : {}),
    });

    telemetry = createGenerationTelemetry('chat', providerConfig.model);
    if (streaming && !premium && providerConfig.name === 'volcengine') requestBody.stream_options = { include_usage: true };

    // Make request to AI provider (with volcengine-specific retry on 429).
    const premiumDeadline = premium ? AbortSignal.timeout(38_000) : undefined;
    let response: Response;
    let lastErrorText = '';
    let lastErrorCode: string | undefined;
    const maxAttempts = providerConfig.name === 'volcengine' ? VOLCENGINE_MAX_ATTEMPTS : 1;
    let attempt = 0, fallbackUsed = false;
    const fallbackModel = process.env.VOLCENGINE_FALLBACK_MODEL || 'doubao-seed-2-1-lite-260915';

    while (true) {
      telemetry.attempt();
      response = await fetch(providerConfig.apiUrl, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify(requestBody),
        signal: premium ? AbortSignal.any([AbortSignal.timeout(30000), premiumDeadline!]) : AbortSignal.any([AbortSignal.timeout(30000), disconnected.signal]),
      });

      if (response.ok) break;

      // Read body once and try to extract a structured error code.
      lastErrorText = await response.text();
      lastErrorCode = undefined;
      try {
        const parsed = JSON.parse(lastErrorText);
        lastErrorCode =
          parsed?.error?.code ??
          parsed?.error?.type ??
          parsed?.code;
      } catch {
        // Body wasn't JSON — leave code undefined.
      }

      console.error(
        `API Error from ${normalizedProvider}:`,
        response.status,
        `code=${lastErrorCode ?? 'unknown'}`,
        `attempt=${attempt + 1}/${maxAttempts}`,
        lastErrorText,
      );

      // Free play can move to the separately tested Lite model when the primary
      // endpoint is retired, unavailable or rate limited. Premium is never silently
      // downgraded; its reservation is refunded on an unavailable Pro endpoint.
      if (!premium && providerConfig.name === 'volcengine' && !fallbackUsed &&
        fallbackModel !== providerConfig.model && attempt < maxAttempts - 1 &&
        ([429, 503].includes(response.status) || ['InvalidEndpoint.ClosedEndpoint', 'InvalidEndpoint.NotFound', 'ModelNotOpen', 'ModelNotFound'].includes(lastErrorCode || ''))) {
        fallbackUsed = true; attempt++;
        providerConfig.model = fallbackModel; requestBody.model = fallbackModel;
        telemetry.fallback(fallbackModel);
        continue;
      }

      // Retry only volcengine 429s, and only while attempts remain.
      const isRetryable =
        providerConfig.name === 'volcengine' &&
        response.status === 429 &&
        attempt < maxAttempts - 1;

      if (!isRetryable) break;

      const backoff = computeBackoff(attempt);
      attempt += 1;
      console.warn(
        `Retrying volcengine after ${Math.round(backoff)}ms (attempt ${attempt}/${maxAttempts}, code=${lastErrorCode ?? 'unknown'})`,
      );
      await sleep(backoff);
    }

    if (!response.ok) {
      if (billingJob) { await finishGeneration(billingJob, false); billingSettled = true; }
      return res.status(response.status).json({
        error: `Failed request to ${normalizedProvider}: ${response.statusText}`,
        code: lastErrorCode,
        details: lastErrorText.slice(0, 500),
      });
    }

    if (premium) {
      let data = await response.json();
      telemetry.usage(data.usage);
      for (let repair = 0; ; repair++) {
        try { normalizePaidContent(data); break; }
        catch (error) {
          const content = data.choices?.[0]?.message?.content;
          if (repair > 0 || providerConfig.name !== 'volcengine' || !content ||
            data.choices[0].finish_reason !== 'stop' || premiumDeadline?.aborted) throw error;
          // Correct one malformed provider result inside this same reservation.
          // The customer pays once, only after a complete valid result exists.
          telemetry.attempt();
          response = await fetch(providerConfig.apiUrl, {
            method: 'POST', headers: buildHeaders(),
            body: JSON.stringify({ ...requestBody, messages: [
              ...prepareChatMessages(messages), { role: 'assistant', content },
              { role: 'user', content: 'Correct the previous response to match the requested JSON structure exactly. Return one complete JSON object only, in the requested language. Keep all required fields and four complete options for each question.' },
            ] }), signal: AbortSignal.any([AbortSignal.timeout(30000), premiumDeadline!]),
          });
          if (!response.ok) throw new Error('premium_repair_failed');
          data = await response.json();
          telemetry.usage(data.usage, true);
        }
      }
      await finishGeneration(billingJob!, true, data);
      billingSettled = true;
      telemetry.success(data.choices?.[0]?.finish_reason);
      return sendResult(data);
    }
    if (streaming) {
      // Handle streaming response
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      applyCors(req, res);

      if (response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            const chunk = decoder.decode(value, { stream: true });
            telemetry.chunk(chunk);
            res.write(chunk);
          }
        } finally {
          reader.releaseLock();
        }
      }

      telemetry.success();
      res.end();
    } else {
      // Handle regular response
      const data = await response.json();
      telemetry.usage(data.usage); telemetry.success(data.choices?.[0]?.finish_reason);
      
      applyCors(req, res);
      
      res.status(200).json(data);
    }

  } catch (error) {
    if (billingJob && !billingJob.replay && !billingSettled) {
      try { await finishGeneration(billingJob, false); }
      catch { return res.status(503).json({ error: 'credits_unavailable' }); }
    }
    if (res.destroyed || disconnected.signal.aborted) return;
    if (error instanceof BillingError) return res.status(error.status).json({ error: error.message });
    console.error('Serverless function error:', error);
    
    if (res.headersSent) {
      if (!res.writableEnded) res.end(`event: error\ndata: ${JSON.stringify({ error: 'generation_interrupted' })}\n\n`);
      return;
    }

    // CORS headers for errors
    applyCors(req, res);
    
    res.status(500).json({ 
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  } finally { telemetry?.finish(); }
}
