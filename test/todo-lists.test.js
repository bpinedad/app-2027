const assert = require('node:assert/strict');
const test = require('node:test');
const { chooseTodoListId, normalizeTodoSections, orderTodoLists } = require('../todo-lists.js');

test('orders personal before work and preserves other lists afterward', () => {
  const input = [{ id: 'other' }, { id: 'work' }, { id: 'personal' }, { id: 'misc' }];

  assert.deepEqual(orderTodoLists(input).map(item => item.id), ['personal', 'work', 'other', 'misc']);
  assert.deepEqual(input.map(item => item.id), ['other', 'work', 'personal', 'misc']);
});

test('defaults to personal when the current selection is unavailable', () => {
  assert.equal(chooseTodoListId('work', [{ id: 'personal' }, { id: 'work' }]), 'work');
  assert.equal(chooseTodoListId('missing', [{ id: 'work' }, { id: 'personal' }]), 'personal');
  assert.equal(chooseTodoListId('missing', [{ id: 'work' }]), 'work');
});

test('normalizes legacy todo arrays into active and completed sections', () => {
  assert.deepEqual(normalizeTodoSections([
    { text: 'Prepare report', done: false },
    { text: 'Send report', done: true }
  ]), {
    active: [{ text: 'Prepare report', done: false, status: 'active' }],
    paused: [],
    completed: [{ text: 'Send report', done: true, status: 'completed' }]
  });
});

test('preserves section entries and completion metadata', () => {
  const completed = { text: 'Call the dentist', completedAt: '01/01/2027' };
  assert.deepEqual(normalizeTodoSections({ completed: [completed] }), {
    active: [],
    paused: [],
    completed: [{ ...completed, status: 'completed' }]
  });
});
