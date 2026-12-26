# Walkthrough notes

## Five-minute demo

1. Open the live link on a phone. The match is already on. Point out the delivery time beside "Live".
2. Turn on flight mode for 20 seconds, then turn it off. The floodlights go off while you are away. Then the score catches up, and the app shows the balls you missed, if there were at least six.
3. Log in and pick a bucket on **Predict**, then lock it in. Wait for the over to end and watch the points arrive.
4. On **Chat**, send a normal message, then an abusive one. The second is blocked.
5. On **Ask**, try "Who is the top scorer?", then "How many runs did Virat Kohli make?". The first is answered and the second refused. Then ask something by voice.
6. Tap the bell to turn on wicket alerts. The next wicket sends one.
7. Turn the phone on its side for the full-screen score and chat.
8. Run `npm run load-test -- <live link> 50 30` and show the result.

## The three questions we were told to expect

### How does a reconnecting fan get missed balls?

- Every ball is saved with a sequence number before anyone sees it.
- The browser reconnects with the last number it has.
- The server first starts holding new balls for that fan, then sends the saved ones after that number, then the held ones, skipping repeats. So nothing falls between the replay and going live.
- If the server ever sees a jump in the numbers, it fills the gap from the database the same way.
- Code: `catchUp` in `server/hub.ts`. Test: "fans who join or return mid-over..." in `tests/realtime.test.ts`.

### How do you stop the AI from inventing stats?

- **Ask:** the AI only chooses which query to run. The server checks that the player, team and over exist, runs the query, and writes the sentence. Code: `answerQuery` in `server/ask.ts`.
- **Commentary:** the AI never sees names or scores. It writes lines with gaps, each line is checked, and the server fills in the names. Code: `problemWith` in `server/commentary.ts`.
- **Summaries:** the server writes the highlights. The AI picks three and writes a headline without numbers or player names.
- **Be open about this:** commentary lines are reused, because the demo bowls about 34,000 balls a day and free AI limits do not allow a call for each. The word check can also miss a small flourish, such as "a clean strike". It cannot let through a wrong score.

### What breaks first at 100,000 fans?

These are estimates, not measurements. The most tested here is 500 fans on one computer.

1. **Chat.** Every message goes to every fan. 100 messages a second to 100,000 fans is 10 million sends a second. Fix: split fans into rooms, or show each fan a sample.
2. **Everyone reconnecting at once**, for example after a release. Each one reads the database. Browsers already wait a random time, up to 15 seconds. Next fix: keep the latest balls in memory.
3. **Connections.** One Node process cannot hold them all, so add instances. Redis already links them, and any fan can use any instance.
4. **The leaderboard**, which adds up every prediction of the match after each over. Fix: keep a running total per fan.
5. **The free AI limits**, which chat moderation would pass almost at once. Fix: a paid plan. Until then, the blocklist decides alone.

Balls themselves are cheap: one small message to each fan every 2.5 seconds.

## Other likely questions

- **Why no lock race on predictions?** A ball is shown only after it is saved, and a prediction counts only if the saved match says its over has not started. So nobody can predict an over after seeing any of it.
- **What if two servers bowl at once?** A database row lock lets only one bowl each ball.
- **What if Redis goes down?** Each server also checks the database once a second, so balls still arrive. Chat from the other server is missed until Redis is back.
- **How is the score known to be right?** The tests play 300 random matches and recount every total from the balls without using the scoring code.
- **How is the win chance worked out?** Each fan's browser plays out the rest of the match 400 times. Checked over about 4,000 simulated matches, the figures were within about 2 points: teams given 92% won 91% of the time, and teams given 60% won 59%.

## Known limits

- Free hits, super overs and rain rules are not simulated.
- Only the last four demo matches are kept ball by ball.
- If the AI is down or over its limit, abuse that the blocklist does not know can get through.
- Limits on login and sign-up attempts are counted per server.
