import type { Question } from '../types/game';

// Provider JSON is untrusted until its playable structure has been checked.
export function normalizeQuestion(input: unknown, isSingleParent = false): Question {
  if (!input || typeof input !== 'object') throw new Error('Invalid question format received from API');
  const value = input as Record<string, unknown>;
  if (typeof value.question !== 'string' || !value.question.trim() || !Array.isArray(value.options) || value.options.length !== 4) {
    throw new Error('Invalid question format received from API');
  }
  const ids = new Set<string>(), texts = new Set<string>();
  const delta = (number: unknown) => typeof number === 'number' && Number.isFinite(number) ? Math.max(-2, Math.min(2, Math.round(number))) : 0;
  const options = value.options.map((input: unknown) => {
    if (!input || typeof input !== 'object') throw new Error('Invalid question options received from API');
    const option = input as Record<string, unknown>;
    if (typeof option.id !== 'string' || !option.id.trim() || ids.has(option.id.trim()) || typeof option.text !== 'string' || !option.text.trim() || texts.has(option.text.trim().toLowerCase())) {
      throw new Error('Invalid question options received from API');
    }
    ids.add(option.id.trim()); texts.add(option.text.trim().toLowerCase());
    return { ...option, id: option.id.trim(), text: option.text.trim(), cost: delta(option.cost), isRecovery: option.isRecovery === true,
      financeDelta: delta(option.financeDelta ?? option.cost), maritalDelta: isSingleParent ? 0 : delta(option.maritalDelta) };
  });
  return { ...value, id: typeof value.id === 'string' ? value.id : undefined, question: value.question.trim(), options, isExtremeEvent: value.isExtremeEvent === true };
}
