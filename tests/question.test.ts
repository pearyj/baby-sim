import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeQuestion } from '../src/utils/normalizeQuestion';
import type { Question } from '../src/types/game';

const valid = (): Question => ({ question: 'What do you do?', isExtremeEvent: false,
  options: ['A', 'B', 'C', 'D'].map(id => ({ id, text: `Choose ${id}`, financeDelta: 0, maritalDelta: 0 })) });
test('model stat changes stay within game rules and single parents have no partner stat', () => {
  const question = valid();
  question.options[0].financeDelta = -3;
  question.options[0].maritalDelta = 1;
  question.options[1].financeDelta = Infinity;
  const normalized = normalizeQuestion(question, true);
  assert.equal(normalized.options[0].financeDelta, -2);
  assert.equal(normalized.options[0].maritalDelta, 0);
  assert.equal(normalized.options[1].financeDelta, 0);
  assert.equal(question.options[0].financeDelta, -3);
});
test('numeric or duplicate model options are rejected before the game can use them', () => {
  assert.throws(() => normalizeQuestion({ ...valid(), options: [1, 0, 0, 0] } as unknown as Question));
  const question = valid(); question.options[1].id = 'A';
  assert.throws(() => normalizeQuestion(question));
  assert.throws(() => normalizeQuestion({ ...valid(), options: valid().options.slice(0, 3) }));
});
