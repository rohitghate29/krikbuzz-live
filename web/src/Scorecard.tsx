import { formatOvers, runRate, type Match } from '../../shared/cricket.ts'

export function Scorecard({ match }: { match: Match }) {
  return match.innings.toReversed().map((inn) => {
    const team = match.teams[inn.team]
    const { wide, noBall, bye, legBye } = inn.extras
    const toBat = team.players.slice(inn.batters.length)
    return (
      <section key={inn.team} className="card" aria-labelledby={`card-${inn.team}`}>
        <h2 id={`card-${inn.team}`}>
          <span>{team.name}</span>
          <span>
            {inn.runs}/{inn.wickets} ({formatOvers(inn.legalBalls)})
          </span>
        </h2>
        <table>
          <thead>
            <tr>
              <th scope="col">Batter</th>
              <th scope="col">
                <abbr title="Runs">R</abbr>
              </th>
              <th scope="col">
                <abbr title="Balls">B</abbr>
              </th>
              <th scope="col">4s</th>
              <th scope="col">6s</th>
              <th scope="col">
                <abbr title="Strike rate">SR</abbr>
              </th>
            </tr>
          </thead>
          <tbody>
            {inn.batters.map((b) => (
              <tr key={b.name}>
                <th scope="row">
                  {b.name}
                  <small>{b.out ?? 'not out'}</small>
                </th>
                <td>
                  <b>{b.runs}</b>
                </td>
                <td>{b.balls}</td>
                <td>{b.fours}</td>
                <td>{b.sixes}</td>
                <td>{b.balls ? ((b.runs * 100) / b.balls).toFixed(0) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          <b>Extras {wide + noBall + bye + legBye}</b> (wides {wide}, no-balls {noBall}, byes {bye}, leg byes {legBye})
        </p>
        {toBat.length > 0 && (
          <p>
            <b>{match.result || inn !== match.innings.at(-1) ? 'Did not bat' : 'Yet to bat'}</b>{' '}
            {toBat.join(', ')}
          </p>
        )}
        {inn.bowlers.length > 0 && (
          <table>
            <thead>
              <tr>
                <th scope="col">Bowler</th>
                <th scope="col">
                  <abbr title="Overs">O</abbr>
                </th>
                <th scope="col">
                  <abbr title="Maidens">M</abbr>
                </th>
                <th scope="col">
                  <abbr title="Runs">R</abbr>
                </th>
                <th scope="col">
                  <abbr title="Wickets">W</abbr>
                </th>
                <th scope="col">
                  <abbr title="Runs per over">Econ</abbr>
                </th>
              </tr>
            </thead>
            <tbody>
              {inn.bowlers.map((b) => (
                <tr key={b.name}>
                  <th scope="row">{b.name}</th>
                  <td>{formatOvers(b.balls)}</td>
                  <td>{b.maidens}</td>
                  <td>{b.runs}</td>
                  <td>
                    <b>{b.wickets}</b>
                  </td>
                  <td>{runRate(b.runs, b.balls).toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    )
  })
}
