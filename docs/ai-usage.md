# AI usage log

How I used AI to build Krikbuzz Live, and how the finished app uses it.

## Tools

| Tool | Used for |
|---|---|
| Claude Code with Claude Opus 5.6 | The plan, code, tests, documentation, design mockups and architecture page |
| HyperFrames, run through Claude Code | The explainer video, `docs/how-krikbuzz-live-works.mp4` |

Claude wrote the code. I set the scope and order, chose the design, tried the app, asked for changes and deployed it. Commits written with Claude carry a `Co-Authored-By: Claude` line.

## Log

| Date | Asked for | AI produced | What I decided or checked |
|---|---|---|---|
| 23 Dec 2026 | A plan from the problem statement, with no code yet | Tech stack, architecture, feature list and ten build phases | Started each phase one at a time |
| 24 Dec 2026 | Phases 1 to 10 | Accounts, scoring, live feed, match screen, predictions, chat, AI features, bonus features, two-instance support and tests | Added the AI keys and asked for the AI features to be tested with them |
| 24 Dec 2026 | A diagram and video explaining the app, and one command to run it | `docs/architecture.html`, the explainer video and `npm run all` | Asked for each of these |
| 25 Dec 2026 | A new look, starting from wireframes | Mockups, then the "Night stage" design | Suggested JioHotstar as inspiration, and approved the screens before any code changed |
| 25 Dec 2026 | A different animation for fours, sixes, wickets and ducks | Animations behind the score | Picked the four LottieFiles animations, and found that the first version did not show them properly |
| 26 Dec 2026 | Free hosting | Settings and steps for Render and Supabase | Set up the accounts and deployed the app |
| 26 Dec 2026 | Where the AI commentary was, because it was hard to find | Two mockups, then a strip under the score and "AI" labels | Noticed the problem and chose the design |

## How AI-written code was checked

- `npm test` runs 79 tests, including the API contract, 50 fans receiving every ball within a second, and predictions sent ten times at once.
- The scoring tests play 300 random matches and recount every total without using the scoring code.
- `npm run ai-check` tries moderation, Ask and commentary against the real AI providers.
- `npm run load-test` measures delivery on a running site.
- Screens were checked by hand. There are no automated browser tests.

## Problems found and fixed

| Problem | Fix |
|---|---|
| One kind of ball that the AI found hard to describe held up commentary for all the others | Kinds that fail go to the back of the queue (`f5e07b2`) |
| Extra balls bowled by an admin could stall the demo match | The next ball is never due more than one gap away (`7ab1387`) |
| The four, six and wicket animations showed only their last part | I spotted it while trying the app, and it was corrected (`01119bf`) |
| AI commentary was too far down the page to notice | Shown under the score and labelled (`8104a8a`) |

## AI inside the app

The app uses Groq first and Gemini as a backup. The models are set in `server/llm.ts`.

| Feature | What the AI does | What it cannot do |
|---|---|---|
| Commentary | Writes reusable lines with gaps for the names | See or write a name or a score |
| Ask the match | Picks which stored query answers the question | Write the answer or any number in it |
| Chat moderation | Judges messages the blocklist does not catch | See the fan's name or email |
| Innings summary | Picks three highlights and writes a headline | Add a number or a player's name |

**Known limit:** the commentary check looks for certain words, so a line can still add a small detail that is not in the data, such as a batter "leaving" a ball. It cannot change a score.

The README explains these checks in [How the AI is stopped from inventing statistics](../README.md#how-the-ai-is-stopped-from-inventing-statistics).
