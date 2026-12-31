# To-do list

A small to-do list that runs locally, with no account and no npm dependencies. One HTML page
(`index.html`) talks to a small Node server (`server.mjs`) that stores the list in a SQLite
database file through the built-in `node:sqlite` module.

## Requirements

- [mise](https://mise.jdx.dev/)
- Node 24, pinned in `.mise.toml` (`node:sqlite` needs it)

## Run the app

```sh
mise install
node server.mjs
```

`mise install` installs the Node 24 pinned in `.mise.toml`. Then start the server and open
<http://localhost:3000> in a browser. Every browser that opens that address reads and writes
the same list; there is no live update, so another browser sees a change after a reload.

There are no npm dependencies and no build step: do not run `npm install`, and there is no
compile step.

## Configuration

| Variable  | Default     | Meaning                          |
| --------- | ----------- | -------------------------------- |
| `TODO_DB` | `./todo.db` | Path of the SQLite database file |
| `PORT`    | `3000`      | Port the server listens on       |

For example:

```sh
TODO_DB=./other.db PORT=4000 node server.mjs
```

The database file is created automatically if it does not exist.

## Tests

```sh
node --test
```

## Data

The database file lives at `./todo.db` (or the path in `TODO_DB`). The app has **no backup**:
deleting a to-do or changing data by mistake loses it, and there is no undo. Delete the file
to start with an empty list.
