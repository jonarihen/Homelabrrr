import test from 'node:test';
import assert from 'node:assert/strict';
import { codeText, failureText } from './energyErrors.js';

const answer = (error) => ({ response: { data: { error } } });

test('a known code becomes a sentence', () => {
  assert.match(failureText(answer('INVALID_RATE'), 'Could not save it.'), /0,125/);
  assert.equal(failureText(answer('Cannot finalize an open month'), 'Could not finalize it.'), 'This month is not over yet.');
  assert.equal(codeText('TARIFF_TAX_MISSING'), 'No electricity tax covers this hour.');
  assert.equal(codeText('RATE_LIMIT'), codeText('RATE_LIMITED'));
});
test('an unknown code is added to what did not work, never shown as it is', () => {
  assert.equal(failureText(answer('SOMETHING_NEW'), 'Could not save it.'), 'Could not save it (something new).');
  assert.equal(codeText('HTTP_503'), 'Http 503');
});
test('a sentence from the server and no answer at all', () => {
  assert.equal(failureText(answer('Paused must be a boolean'), 'Could not save it.'), 'Paused must be a boolean');
  assert.equal(failureText(new Error('Network Error'), 'Could not save it.'), 'Could not save it.');
});
