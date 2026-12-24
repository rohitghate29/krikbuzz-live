import { z } from 'zod'

// A Postgres integer cannot hold more than this.
export const Since = z.coerce
  .number('since must be a number')
  .int('since must be a whole number')
  .min(0)
  .max(2 ** 31 - 1)
  .optional()
