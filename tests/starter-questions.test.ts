import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_QUESTIONS, starterQuestion, type StarterLanguage } from '../src/data/starterQuestions';
import { QUICK_PICKS, scenarioPrompt } from '../src/data/scenarios';
import { normalizeQuestion } from '../src/utils/normalizeQuestion';

test('every starter question is playable, named, and equivalent across languages', () => {
  const languages = Object.keys(STARTER_QUESTIONS) as StarterLanguage[];
  assert.deepEqual(languages.sort(), ['en', 'es', 'ja', 'zh']);
  for (const language of languages) {
    const pool = STARTER_QUESTIONS[language];
    assert.equal(pool.length, STARTER_QUESTIONS.en.length);
    pool.forEach((_, index) => {
      const question = normalizeQuestion(starterQuestion(language, 'Hana', (index + 0.5) / pool.length));
      assert.equal(question.id, `starter-${index}`);
      assert.match(question.question, /Hana/);
      assert.doesNotMatch(JSON.stringify(question), /\{\{|\}\}/);
      // Stat effects survive the game's limits and match the English original.
      assert.deepEqual(question.options.map(o => [o.financeDelta, o.maritalDelta]), STARTER_QUESTIONS.en[index].options.map(o => [o[1], o[2]]));
    });
  }
});
test('starter questions tolerate edge picks, unknown languages, and single parents', () => {
  assert.equal(starterQuestion('fr', 'Leo', 1).question, starterQuestion('en', 'Leo', 0.999).question);
  assert.match(starterQuestion('en', '$& Jr', 0).question, /^\$& Jr has woken/);
  for (const option of normalizeQuestion(starterQuestion('en', 'Leo', 0), true).options) assert.equal(option.maritalDelta, 0);
});
test('quick picks are translated and never select the paid style', () => {
  assert.ok(QUICK_PICKS.length >= 3);
  for (const scenario of QUICK_PICKS) {
    assert.notEqual(scenario.style, 'ultra');
    assert.equal(new Set(['en', 'zh', 'ja', 'es'].map(language => scenarioPrompt(scenario, language))).size, 4);
    assert.equal(Object.values(scenario.label!).filter(Boolean).length, 4);
  }
});
