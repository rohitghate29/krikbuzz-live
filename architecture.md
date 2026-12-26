# Architecture

How Krikbuzz Live is put together, what it stores, and why it was built this way. The [README](README.md) covers setup, the API and the rules of the game.

- [System diagram](#system-diagram)
- [Parts](#parts)
- [Main flows](#main-flows)
- [Data model](#data-model)
- [Trade-offs](#trade-offs)
- [When something fails](#when-something-fails)
- [Security](#security)
- [Scaling](#scaling)

## Goals

1. Every fan sees each ball within a second.
2. A fan who loses the network gets every missed ball, in order.
3. The AI never puts a wrong number in front of a fan, and never delays a ball.
4. The whole app runs on free hosting and free AI limits.

## System diagram

```mermaid
flowchart TB
  subgraph Phone["Fan's browser"]
    UI["React app<br/>score, predictions, chat, Ask"]
    SW["Service worker<br/>offline page, wicket alerts"]
  end

  subgraph Node["Node server (one or more instances)"]
    API["Express API<br/>also serves the website"]
    HUB["WebSocket hub<br/>live balls and replay"]
    SIM["Ball simulator<br/>one ball every 2.5 s"]
    AI["AI features<br/>commentary, Ask, moderation, summaries"]
    PUSH["Wicket alerts"]
  end

  DB[("Postgres")]
  REDIS[("Redis<br/>only for 2+ instances")]
  LLM["Groq, then Gemini"]
  PS["Browser push services"]

  UI -- "HTTPS" --> API
  UI <-- "WebSocket" --> HUB
  API --> DB
  API --> AI
  API -- "chat" --> HUB
  SIM -- "save first" --> DB
  SIM -- "then send" --> HUB
  SIM --> PUSH
  SIM -- "innings ended" --> AI
  HUB -- "replay" --> DB
  HUB <-- "other instances" --> REDIS
  AI --> LLM
  AI --> DB
  PUSH --> PS
  PS --> SW
```

It is one Node process and one database. Redis is added only when there is more than one instance. The live site runs one instance on Render with Postgres on Supabase.

## Parts

| Part | Job | Code |
|---|---|---|
| Scoring | Applies one ball to a match. The server and the browser run the same code | `shared/cricket.ts` |
| Simulator | Invents, scores and saves each ball | `server/simulator.ts`, `server/generator.ts` |
| Hub | Sends balls to fans and replays missed ones | `server/hub.ts` |
| Relay | Passes live messages between instances through Redis | `server/relay.ts` |
| Predictions | Locks overs, gives points, ranks fans | `server/predictions.ts` |
| Chat | Rate limit, moderation, then delivery | `server/chat.ts`, `server/moderation.ts` |
| AI | Commentary, questions and innings summaries | `server/commentary.ts`, `server/ask.ts`, `server/summary.ts` |
| Alerts | Sends wicket notifications | `server/push.ts` |
| Browser | Follows the match and reconnects | `web/src/followMatch.ts` |

**Stack:** TypeScript, React, Vite, Express, `ws`, Postgres, Redis, Zod.

## Main flows

### One ball, from bowled to seen

```mermaid
sequenceDiagram
  participant S as Simulator
  participant D as Postgres
  participant H as Hub
  participant F as Fans
  participant P as Push services

  S->>D: Lock the match that is due
  Note over S: Invent the ball, score it,<br/>pick a saved commentary line
  S->>D: Save the ball, points and new score
  D-->>S: Committed
  S->>H: Publish the ball
  H->>F: Send it, and pass it to other instances
  opt Wicket
    S->>P: Send alerts, without waiting
  end
  opt End of an over
    S->>D: Read the top ten
    S->>H: Publish the leaderboard
  end
```

The ball, the prediction points and the new score are saved in one transaction, so they can never disagree. Nothing in this path waits for the AI.

### A fan reconnects

```mermaid
sequenceDiagram
  participant F as Fan
  participant H as Hub
  participant D as Postgres

  F->>H: Connect with since=120
  Note over H: New balls for this fan<br/>are now held back
  H->>D: Every ball after 120
  D-->>H: 121 to 128
  H->>F: 121 to 128, in order
  H->>F: Held-back balls, skipping repeats
  Note over F,H: The fan is live again
```

If the hub ever sees a jump in `seq`, it fills the gap from Postgres in the same way.

### Where the AI is used

| Feature | When the AI runs | If the AI is down |
|---|---|---|
| Commentary | In the background, ahead of time | Saved lines are used. With none saved, a plain sentence |
| Ask the match | When a question is not a common one. It picks a query, and the server writes the answer | Common questions still work |
| Moderation | After the blocklist, for up to 1.5 seconds | The blocklist decides alone |
| Innings summary | After an innings, without holding up play | A plain headline and server-chosen highlights |

## Data model

```mermaid
erDiagram
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  matches ||--o{ balls : has
  matches ||--o{ predictions : has
  matches ||--o{ chat_messages : has
  matches ||--o{ innings_summaries : has
  matches ||--o{ push_subscriptions : has

  users {
    uuid id PK
    text email UK
    text name
    text password_hash
    text role "fan or admin"
    timestamptz created_at
  }
  matches {
    text id PK
    boolean running
    timestamptz next_ball_at
    integer last_seq
    jsonb state "full scorecard"
  }
  balls {
    text match_id PK, FK
    integer seq PK
    integer run_no
    jsonb message "exactly what fans receive"
  }
  predictions {
    text match_id PK, FK
    integer run_no PK
    integer innings PK
    integer over PK
    uuid user_id PK, FK
    text bucket
    integer over_runs "null until scored"
    integer points "null until scored"
  }
  chat_messages {
    integer id PK
    text match_id FK
    uuid user_id FK
    text text
    timestamptz created_at
  }
  innings_summaries {
    text match_id PK, FK
    integer run_no PK
    integer innings PK
    jsonb summary
  }
  push_subscriptions {
    text endpoint PK
    text match_id FK
    jsonb subscription
    timestamptz expires_at
    timestamptz last_sent_at
  }
```

Three tables stand alone:

| Table | Holds |
|---|---|
| `commentary_lines` | AI lines for each kind of ball, with gaps for the names |
| `rate_limits` | Recent chat and Ask attempts for each fan |
| `settings` | The keys that identify the site to push services |

**Worth knowing**

- `seq` counts up by one for each ball of a match and never resets. It is what makes replay possible.
- `run_no` says which playing of the match a row belongs to, because the demo repeats forever.
- `matches.state` can be rebuilt by replaying a match's balls. It is stored so that a fan joining needs one read, not a replay.
- The primary key of `predictions` is what stops a fan predicting an over twice, even with requests sent at the same instant.
- Only the last four demo matches keep their balls. The demo bowls about 34,000 a day.
- `server/schema.sql` runs on every start, and every statement in it is safe to repeat.

## Trade-offs

| Choice | Instead of | What we gain | What it costs |
|---|---|---|---|
| One Node service for everything | Separate services | One thing to deploy, and free to host | Parts cannot be scaled separately |
| Save a ball, then send it | Send first, save later | No fan sees a ball that could be lost. Replay and prediction locks can be trusted | Each ball waits for one database write |
| Postgres row lock to bowl each ball | Choosing one leader instance | Any instance can bowl, and one can stop without a handover | Every instance checks the database five times a second |
| Redis for speed, Postgres as the backup | Relying on Redis alone | If Redis stops, every ball still arrives | One extra query a second on each instance with fans connected |
| Scorecard stored as JSON | A table for each batter and bowler | One read and one write, in the same shape the scoring code uses | Statistics across many matches would be hard to query |
| The browser scores each ball itself | Sending the full scorecard every ball | Small messages, and a scorecard that always matches the server | Scoring code is part of the download |
| Plain WebSockets | Socket.IO | The simple contract the brief asks for, and any instance can take a fan | We wrote reconnecting and replay ourselves |
| Commentary lines written ahead and reused | An AI call for every ball | Instant, and fits free limits | Lines repeat, and cannot mention the state of the match |
| The AI picks a query, and the server answers | Letting the AI write the answer | Numbers always come from the data | Only the kinds of question on our list can be answered |
| Chat stays open if the AI is down | Blocking all chat | An outage does not silence fans | Abuse the blocklist does not know can get through |
| Leaderboard added up after each over | A running total for each fan | Simple, and always correct | Gets slow with very many predictions |
| Roles read from the database on every request | Trusting the role in the token | A changed role applies at once | One extra query for each logged-in request |

## When something fails

| Failure | What fans see | How it recovers |
|---|---|---|
| A fan loses the network | The last score, marked offline | The browser reconnects and replays missed balls |
| A connection dies silently | A short pause | The browser reconnects after 8 quiet seconds. The server drops dead connections with a ping every 25 seconds |
| One fan's connection is too slow | That fan is disconnected | They catch up on reconnecting. Nobody else is delayed |
| Redis goes down | Balls up to about a second late. Chat from other instances is missed | The hub finds new balls in Postgres |
| The AI is down or over its limit | Plain or reused lines | The other provider is tried, then the fallbacks above |
| The server restarts | "Reconnecting" for a moment | The match carries on from the last saved ball |
| Postgres goes down | The score stops | Bowling retries until it is back |

## Security

- Passwords are hashed with scrypt. Tokens are JWTs that last 7 days.
- Admin routes are checked on the server. Sign-up ignores any role that is sent.
- All input is checked with Zod, and every SQL value is passed as a parameter.
- Login, chat, Ask and alerts are rate limited.
- Alerts go only to known push services, so a fake subscription cannot aim the server at a private address.
- Secrets live in environment variables, never in the repo.
- AI providers never get a fan's name or email.

## Scaling

To grow, set `REDIS_URL` and add instances. No sticky sessions are needed. The tests cover two instances, including Redis going down.

What would break first at 100,000 fans, as an estimate and not a measurement:

1. **Chat**, because every message goes to every fan. Split fans into rooms.
2. **Everyone reconnecting at once**, because each fan reads the database. Keep the latest balls in memory.
3. **Connections**, because one process cannot hold them all. Add instances.
4. **The leaderboard**, because it is added up after each over. Keep a running total.

There is more on this in the [walkthrough notes](docs/walkthrough.md#what-breaks-first-at-100000-fans).
