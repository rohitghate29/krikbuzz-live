import { Router, type Request, type RequestHandler } from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import jwt from 'jsonwebtoken'
import type pg from 'pg'
import { z } from 'zod'
import { isBlocklisted } from './moderation.ts'
import { hashPassword, verifyPassword } from './password.ts'

export type User = { id: string; email: string; name: string; role: 'fan' | 'admin' }

declare global {
  namespace Express {
    interface Request {
      user?: User
    }
  }
}

const email = z.string('Enter your email').trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address'))
const Login = z.object({ email, password: z.string('Enter your password').min(1, 'Enter your password').max(128) })
// Unknown keys such as "role" are dropped, so nobody can sign up as an admin.
const Signup = z.object({
  email,
  password: z.string('Enter a password').min(8, 'Use at least 8 characters').max(128, 'Use at most 128 characters'),
  name: z.string('Enter your name').trim().min(1, 'Enter your name').max(50, 'Use at most 50 characters'),
})

// Checked when the email is unknown, so response time does not reveal who has an account.
const dummyHash = hashPassword('no such user')

const tooMany = (error: string) => ({ standardHeaders: 'draft-8' as const, legacyHeaders: false, message: { error } })

export function createAuth(pool: pg.Pool, jwtSecret: string) {
  const session = (user: User) => ({
    token: jwt.sign({}, jwtSecret, { subject: user.id, expiresIn: '7d', algorithm: 'HS256' }),
    user,
  })

  // Finds out who is asking, if anyone.
  // The role is read from the database each time, so removing an admin takes effect at once.
  const identify: RequestHandler = async (req, _res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1]
    let id: string | undefined
    try {
      if (token) id = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] }).sub as string
    } catch {
      // An invalid or expired token is treated the same as no token.
    }
    if (id) {
      const { rows } = await pool.query<User>('SELECT id, email, name, role FROM users WHERE id = $1', [id])
      req.user = rows[0]
    }
    next()
  }

  const requireUser: RequestHandler = (req, res, next) =>
    identify(req, res, () => {
      if (!req.user) return void res.status(401).json({ error: 'Log in to continue' })
      next()
    })

  // Use after requireUser.
  const requireAdmin: RequestHandler = (req, res, next) => {
    if (req.user?.role !== 'admin') return void res.status(403).json({ error: 'Admins only' })
    next()
  }

  // shortcut: counted per instance, so two instances allow twice as many tries. Use createRateLimit if that matters.
  // Generous, because many real fans can share one mobile network IP.
  const signupLimit = rateLimit({
    windowMs: 60_000,
    limit: 200,
    ...tooMany('Too many sign-ups from this network. Try again in a minute.'),
  })
  const loginLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    keyGenerator: (req: Request) =>
      `${ipKeyGenerator(req.ip ?? '')}|${String(req.body?.email).trim().toLowerCase()}`,
    ...tooMany('Too many failed logins. Try again in 15 minutes.'),
  })

  const router = Router()

  router.post('/signup', signupLimit, async (req, res) => {
    const input = Signup.parse(req.body)
    // Names are shown in the chat and on the leaderboard.
    if (isBlocklisted(input.name)) return void res.status(422).json({ error: 'Choose a different name' })
    const { rows } = await pool.query<User>(
      `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
      [input.email, input.name, await hashPassword(input.password)],
    )
    if (!rows[0]) return void res.status(409).json({ error: 'That email already has an account. Log in instead.' })
    res.status(201).json(session(rows[0]))
  })

  router.post('/login', loginLimit, async (req, res) => {
    const input = Login.parse(req.body)
    const { rows } = await pool.query<User & { password_hash: string }>(
      'SELECT id, email, name, role, password_hash FROM users WHERE email = $1',
      [input.email],
    )
    const ok = await verifyPassword(input.password, rows[0]?.password_hash ?? (await dummyHash))
    if (!rows[0] || !ok) return void res.status(401).json({ error: 'Wrong email or password' })
    const { password_hash, ...user } = rows[0]
    res.json(session(user))
  })

  router.get('/me', requireUser, (req, res) => {
    res.json({ user: req.user })
  })

  return { router, identify, requireUser, requireAdmin }
}

export type Auth = ReturnType<typeof createAuth>

export async function seedAdmin(pool: pg.Pool, adminEmail: string, password: string) {
  // The password is overwritten too, in case someone signed up with this email first.
  await pool.query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash, role = 'admin'`,
    [email.parse(adminEmail), await hashPassword(password)],
  )
}
