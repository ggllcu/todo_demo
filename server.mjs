import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createTodoStore } from './todos.mjs';

const DEFAULT_PORT = 3000;
const DEFAULT_DB_PATH = './todo.db';
const INDEX_PATH = fileURLToPath(new URL('./index.html', import.meta.url));

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function handleRequest(req, res, store) {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  const method = req.method ?? 'GET';

  if (pathname === '/' && method === 'GET') {
    const html = await readFile(INDEX_PATH);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': html.length,
    });
    res.end(html);
    return;
  }

  if (pathname === '/api/todos') {
    if (method === 'GET') {
      sendJson(res, 200, store.list());
      return;
    }

    if (method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.ok || !isPlainObject(body.value) || typeof body.value.text !== 'string') {
        sendJson(res, 400, { error: 'Body must be JSON with a text field' });
        return;
      }
      const text = body.value.text.trim();
      if (text === '') {
        sendJson(res, 400, { error: 'Text must not be empty' });
        return;
      }
      sendJson(res, 201, store.add(text));
      return;
    }
  }

  const todoMatch = /^\/api\/todos\/(\d+)$/.exec(pathname);
  if (todoMatch) {
    const id = Number(todoMatch[1]);

    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      if (!body.ok || !isPlainObject(body.value) || typeof body.value.done !== 'boolean') {
        sendJson(res, 400, { error: 'Body must be JSON with a boolean done field' });
        return;
      }
      const todo = store.setDone(id, body.value.done);
      if (!todo) {
        sendJson(res, 404, { error: 'Todo not found' });
        return;
      }
      sendJson(res, 200, todo);
      return;
    }

    if (method === 'DELETE') {
      if (!store.remove(id)) {
        sendJson(res, 404, { error: 'Todo not found' });
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }
  }

  sendJson(res, 404, { error: 'Not found' });
}

export function createServer({ dbPath = process.env.TODO_DB ?? DEFAULT_DB_PATH } = {}) {
  const store = createTodoStore(dbPath);
  let storeClosed = false;

  const server = http.createServer((req, res) => {
    handleRequest(req, res, store).catch(() => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal server error' });
      } else {
        res.end();
      }
    });
  });

  server.on('close', () => {
    if (!storeClosed) {
      storeClosed = true;
      store.close();
    }
  });

  return server;
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  const dbPath = process.env.TODO_DB ?? DEFAULT_DB_PATH;
  const server = createServer({ dbPath });

  server.listen(port, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`Todo server listening on http://localhost:${actualPort}`);
  });

  process.on('SIGINT', () => {
    server.close(() => process.exit(0));
  });
}
