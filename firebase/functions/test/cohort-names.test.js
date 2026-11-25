// node --test test/cohort-names.test.js   Names in emails (src/cohort/names.js, owner answer 4, 3 Nov 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstNameOfRecord, fullNameOf, nameFromEmail } from '../src/cohort/names.js';

test('a name comes from the record, else from the email address, never a generic word', () => {
  assert.equal(fullNameOf({ name: 'Asha Verma' }), 'Asha Verma');
  assert.equal(firstNameOfRecord({ name: ' Asha   Verma ' }), 'Asha');
  assert.equal(firstNameOfRecord({ firstName: 'Meera' }), 'Meera');
  assert.equal(fullNameOf({ email: 'asha.verma@example.org' }), 'Asha Verma');
  assert.equal(firstNameOfRecord(null, { email: 'rohan_k@example.org' }), 'Rohan');
  assert.equal(nameFromEmail('12345@example.org'), '');
  assert.equal(fullNameOf({}), '');
  assert.equal(firstNameOfRecord(undefined), '');
  // the first record with a name wins
  assert.equal(fullNameOf({ email: 'x.y@example.org' }, { name: 'Dev Nair' }), 'Dev Nair');
});
