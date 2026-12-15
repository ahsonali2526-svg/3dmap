import { z } from 'zod';

/** Messages are translation keys under `login.errors`. */
export const loginFormSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, { error: 'emailRequired' })
    .pipe(z.email({ error: 'emailInvalid' })),
  password: z.string().min(1, { error: 'passwordRequired' }),
});

export type LoginFormValues = z.infer<typeof loginFormSchema>;

export type LoginFieldErrorKey = 'emailRequired' | 'emailInvalid' | 'passwordRequired';

export type LoginFailureKey =
  'invalidCredentials' | 'accountDisabled' | 'rateLimited' | 'network' | 'generic';

const FIELD_ERROR_KEYS: readonly string[] = ['emailRequired', 'emailInvalid', 'passwordRequired'];

function isFieldErrorKey(value: string): value is LoginFieldErrorKey {
  return FIELD_ERROR_KEYS.includes(value);
}

export type LoginFieldErrors = Partial<Record<keyof LoginFormValues, LoginFieldErrorKey>>;

export type LoginValidation =
  { ok: true; values: LoginFormValues } | { ok: false; errors: LoginFieldErrors };

/** Validate the form; on failure, the first problem of each field. */
export function validateLoginForm(input: { email: string; password: string }): LoginValidation {
  const result = loginFormSchema.safeParse(input);
  if (result.success) return { ok: true, values: result.data };

  const errors: LoginFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if ((field === 'email' || field === 'password') && errors[field] === undefined) {
      if (isFieldErrorKey(issue.message)) errors[field] = issue.message;
    }
  }
  return { ok: false, errors };
}

/**
 * Map a failed better-auth sign-in to the message to show. The response for a
 * wrong email and a wrong password is deliberately the same.
 */
export function loginFailureKey(error: {
  status: number;
  code?: string | undefined;
}): LoginFailureKey {
  if (error.code === 'BANNED_USER') return 'accountDisabled';
  if (error.status === 401 || error.code === 'INVALID_EMAIL_OR_PASSWORD') {
    return 'invalidCredentials';
  }
  if (error.status === 403) return 'accountDisabled';
  if (error.status === 429) return 'rateLimited';
  if (error.status === 0) return 'network';
  return 'generic';
}
