# Krikbuzz Live

A real-time cricket match centre. One Node service serves the API and the React app, with Postgres behind it.

**Status:** phase 2 (accounts, scoring, always-live demo match). WebSockets come next.

## Run it locally

Needs Node 20.19 or newer to install. The project then runs on its own copy of Node 24. Docker is not needed.

```
npm install
npm run setup
npm run db
```

Leave `npm run db` running. In a second terminal:

```
npm run build
npm start
```

Open http://localhost:3000. For live reload, run `npm run dev` and `npm run dev:web` in two terminals and open http://localhost:5173.

`npm run setup` writes `.env`, including the password for the local admin account.

## Test

```
npm run typecheck
npm test
```

To test a deployed site instead of a local server, set `BASE_URL`. This creates a few accounts there and skips the tests that need direct database access.

## Deploy on Railway

1. Create a project from the GitHub repo and add a Postgres database.
2. On the web service, set `DATABASE_URL` to `${{Postgres.DATABASE_URL}}`, and `JWT_SECRET` to a random string of at least 32 characters.
3. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to create the admin account.
4. Generate a public domain, then open `/api/health`.

## API

| Endpoint | Access | Result |
|---|---|---|
| `GET /api/health` | Everyone | `{ "status": "ok" }` |
| `POST /api/auth/signup` | Everyone | 201 `{ token, user }`, 409 if the email is taken |
| `POST /api/auth/login` | Everyone | 200 `{ token, user }`, 401 if wrong, 429 after 10 failures |
| `GET /api/auth/me` | Logged in | `{ user }` |
| `GET /api/matches` | Everyone | `{ matches }` with the current scores |
| `GET /api/matches/:id` | Everyone | `{ match }` with the full scorecard |
| `GET /api/matches/:id/balls?since=<seq>` | Everyone | `{ balls }`, every stored ball after `seq`, in order |
| `POST /api/matches/:id/simulate` | Admin | `{ action }` is `start` (default), `stop` or `ball`. Stopping `demo` is a 409 |

Errors always look like `{ "error": "..." }`.

## Decisions

- Roles are checked on the server against the database on every request. Sign-up ignores any `role` the client sends.
- Passwords are hashed with Node's built-in scrypt. Tokens are JWTs that last 7 days.
- The admin account comes from environment variables. Its password is reset to that value on every start.
- `shared/cricket.ts` is the only scoring code. Replaying the stored balls through it rebuilds the exact scorecard.
- The demo bowls every 2.5 seconds and goes straight into the next match, so `runNo` says which playing of the match a ball belongs to. `seq` never resets.
- Balls are saved before anyone sees them. A database row lock means several server instances can run and each ball is still bowled once.
- The last four demo matches are kept. Older balls are deleted to stop the table growing without limit.
- Overs and balls are numbered from 1. Runs in an over include extras.
- Free hits, super overs, penalty runs and rain rules are not simulated. A tied match stays tied.
