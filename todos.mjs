import { DatabaseSync } from 'node:sqlite';

export function createTodoStore(dbPath) {
  const db = new DatabaseSync(dbPath);

  db.exec(`
    CREATE TABLE IF NOT EXISTS todos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0
    )
  `);

  const listStmt = db.prepare('SELECT id, text, done FROM todos ORDER BY id ASC');
  const addStmt = db.prepare('INSERT INTO todos (text) VALUES (?)');
  const getStmt = db.prepare('SELECT id, text, done FROM todos WHERE id = ?');
  const setDoneStmt = db.prepare('UPDATE todos SET done = ? WHERE id = ?');
  const removeStmt = db.prepare('DELETE FROM todos WHERE id = ?');

  function toTodo(row) {
    return { id: Number(row.id), text: row.text, done: Boolean(row.done) };
  }

  return {
    list() {
      return listStmt.all().map(toTodo);
    },

    add(text) {
      const result = addStmt.run(text);
      return { id: Number(result.lastInsertRowid), text, done: false };
    },

    setDone(id, done) {
      const result = setDoneStmt.run(done ? 1 : 0, id);
      if (result.changes === 0) return null;
      const row = getStmt.get(id);
      return row ? toTodo(row) : null;
    },

    remove(id) {
      const result = removeStmt.run(id);
      return result.changes > 0;
    },

    close() {
      db.close();
    },
  };
}
