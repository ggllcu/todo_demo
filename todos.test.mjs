import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createTodoStore } from './todos.mjs';

async function tempDbPath(t) {
  const dir = await mkdtemp(join(tmpdir(), 'todo-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'todo.db');
}

test('a new store lists empty', async (t) => {
  const store = createTodoStore(await tempDbPath(t));
  t.after(() => store.close());

  assert.deepEqual(store.list(), []);
});

test('add returns the created row with id, text and done: false', async (t) => {
  const store = createTodoStore(await tempDbPath(t));
  t.after(() => store.close());

  const todo = store.add('Buy groceries');

  assert.equal(typeof todo.id, 'number');
  assert.equal(todo.text, 'Buy groceries');
  assert.equal(todo.done, false);
});

test('list returns rows in insertion order', async (t) => {
  const store = createTodoStore(await tempDbPath(t));
  t.after(() => store.close());

  store.add('first');
  store.add('second');
  store.add('third');

  assert.deepEqual(
    store.list().map((todo) => todo.text),
    ['first', 'second', 'third'],
  );
});

test('setDone flips done both ways and returns the updated row', async (t) => {
  const store = createTodoStore(await tempDbPath(t));
  t.after(() => store.close());

  const todo = store.add('Walk the dog');

  const done = store.setDone(todo.id, true);
  assert.deepEqual(done, { id: todo.id, text: 'Walk the dog', done: true });
  assert.deepEqual(store.list(), [done]);

  const undone = store.setDone(todo.id, false);
  assert.deepEqual(undone, { id: todo.id, text: 'Walk the dog', done: false });
  assert.deepEqual(store.list(), [undone]);
});

test('remove deletes the row', async (t) => {
  const store = createTodoStore(await tempDbPath(t));
  t.after(() => store.close());

  const keep = store.add('keep me');
  const drop = store.add('drop me');

  const result = store.remove(drop.id);
  assert.ok(result);
  assert.deepEqual(store.list(), [keep]);
});

test('an unknown id reports not-found', async (t) => {
  const store = createTodoStore(await tempDbPath(t));
  t.after(() => store.close());

  const todo = store.add('still here');

  assert.ok(!store.setDone(todo.id + 100, true));
  assert.ok(!store.remove(todo.id + 100));
  assert.deepEqual(store.list(), [todo]);
});

test('reopening the same file keeps the data', async (t) => {
  const dbPath = await tempDbPath(t);

  const first = createTodoStore(dbPath);
  const added = first.add('persisted');
  first.setDone(added.id, true);
  first.close();

  const second = createTodoStore(dbPath);
  t.after(() => second.close());

  assert.deepEqual(second.list(), [{ id: added.id, text: 'persisted', done: true }]);
});
