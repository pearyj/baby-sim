import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { extractEndingSections } from '../src/utils/endingSections';

test('portrait briefs use the actual ending sections in all four languages', () => {
  for (const language of ['en','zh','ja','es']) {
    const prompts = JSON.parse(fs.readFileSync(new URL(`../src/i18n/prompts/${language}.json`, import.meta.url), 'utf8'));
    const template = prompts.ending.formatPrefix;
    const summary = template.replace('{{childStatus}}','An aspiring **astronomer**.').replace('{{parentEvaluation}}','A supportive bond.').replace('{{futureOutlook}}','University begins.') + '\n<!-- story_style: watercolor -->';
    assert.deepEqual(extractEndingSections(summary, template), { childStatus: 'An aspiring **astronomer**.', parentEvaluation: 'A supportive bond.', futureOutlook: 'University begins.' });
    const crisis = prompts.outcome.bankruptcy;
    const example = JSON.parse(crisis.slice(crisis.lastIndexOf('\n{\n')));
    assert.equal(example.nextQuestion.options.length, 4, `${language}: financial recovery must remain playable`);
  }
});
