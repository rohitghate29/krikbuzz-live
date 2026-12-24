// Starts everything in one terminal: the local database, a fresh build of the website, and the app.
import { execSync } from 'node:child_process'
import { once } from 'node:events'
import { connect } from 'node:net'

const socket = connect(5433, 'localhost')
const isRunning = await once(socket, 'connect').then(
  () => true,
  () => false,
)
socket.destroy()

if (isRunning) console.log('The database is already running')
else await import('./dev-db.ts')

execSync('npm run build', { stdio: 'inherit' })
await import('../server/index.ts')
