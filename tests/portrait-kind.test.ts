import test from 'node:test';
import assert from 'node:assert/strict';
import { isSamplePortrait } from '../src/utils/portraitKind';
import { RACE_GENDER_IMAGE_MAP } from '../src/constants/contants';

test('paid portraits stay visible after reload, including legacy saves without a kind flag', () => {
  assert.equal(isSamplePortrait({ imageKind: 'generated', imageUrl: 'https://storage.example.test/paid.png' }), false);
  assert.equal(isSamplePortrait({ imageUrl: 'https://storage.example.test/legacy-paid.png' }), false);
  const sample = Object.values(RACE_GENDER_IMAGE_MAP).flatMap(genders => Object.values(genders).flat())[0];
  assert.equal(isSamplePortrait({ imageUrl: sample }), true);
  assert.equal(isSamplePortrait({ imageKind: 'sample', imageUrl: sample }), true);
});
