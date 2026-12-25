import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInitialResponse, normalizeOutcomeResponse } from '../src/utils/normalizeGameResponse';
import { applyChoiceStats } from '../src/utils/choiceStats';

const family = { player: { gender: 'female', age: 30 }, child: { name: 'Hana', gender: 'female', age: 0 }, playerDescription: 'A nurse in Osaka.', childDescription: 'Hana is deaf and loves astronomy.', finance: 0, isSingleParent: true };
test('initialization preserves bankruptcy and single-parent facts, and rejects unusable profiles', () => {
  const result = normalizeInitialResponse(family);
  assert.equal(result.finance, 0); assert.equal(result.child.age, 1); assert.equal(result.isSingleParent, true);
  assert.throws(() => normalizeInitialResponse({ ...family, child: {} }));
  assert.throws(() => normalizeInitialResponse({ ...family, finance: NaN }));
  assert.throws(() => normalizeInitialResponse({ ...family, isSingleParent: 'false' }));
});
test('an empty outcome cannot advance the game; age 17 never adds an extra question', () => {
  assert.throws(() => normalizeOutcomeResponse({ outcome: '' }, 6, false));
  assert.deepEqual(normalizeOutcomeResponse({ outcome: 'Hana signs her thanks.', nextQuestion: { invalid: true } }, 17, true), { outcome: 'Hana signs her thanks.', isEnding: true });
});
test('choice rules protect the early years, distinguish zero from legacy cost, and bound recovery', () => {
  const state = { finance: 5, marital: 5, isSingleParent: true };
  assert.deepEqual(applyChoiceStats(state, { id: 'A', text: 'Try', financeDelta: -2, maritalDelta: -2 }, 5), { finance: 5, marital: 5 });
  assert.deepEqual(applyChoiceStats(state, { id: 'A', text: 'Try', financeDelta: 0, cost: 2 }, 8), { finance: 5, marital: 5 });
  assert.deepEqual(applyChoiceStats({ ...state, finance: 0 }, { id: 'A', text: 'Recover', financeDelta: 2, isRecovery: true }, 8), { finance: 4, marital: 5 });
});
