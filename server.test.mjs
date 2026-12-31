import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createServer } from './server.mjs';
import { createTodoStore } from './todos.mjs';

function cleanupContext(t) {
  const tasks = [];
  t.after(async () => {
    while (tasks.length > 0) {
      await tasks.pop()();
    }
  });
  return tasks;
}

async function tempDbPath(tasks) {
  const dir = await mkdtemp(join(tmpdir(), 'todo-server-test-'));
  tasks.push(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'todo.db');
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

function close(server) {
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

async function startServer(tasks, dbPath) {
  const server = createServer({ dbPath });
  tasks.push(() => close(server));
  const baseUrl = await listen(server);
  return { server, baseUrl };
}

async function request(baseUrl, path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, options);
  const raw = await res.text();
  let body = null;
  if (raw !== '') {
    try {
      body = JSON.parse(raw);
    } catch {
      body = undefined;
    }
  }
  return {
    status: res.status,
    contentType: res.headers.get('content-type'),
    raw,
    body,
  };
}

function postJson(baseUrl, path, payload) {
  return request(baseUrl, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

function patchJson(baseUrl, path, payload) {
  return request(baseUrl, path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

test('full lifecycle over HTTP: add, list, mark done, mark undone, delete', async (t) => {
  const tasks = cleanupContext(t);
  const { baseUrl } = await startServer(tasks, await tempDbPath(tasks));

  const empty = await request(baseUrl, '/api/todos');
  assert.equal(empty.status, 200);
  assert.match(empty.contentType, /^application\/json/);
  assert.deepEqual(empty.body, []);

  const created = await postJson(baseUrl, '/api/todos', { text: 'Buy groceries' });
  assert.equal(created.status, 201);
  assert.match(created.contentType, /^application\/json/);
  assert.equal(typeof created.body.id, 'number');
  assert.equal(created.body.text, 'Buy groceries');
  assert.equal(created.body.done, false);

  const listed = await request(baseUrl, '/api/todos');
  assert.equal(listed.status, 200);
  assert.match(listed.contentType, /^application\/json/);
  assert.deepEqual(listed.body, [created.body]);

  const done = await patchJson(baseUrl, `/api/todos/${created.body.id}`, { done: true });
  assert.equal(done.status, 200);
  assert.match(done.contentType, /^application\/json/);
  assert.deepEqual(done.body, { id: created.body.id, text: 'Buy groceries', done: true });

  const listedDone = await request(baseUrl, '/api/todos');
  assert.deepEqual(listedDone.body, [done.body]);

  const undone = await patchJson(baseUrl, `/api/todos/${created.body.id}`, { done: false });
  assert.equal(undone.status, 200);
  assert.match(undone.contentType, /^application\/json/);
  assert.deepEqual(undone.body, { id: created.body.id, text: 'Buy groceries', done: false });

  const listedUndone = await request(baseUrl, '/api/todos');
  assert.deepEqual(listedUndone.body, [undone.body]);

  const deleted = await request(baseUrl, `/api/todos/${created.body.id}`, {
    method: 'DELETE',
  });
  assert.equal(deleted.status, 204);
  assert.equal(deleted.raw, '');

  const afterDelete = await request(baseUrl, '/api/todos');
  assert.equal(afterDelete.status, 200);
  assert.match(afterDelete.contentType, /^application\/json/);
  assert.deepEqual(afterDelete.body, []);
});

test('error cases: empty text, bad JSON, bad done body, unknown id, unknown route', async (t) => {
  const tasks = cleanupContext(t);
  const { baseUrl } = await startServer(tasks, await tempDbPath(tasks));

  const emptyText = await postJson(baseUrl, '/api/todos', { text: '' });
  assert.equal(emptyText.status, 400);
  assert.match(emptyText.contentType, /^application\/json/);

  const whitespaceText = await postJson(baseUrl, '/api/todos', { text: '   \t\n ' });
  assert.equal(whitespaceText.status, 400);

  const missingText = await postJson(baseUrl, '/api/todos', {});
  assert.equal(missingText.status, 400);

  const nonStringText = await postJson(baseUrl, '/api/todos', { text: 42 });
  assert.equal(nonStringText.status, 400);

  const badJsonPost = await postJson(baseUrl, '/api/todos', '{"text": ');
  assert.equal(badJsonPost.status, 400);
  assert.match(badJsonPost.contentType, /^application\/json/);

  const created = await postJson(baseUrl, '/api/todos', { text: 'Keep me' });
  assert.equal(created.status, 201);
  const id = created.body.id;

  const badDone = await patchJson(baseUrl, `/api/todos/${id}`, { done: 'yes' });
  assert.equal(badDone.status, 400);
  assert.match(badDone.contentType, /^application\/json/);

  const missingDone = await patchJson(baseUrl, `/api/todos/${id}`, {});
  assert.equal(missingDone.status, 400);

  const badJsonPatch = await patchJson(baseUrl, `/api/todos/${id}`, 'not json');
  assert.equal(badJsonPatch.status, 400);

  const unknownPatch = await patchJson(baseUrl, `/api/todos/${id + 100}`, { done: true });
  assert.equal(unknownPatch.status, 404);
  assert.match(unknownPatch.contentType, /^application\/json/);

  const unknownDelete = await request(baseUrl, `/api/todos/${id + 100}`, {
    method: 'DELETE',
  });
  assert.equal(unknownDelete.status, 404);

  const unknownPath = await request(baseUrl, '/api/unknown');
  assert.equal(unknownPath.status, 404);
  assert.match(unknownPath.contentType, /^application\/json/);

  const otherUnknownPath = await request(baseUrl, '/nope');
  assert.equal(otherUnknownPath.status, 404);

  const wrongMethod = await request(baseUrl, '/api/todos', { method: 'PUT' });
  assert.equal(wrongMethod.status, 404);

  const stillThere = await request(baseUrl, '/api/todos');
  assert.equal(stillThere.status, 200);
  assert.deepEqual(stillThere.body, [created.body]);
});

test('two independent HTTP clients talking to one server see each other\'s writes', async (t) => {
  const tasks = cleanupContext(t);
  const { baseUrl } = await startServer(tasks, await tempDbPath(tasks));

  // Client A adds a to-do.
  const added = await postJson(baseUrl, '/api/todos', { text: 'Shared item' });
  assert.equal(added.status, 201);

  // Client B, with no live connection to the server, reloads the list and sees it.
  const seenByB = await request(baseUrl, '/api/todos');
  assert.equal(seenByB.status, 200);
  assert.deepEqual(seenByB.body, [added.body]);

  // Client B marks it done.
  const doneByB = await patchJson(baseUrl, `/api/todos/${added.body.id}`, { done: true });
  assert.equal(doneByB.status, 200);

  // Client A reloads and sees B's change.
  const seenByA = await request(baseUrl, '/api/todos');
  assert.deepEqual(seenByA.body, [doneByB.body]);

  // Client A deletes it; client B reloads and sees it gone.
  const deletedByA = await request(baseUrl, `/api/todos/${added.body.id}`, {
    method: 'DELETE',
  });
  assert.equal(deletedByA.status, 204);

  const finalByB = await request(baseUrl, '/api/todos');
  assert.deepEqual(finalByB.body, []);
});

test('restarting the server on the same DB path still shows the data', async (t) => {
  const tasks = cleanupContext(t);
  const dbPath = await tempDbPath(tasks);

  const first = await startServer(tasks, dbPath);
  const added = await postJson(first.baseUrl, '/api/todos', { text: 'Survives restart' });
  assert.equal(added.status, 201);
  const done = await patchJson(first.baseUrl, `/api/todos/${added.body.id}`, { done: true });
  assert.equal(done.status, 200);
  await close(first.server);

  const second = await startServer(tasks, dbPath);
  const listed = await request(second.baseUrl, '/api/todos');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body, [done.body]);
});

test('running server.mjs directly uses PORT and TODO_DB, and SIGINT closes the database', async (t) => {
  const tasks = cleanupContext(t);
  const dbPath = await tempDbPath(tasks);
  const serverPath = fileURLToPath(new URL('./server.mjs', import.meta.url));

  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, PORT: '0', TODO_DB: dbPath },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  tasks.push(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });

  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  const baseUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`server did not start in time\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 5000);
    child.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`server exited early with code ${code}\nstdout: ${stdout}\nstderr: ${stderr}`));
    });
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const match = /http:\/\/localhost:(\d+)/.exec(stdout);
      if (match) {
        clearTimeout(timeout);
        resolve(`http://127.0.0.1:${match[1]}`);
      }
    });
  });

  const created = await postJson(baseUrl, '/api/todos', { text: 'From direct run' });
  assert.equal(created.status, 201);

  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  child.kill('SIGINT');
  const { code } = await exited;
  assert.equal(code, 0, `expected a clean exit on SIGINT, stderr: ${stderr}`);

  const store = createTodoStore(dbPath);
  t.after(() => store.close());
  assert.deepEqual(store.list(), [created.body]);
});

test('GET / serves index.html as text/html', async (t) => {
  const tasks = cleanupContext(t);
  const { baseUrl } = await startServer(tasks, await tempDbPath(tasks));

  const expected = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const res = await request(baseUrl, '/');
  assert.equal(res.status, 200);
  assert.match(res.contentType, /^text\/html/);
  assert.equal(res.raw, expected);
});

test('index.html is self-contained, uses /api/todos, and has no live-update code', async () => {
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');

  assert.doesNotMatch(html, /<script[^>]*\bsrc\s*=/i);
  assert.doesNotMatch(html, /<link[^>]*\brel\s*=\s*["']?stylesheet/i);
  assert.match(html, /<style[\s>]/i);
  assert.match(html, /<script[\s>]/i);
  assert.match(html, /\/api\/todos/);
  assert.doesNotMatch(html, /\bEventSource\b/);
  assert.doesNotMatch(html, /\bWebSocket\b/);
  assert.doesNotMatch(html, /\bsetInterval\b/);
  assert.doesNotMatch(html, /sqlite/i);
  assert.doesNotMatch(html, /DatabaseSync/);
});
