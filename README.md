# Krikbuzz Live

A real-time cricket match centre. One Node service serves the API and the React app, with Postgres behind it.

**Status:** phase 1 (accounts, roles, deploy setup). Live matches come next.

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

To test a deployed site instead of a local server, set `BASE_URL`. This creates a few accounts there and skips the two tests that need the database.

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

Errors always look like `{ "error": "..." }`.

## Decisions

- Roles are checked on the server against the database on every request. Sign-up ignores any `role` the client sends.
- Passwords are hashed with Node's built-in scrypt. Tokens are JWTs that last 7 days.
- The admin account comes from environment variables. Its password is reset to that value on every start.
