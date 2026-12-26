# Krikbuzz Live

A real-time cricket match centre. One Node service serves the API and the React app, with Postgres behind it.

**Live site:** https://krikbuzz-live-p761.onrender.com. It runs on a free plan, so the first visit can take about a minute.

**More:** [five-minute demo and likely questions](docs/walkthrough.md) · [AI usage log](docs/ai-usage.md) · [architecture page](docs/architecture.html) (download it and open it in a browser)

## Test Login

| Field | Value |
|---|---|
| Username / Email | testuser@kb.com |
| Password | `Test#1234` |

## Feature status

| | Feature | Status | In the app | Main code |
|---|---|---|---|---|
| M1 | Accounts, with fan and admin roles | Done | Account button | `server/auth.ts` |
| M2 | Live feed and scoreboard | Done | Live, Card | `shared/cricket.ts`, `server/simulator.ts` |
| M3 | Real-time delivery and missed balls | Done | Live | `server/hub.ts` |
| M4 | Predictions and live leaderboard | Done | Predict | `server/predictions.ts` |
| M5 | Fan chat, rate limit and AI moderation | Done | Chat | `server/chat.ts`, `server/moderation.ts` |
| M6 | AI commentary and "Ask the match" | Done | Live, Ask | `server/commentary.ts`, `server/ask.ts` |
| M7 | Mobile screens, loading and error states, accessibility basics | Done | Everywhere | `web/src` |
| G1 | Two server instances with Redis | Done and tested. The live site runs one instance | | `server/relay.ts` |
| G2 | AI innings summary with three highlights | Done | Live, after an innings | `server/summary.ts` |
| Bonus | Wicket notifications | Done | Bell button | `server/push.ts` |
| Bonus | Installable app with an offline scorecard | Done | Live, Card | `web/public/sw.js` |
| Bonus | "Ask the match" by voice | Done, in browsers with speech recognition | Ask | `web/src/voice.ts` |

Features beyond the problem statement are under [Extras](#extras), and what is not covered is under [Known limits](docs/walkthrough.md#known-limits).

## Run it locally

Needs Node 20.19 or newer to install. The project then runs on its own copy of Node 24. Docker is not needed.

```
npm install
npm run setup
npm run all
```

`npm run all` starts the database, builds the website and starts the app in one terminal. Ctrl+C stops everything, and a connection error or two while it stops is harmless. After the first time, `npm run all` is the only command needed.

To run the parts separately, use `npm run db` in one terminal, then `npm run build` and `npm start` in another.

Open http://localhost:3000. For live reload, keep `npm run db` running, run `npm run dev` and `npm run dev:web` in two terminals and open http://localhost:5173.

`npm run setup` writes `.env`, including the password for the local admin account.

## Test logins

Watching needs no login. Predictions, chat and Ask do.

| Role | Local | Live site |
|---|---|---|
| Fan | Choose **Create an account** and use any email, such as `judge@example.com`, with a password of at least 8 characters. No email is sent | The same |
| Admin | `ADMIN_EMAIL` and `ADMIN_PASSWORD` from your `.env`. `npm run setup` makes the password | Shared privately with the judges, because this repo is public |

There is no admin screen. To try the admin role, log in through `POST /api/auth/login`, then send the token as `Authorization: Bearer <token>` to `POST /api/matches/exhibition/simulate` with `{ "action": "ball" }`. A fan's token gets a 403.

## Test

```
npm run typecheck
npm test
```

To test a deployed site instead of a local server, set `BASE_URL`. This creates a few accounts there and skips the tests that need direct database access.

The two-instance tests use a small stand-in for Redis, or real Redis if `TEST_REDIS_URL` is set, as it is in CI.

To check real-time delivery, give a site address, a number of fans and a number of seconds:

```
npm run load-test -- http://localhost:3000 50 30
```

Several addresses separated by commas spread the fans over several instances. It connects the fans to the demo match, drops a fifth of them partway through, reconnects them, and fails if anyone misses a ball or if fans receive a ball more than a second apart.

To check the real AI, put a key in `.env` and run `npm run ai-check -- moderation`, `-- ask` or `-- commentary`. Each takes one to two minutes per provider, to stay inside free limits. The other tests use a stand-in for the AI, so they need no key.

## Deploy for free on Render and Supabase

1. Push the repo to GitHub.
2. On Supabase, create a project in Singapore. In the database settings, set the pool size to 20, so the old and new versions can both connect during a deploy.
3. Under **Connect**, copy the **Session pooler** link, put your password in it, and add `?uselibpqcompat=true&sslmode=require` to the end. The direct link needs IPv6 on the free plan.
4. On Render, choose **New > Blueprint** and pick the repo. `render.yaml` fills in the settings, makes a `JWT_SECRET`, and asks for the rest: `DATABASE_URL` is the link from step 3.
5. Run `npm run load-test -- https://<your app>.onrender.com 50 30`.

The free app sleeps after 15 minutes without visitors and takes about a minute to wake. The match stops while it sleeps and carries on from the next ball.

## Deploy on Railway

1. Create a project from the GitHub repo and add a Postgres database.
2. On the web service, set `DATABASE_URL` to `${{Postgres.DATABASE_URL}}`, and `JWT_SECRET` to a random string of at least 32 characters.
3. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to create the admin account.
4. Set `GROQ_API_KEY`, `GEMINI_API_KEY` or both to turn on the AI features.
5. To run more than one instance, add a Redis database, set `REDIS_URL` to `${{Redis.REDIS_URL}}`, and raise the number of replicas.
6. Generate a public domain, then open `/api/health`.

## API

| Endpoint | Access | Result |
|---|---|---|
| `GET /api/health` | Everyone | `{ "status": "ok" }` |
| `GET /api/time` | Everyone | `{ now }`, used to show how long balls take to arrive |
| `POST /api/auth/signup` | Everyone | 201 `{ token, user }`, 409 if the email is taken |
| `POST /api/auth/login` | Everyone | 200 `{ token, user }`, 401 if wrong, 429 after 10 failures |
| `GET /api/auth/me` | Logged in | `{ user }` |
| `GET /api/matches` | Everyone | `{ matches }` with the current scores |
| `GET /api/matches/:id` | Everyone | `{ match }` with the full scorecard |
| `GET /api/matches/:id/balls?since=<seq>` | Everyone | `{ balls }`, every stored ball after `seq`, in order |
| `POST /api/matches/:id/simulate` | Admin | `{ action }` is `start` (default), `stop` or `ball`. Stopping `demo` is a 409 |
| `POST /api/matches/:id/predictions` | Logged in | `{ innings, over, bucket }` gives 201 `{ prediction }`, or 409 if the over has started or was already predicted |
| `GET /api/matches/:id/predictions` | Logged in | `{ predictions }`, your last 20 |
| `GET /api/matches/:id/leaderboard` | Everyone | `{ leaderboard, me }`, the top 100 of the match that is on now, and your own row if you are logged in |
| `GET /api/matches/:id/chat` | Everyone | `{ messages }`, the last 50 |
| `POST /api/matches/:id/chat` | Logged in | `{ text }` gives 201 `{ message }`, 422 if it is abusive, or 429 after 5 messages in 10 seconds |
| `POST /api/matches/:id/ask` | Logged in | `{ question }` gives `{ answer, refused, figure }`, or 429 after 10 questions in a minute |
| `GET /api/push/key` | Everyone | `{ key }`, needed by the browser to subscribe |
| `POST /api/matches/:id/alerts` | Everyone | A browser push subscription. Turns on wicket alerts for 3 hours |
| `POST /api/matches/:id/alerts/stop` | Everyone | `{ endpoint }` turns them off |
| `GET /api/matches/:id/summaries` | Everyone | `{ summaries }`, the last four finished innings |

**Live feed:** connect a WebSocket to `/ws?matchId=<id>&since=<seq>`. No login is needed. Every ball is a message with `"type": "ball"` and the same content as the `balls` endpoint. After each over there is also a message with `"type": "leaderboard"` and the top ten. Chat arrives as `"type": "chat"` and innings summaries as `"type": "summary"`. Without `since`, only new balls are sent. An unknown match is refused with 404 and a bad `since` with 400.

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
- The browser starts from one full scorecard, then scores each ball itself with the same code as the server. If it ever sees a ball that does not fit, it reloads the scorecard.
- The browser reconnects after 0.5 to 15 seconds, at random so fans do not all return at once. It also reconnects if a live match goes quiet for 8 seconds, because a dead mobile connection often gives no error.
- Screen readers hear wickets, ends of overs and results only. Reading out every ball would never stop.
- Free hits, super overs, penalty runs and rain rules are not simulated. A tied match stays tied.

## Prediction rules

- Buckets are `0-5`, `6-10` and `11+`. All runs in the over count, extras included.
- 10 points for the right bucket, 3 for the one beside it, on either side.
- An over locks at its first delivery, even a wide. Any later over can be predicted, though the app only offers the next one.
- One prediction per fan per over, enforced by the database. It cannot be changed.
- If the innings ends partway through an over, the over is scored on the runs it had. An over that is never bowled gives no points.
- When the match repeats, the same over can be predicted again. The leaderboard counts only the match that is on now, so everyone starts level. Points from older matches stay in the database.
- Over 1 of a new match only opens for the 2.5 seconds after a result, because the demo has no breaks.

Why there is no lock race: a ball is shown to fans only after it is saved, and a prediction is accepted only if the saved match says its over has not started. So nobody can predict an over after seeing any of it.

## How the AI is stopped from inventing statistics

The AI never writes a number or a name that fans see. The large `figure` beside an answer is read out of the server's own sentence, so the two always agree.

**Ask the match**

1. Common questions such as "who is the top scorer?" are recognised without the AI.
2. For anything else, the AI only picks from a fixed list of queries, such as `topScorer` or `player`, and says which player, team or over is meant.
3. The server checks that the player, team and over exist, runs the query on the saved match, and writes the sentence itself.
4. If the AI picks nothing, or names someone who is not playing, the fan is told the data cannot answer that.

**Commentary**

1. The AI is told only the kind of ball, such as "the batter hit a four", and writes lines with gaps for the names.
2. Each line is checked. It is thrown away if it has a digit, a number or claim the ball does not support, a kind of shot, a fielding position, or an unknown gap.
3. When a ball is bowled, the server picks a saved line and fills in the names from the ball. This is instant, so the live feed never waits for the AI.

The latest line is shown under the score, and every line is in the ball-by-ball list, marked "AI".

Saved lines are reused because the demo bowls about 34,000 balls a day, more than free AI limits allow. A new database takes several minutes to collect its lines. Until then, and if there is no AI key, balls get a plain sentence instead, marked `"commentaryBy": "template"`.

The word check cannot catch every invented detail, such as "a clean strike". It does guarantee that no score or statistic comes from the AI.

**Innings summaries**

1. The server writes the possible highlights from the scorecard, with every number.
2. The AI picks the best three and writes one headline. The headline is refused if it has a number, a player's name, or a claim such as a record or a partnership. After two refusals, a plain headline is used.

## Running more than one instance

- Any instance can bowl the next ball. A database lock makes sure each ball is bowled once.
- Balls, chat, leaderboards and summaries go to the other instances through Redis.
- Balls do not depend on Redis. Each instance also checks the database once a second, so if Redis is down, fans get every ball up to about a second later. Chat and leaderboards from the other instance are missed until Redis returns.
- Chat and Ask limits are kept in Postgres, so they are shared. Limits on login and sign-up attempts are counted per instance.
- Plain WebSockets need no sticky sessions, and a fan can reconnect to any instance.

## Chat moderation

1. The rate limit comes first: 5 messages in any 10 seconds per fan. Blocked messages count, so nobody can flood the AI.
2. A blocklist catches clear abuse in English, Hinglish and Hindi, including disguises such as `f.u.c.k` and `b1tch`. Display names go through it too.
3. The AI judges everything else, because "he murdered that bowler" is fine and a polite-looking insult is not. The message is passed as data, and the prompt says to ignore any instructions in it.
4. If the AI does not answer within 1.5 seconds, the blocklist decides alone and chat stays open. This means some abuse can get through during an AI outage, or when the free quota runs out. In December 2026 the free limits were 10 requests a minute on Groq and 15 per model on Gemini.

Only the message text is sent to the AI provider, not the fan's name or email.

## Bonus features

- **Voice:** "Ask by voice" on the Ask tab listens for a question and reads the answer aloud. It uses the browser's own speech recognition, so the button is hidden where there is none. Some browsers, including Chrome, send the audio to their maker to turn it into text.
- **Offline app:** the site can be installed. The page is stored by a service worker (`web/public/sw.js`), and the latest score is saved on the phone every few seconds. With no network, the full scorecard still opens, marked with the time it is from.
- **Wicket alerts:** at most one every 2 minutes per fan, for 3 hours, because the demo loses wickets all day long. On an iPhone, the app must be added to the home screen first. The server only sends to known push services, so a fake subscription cannot aim it at other addresses.

Voice, installing and alerts need HTTPS, or `localhost`.

## Extras

- **Win chance:** each fan's browser plays out the rest of the match 400 times after every ball, so it costs the server nothing. Every fan sees the same figure.
- **What you missed:** a fan who misses six or more balls sees the score they left at, the score now, and the balls in between. On a tab other than Live, it is a line of text first.
- **Big moments:** a row of the latest wickets and boundaries and the biggest over. Tapping a wicket opens it in full.
- **Fours, sixes, wickets and ducks:** each has its own two-second animation behind the score. They are from LottieFiles, by Rahul, Siyad Km and Jill Vora, and their license is in `web/public/animations-license.txt`. They play even on devices set to reduce motion, because they are small and short. Everything else in the app respects that setting.
- **Full screen:** turning a phone on its side shows the score beside the chat. There is a button for it too.
- **Delivery time:** the number beside "Live" is how long the last ball took to arrive, corrected for the phone's clock.

## How a reconnecting fan gets missed balls

1. The client reconnects with the `seq` of the last ball it saw.
2. The server adds it to the match straight away, but holds back new balls for it.
3. It sends every stored ball after that `seq`, in order, then the held-back ones, skipping any already sent.
4. After that, balls go out live. If the server ever sees a jump in `seq`, it fills the gap from the database the same way.

A fan whose connection is too slow to keep up is disconnected, so they cannot delay others, and can catch up by reconnecting.
