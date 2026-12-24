import type { z } from 'zod'

type Request<T> = { system: string; user: string; schema: z.ZodType<T>; timeoutMs: number; temperature?: number }
export type Llm = <T>(request: Request<T>) => Promise<T>
type Provider = { name: string; url: string; key: string; model: string; effort: string }

/**
 * The providers with a key set, in the order they are tried. Both speak the same OpenAI-style API.
 * Gemini counts its free quota per model, so background work uses another one. It also leaves Groq
 * for last, because fans are waiting for the chat and Groq is faster.
 */
export function providersFrom(env: NodeJS.ProcessEnv, background = false): Provider[] {
  const providers = [
    {
      name: 'Groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: env.GROQ_API_KEY ?? '',
      model: env.GROQ_MODEL || 'openai/gpt-oss-20b',
      effort: 'low',
    },
    {
      name: 'Gemini',
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      key: env.GEMINI_API_KEY ?? '',
      model: env.GEMINI_MODEL || (background ? 'gemini-3.5-flash-lite' : 'gemini-3.1-flash-lite'),
      // Any more thinking than this doubles the response time.
      effort: 'minimal',
    },
  ].filter((provider) => provider.key)
  return background ? providers.reverse() : providers
}

/** Asks for JSON and checks its shape. Throws if no provider gives a valid answer in time. */
export function createLlm(providers: Provider[]): Llm | null {
  if (!providers.length) return null
  return async ({ system, user, schema, timeoutMs, temperature = 0 }) => {
    // One deadline for all providers together, so a caller never waits longer than it asked to.
    const signal = AbortSignal.timeout(timeoutMs)
    const problems: string[] = []
    for (const { name, url, key, model, effort } of providers) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model,
            temperature,
            reasoning_effort: effort,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: user },
            ],
          }),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
        const data = await res.json()
        return schema.parse(JSON.parse(data.choices[0].message.content))
      } catch (err) {
        problems.push(`${name}: ${(err as Error).message}`)
      }
    }
    throw new Error(problems.join('; '))
  }
}
