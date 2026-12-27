import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesSuggestion, readSuggestions } from '../../apps/site/src/lib/suggestions.ts';

const graduate = { type: 'scholarship', levels: ['graduate'], disciplines: [], eligible_states: [], eligible_nationalities: ['NG'] };

test('suggestions normalise legacy country names without changing the stored profile', () => {
  const profile = JSON.stringify({ citizenship: ['NIGERIA'], level: 'nysc' });
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => key === 'gb.profile' ? profile : null,
  } });
  try {
    const choices = readSuggestions();
    assert.deepEqual(choices.citizenship, ['NG']);
    assert.ok(matchesSuggestion(graduate, choices));
    assert.ok(!matchesSuggestion({ ...graduate, eligible_nationalities: ['GH'] }, choices));
    assert.ok(!matchesSuggestion({ ...graduate, levels: ['100L'] }, choices));
  } finally {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('suggestions keep uncertain country details visible without disabling other filters', () => {
  const choices = { types: [], citizenship: ['GH'] };
  assert.ok(!matchesSuggestion(graduate, choices));
  assert.ok(matchesSuggestion(graduate, { ...choices, citizenship: ['GH', 'unknown'] }));
  assert.ok(matchesSuggestion({ ...graduate, eligible_nationalities: ['NGA'] }, choices));
  assert.ok(!matchesSuggestion(graduate, { types: ['job'], citizenship: ['unknown'] }));
});
