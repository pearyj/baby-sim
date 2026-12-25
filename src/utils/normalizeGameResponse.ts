import type { GameState } from '../types/game';
import { normalizeQuestion } from './normalizeQuestion';

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_generation');
  return value as Record<string, unknown>;
};
const text = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error('invalid_generation');
  return value.trim();
};
const stat = (value: unknown) => {
  if (value === undefined) return 5;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('invalid_generation');
  return Math.max(0, Math.min(10, Math.round(value)));
};

export function normalizeInitialResponse(input: unknown): GameState {
  const value = object(input), player = object(value.player), child = object(value.child);
  if (!['male', 'female', 'nonBinary'].includes(String(player.gender)) || !['male', 'female'].includes(String(child.gender)) ||
    typeof player.age !== 'number' || !Number.isFinite(player.age) || player.age < 0 || player.age > 10_000 ||
    (value.isSingleParent !== undefined && typeof value.isSingleParent !== 'boolean')) throw new Error('invalid_initialization');
  return {
    player: { ...player, gender: player.gender as GameState['player']['gender'], age: Math.round(player.age) },
    child: { ...child, name: text(child.name), gender: child.gender as GameState['child']['gender'], age: 1,
      haircolor: typeof child.haircolor === 'string' ? child.haircolor : '', race: typeof child.race === 'string' ? child.race : '' },
    playerDescription: text(value.playerDescription), childDescription: text(value.childDescription),
    finance: stat(value.finance), marital: stat(value.marital), isSingleParent: value.isSingleParent === true,
    history: [], currentQuestion: null, feedbackText: null, endingSummaryText: null,
  };
}

export function normalizeOutcomeResponse(input: unknown, childAge: number, isSingleParent: boolean) {
  const value = object(input);
  return { outcome: text(value.outcome),
    ...(value.nextQuestion && childAge < 17 ? { nextQuestion: normalizeQuestion(value.nextQuestion, isSingleParent) } : {}),
    ...(childAge >= 17 ? { isEnding: true } : {}),
  };
}
