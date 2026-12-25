import { logEvent } from './eventLogger';
import { usePaymentStore } from '../stores/usePaymentStore';
import { failureReason } from '../utils/failureReason';

export type GenerationStage = 'start' | 'question' | 'choice' | 'ending';

/**
 * Records that a player saw a failed story turn, so an outage shows up in the
 * event data. Only a coarse reason is sent: never prompts or raw error text.
 */
export function reportGenerationFailure(stage: GenerationStage, age: number, error: unknown): void {
  const { anonId, kidId } = usePaymentStore.getState();
  if (anonId && kidId) void logEvent(anonId, kidId, 'generation_failed', { stage, age, reason: failureReason(error) });
}
