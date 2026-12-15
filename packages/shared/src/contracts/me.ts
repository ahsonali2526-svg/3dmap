import { z } from 'zod';
import { roleSchema } from '../roles';

/** `GET /api/me`: the signed-in account. Answers 401 `unauthenticated` when there is no session. */
export const ME_PATH = '/api/me';

export const sessionUserSchema = z.object({
  id: z.string().min(1),
  email: z.email(),
  name: z.string(),
  role: roleSchema,
});

export type SessionUser = z.infer<typeof sessionUserSchema>;

export const meResponseSchema = z.object({ user: sessionUserSchema });

export type MeResponse = z.infer<typeof meResponseSchema>;
