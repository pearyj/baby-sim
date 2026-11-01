import { z } from 'zod';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

// Retrying a mutation requires an explicit, server-enforced idempotency key.
export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
  retryNetwork?: boolean;
}

export async function request<TSchema extends z.ZodTypeAny>(
  url: string,
  schema: TSchema,
  options: RequestOptions = {}
): Promise<z.infer<TSchema>> {
  const { method = 'GET', headers, body, signal, retryNetwork = method === 'GET' } = options;

  const finalHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(headers || {}),
  };

  const makeFetch = async () => {
    const res = await fetch(url, {
      method,
      headers: finalHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });

    const text = await res.text();
    if (!res.ok) {
      let message = res.statusText || 'Request failed';
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string') message = parsed.error;
      } catch { /* An HTML error page must not replace the status code. */ }
      throw new ApiError(res.status, message);
    }

    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new Error('Invalid JSON response');
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new Error('Response validation failed');
    }
    return parsed.data;
  };

  // Simple retry on network failure once
  try {
    return await makeFetch();
  } catch (err) {
    if (retryNetwork && !signal?.aborted && err instanceof TypeError) {
      return await makeFetch();
    }
    throw err;
  }
}

// Schemas
export const CreditInfoSchema = z.object({
  credits: z.number(),
  bypass: z.boolean().optional(),
});
export type CreditInfoDTO = z.infer<typeof CreditInfoSchema>;

export const ConsumeCreditSchema = z.object({
  ok: z.boolean().optional(),
  remaining: z.number().optional(),
  error: z.string().optional(),
});
export type ConsumeCreditDTO = z.infer<typeof ConsumeCreditSchema>;

export const CheckoutSessionResponseSchema = z.object({
  success: z.boolean(),
  sessionId: z.string().optional(),
  url: z.union([z.string(), z.null()]).optional(),
  clientSecret: z.union([z.string(), z.null()]).optional(),
  error: z.string().optional(),
  message: z.string().optional(),
});
export type CheckoutSessionResponseDTO = z.infer<typeof CheckoutSessionResponseSchema>;



export const CheckoutConfirmationSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('paid'), creditsAdded: z.number().positive(), remainingCredits: z.number().nonnegative() }),
  z.object({ status: z.enum(['open', 'processing', 'expired']) }),
]);
export type CheckoutConfirmation = z.infer<typeof CheckoutConfirmationSchema>;
