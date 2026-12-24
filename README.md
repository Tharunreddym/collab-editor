# Collab Editor

A code editor that several people use at the same time. Everyone sees every change and every cursor, typing goes on without a connection, and the whole history can be played back.

![Three people editing the same file](docs/editor.png)

## Why it is hard

Two people type in the same place at the same moment. Each screen already shows its own change, the network delivers the other one later, and there may be several servers. Everyone must still end with the same text, and nobody's typing may disappear.

The first version of this project did not manage that. Five people typed 200 characters at once, the server confirmed all 200, and one was saved. This is how it works now:

| Problem | Answer | Where |
|---|---|---|
| Two changes start from the same text | Operational transform. Both orders give the same result | [`server/src/ot/text.js`](server/src/ot/text.js) |
| Two changes reach one server together | A queue per document. One change is finished before the next starts | [`document.js`](server/src/rooms/document.js) |
| Two servers accept a change at the same time | The database decides. The primary key is (room, version), so one insert wins and the other server transforms again | [`document.js`](server/src/rooms/document.js) |
| One busy server wins every time | After three lost races, a server takes a lock in PostgreSQL that works as a queue | [`store.js`](server/src/rooms/store.js) |
| The connection drops after sending | The change goes out again with the same number. A unique key stores it only once | [`session.js`](client/src/collab/session.js) |
| A server crashes | A change is confirmed only after it is in PostgreSQL | [`document.js`](server/src/rooms/document.js) |

Redis only passes news between servers. If a message gets lost, the servers still agree, because the database holds the order.

## How it is tested

`npm run simulate` starts several servers and many clients that type, delete and lose their connection at random. At the end every screen and the database must hold the same text.

```bash
npm run simulate -- --people=100 --edits=40 --servers=4
```

One run on a two-core machine: 100 people, 4 servers, 4,131 changes and 131 dropped connections in 2.5 seconds. Every text was the same. Half of the changes were confirmed within 425 ms. With 30 people on 3 servers it was 30 to 45 ms. The clients run on the same machine as the servers, so real numbers depend on your hardware.

There are also 40,000 random checks of the transform code, tests against a real PostgreSQL and Redis, and browser tests with two people in two browsers. CI runs all of them, and the simulation gets a new random seed each time.

## What it does

* **Live cursors** with names and selections
* **Offline typing.** Changes wait in the browser and merge when the connection is back
* **History.** Play back how a file was written, see who changed what and restore any version
* **Undo** takes back your own changes only
* **Rooms** that are public or private, with owners, editors and viewers
* **Run JavaScript** in a sandbox without access to the page, your login or the network. Endless loops are stopped
* **Highlighting** for JavaScript, TypeScript, Python, Rust, HTML and CSS

![Playing back the history of a file](docs/history.png)

## Start it

With Docker:

```bash
echo "JWT_SECRET=$(openssl rand -hex 32)" > .env
docker compose up --build -d --wait
docker compose exec server node src/db/seed.js   # optional demo account
```

Open http://localhost. The demo account is `demo@example.com` with the password `password123`. Add `--scale server=3` to the second command to run three servers.

For development you need Node 20.11 or newer:

```bash
cp .env.example .env            # and fill in JWT_SECRET
docker compose up -d postgres redis
npm install
npm run db:migrate && npm run db:seed
npm run dev                     # http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm test` | Unit and server tests. Needs PostgreSQL, uses Redis if `REDIS_URL` is set |
| `npm run simulate` | The random simulation |
| `npm run e2e --workspace=client` | Browser tests against a running app |
| `npm run ot:sync` | Copies the transform code to the client. A test fails when the two copies differ |

## Messages

The browser opens `/ws` and speaks JSON. The token travels in the first message, not in the address, so it never lands in access logs.

| Direction | Message |
|---|---|
| to the server | `{ type: "join", token, room, clientId, revision }` |
| to the client | `{ type: "joined", revision, role, operations }`, or `doc` instead of `operations` for a new client |
| to the server | `{ type: "op", seq, revision, op }` |
| to the client | `{ type: "op", revision, op, clientId, seq, username }`. Your own change coming back is the confirmation |
| both | `{ type: "cursor", anchor, head, revision }` |
| to the client | `{ type: "presence", members }` |

A change describes the whole text: `[5, "abc", -2]` keeps 5 characters, inserts `abc` and deletes 2.

## Settings

| Variable | Default | |
|---|---|---|
| `JWT_SECRET` | none in production | Signs logins |
| `DATABASE_URL` | local `collab` database | PostgreSQL |
| `DATABASE_SSL` | on in production | `false` for a database without TLS |
| `REDIS_URL` | empty | Needed for more than one server |
| `CLIENT_URL` | `http://localhost:5173` | Address of the web page, for CORS |
| `VITE_API_URL` | same address | Address of the server, set when building the client |

`render.yaml` and `railway.toml` hold settings for Render and Railway. They have not been tested since the rewrite.

## Limits

* A room lives in memory while someone has it open. A document can have up to one million characters.
* The history player loads about the last thousand changes.
* Anyone with an account can open a public room and edit it.
