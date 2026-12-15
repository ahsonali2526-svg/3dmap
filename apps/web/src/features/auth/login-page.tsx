import { useQueryClient } from '@tanstack/react-query';
import { CircleAlertIcon, EyeIcon, EyeOffIcon, LoaderCircleIcon } from 'lucide-react';
import { useRef, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { LanguageSwitch } from '@/app/language-switch';
import { safeNextPath } from '@/app/guards';
import { ThemeSwitch } from '@/app/theme-switch';
import { BrandMark } from '@/components/brand/brand-mark';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { OfflineBanner } from '@/features/system/offline-banner';
import { authClient } from './auth-client';
import {
  loginFailureKey,
  validateLoginForm,
  type LoginFailureKey,
  type LoginFieldErrors,
} from './login-form';
import { SESSION_QUERY_KEY, useSessionQuery } from './session';

function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const next = safeNextPath(searchParams.get('next'));
  const session = useSessionQuery();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
  const [failure, setFailure] = useState<LoginFailureKey | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  // Already signed in (or just signed in): go where the visitor was heading.
  if (session.data != null) return <Navigate to={next} replace />;

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    setFailure(null);

    const validation = validateLoginForm({ email, password });
    if (!validation.ok) {
      setFieldErrors(validation.errors);
      // Move focus to the first field that needs attention.
      (validation.errors.email === undefined ? passwordRef : emailRef).current?.focus();
      return;
    }
    setFieldErrors({});
    setSubmitting(true);

    let failed: LoginFailureKey | null = null;
    try {
      const { error } = await authClient.signIn.email(validation.values);
      if (error !== null) failed = loginFailureKey(error);
    } catch {
      failed = 'network';
    }

    if (failed !== null) {
      setSubmitting(false);
      setFailure(failed);
      setPassword('');
      passwordRef.current?.focus();
      return;
    }

    // The session cookie is set; load the user (and role) before entering the app.
    await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
    setSubmitting(false);
    await navigate(next, { replace: true });
  }

  return (
    <div className="bg-graticule flex min-h-dvh flex-col bg-background">
      <OfflineBanner />
      <header className="flex items-center justify-between gap-2 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark />
          <span className="truncate font-display text-base font-semibold tracking-tight">
            {t('app.name')}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <LanguageSwitch />
          <ThemeSwitch />
        </div>
      </header>

      <main className="grid flex-1 place-items-center px-4 pt-4 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        <div className="w-full max-w-sm">
          <div className="rounded-xl border border-border bg-card p-6 shadow-panel sm:p-8">
            <h1 className="font-display text-2xl font-semibold tracking-tight">
              {t('login.title')}
            </h1>
            <p className="mt-2 leading-relaxed text-muted-foreground">{t('login.subtitle')}</p>

            <form
              noValidate
              className="mt-6 grid gap-5"
              aria-busy={submitting}
              onSubmit={(event) => void handleSubmit(event)}
            >
              {/* Always mounted so the failure is announced when it appears. */}
              <div role="alert">
                {failure !== null && (
                  <Alert variant="destructive">
                    <CircleAlertIcon aria-hidden="true" />
                    <AlertTitle>{t('login.errors.summary')}</AlertTitle>
                    <AlertDescription>{t(`login.errors.${failure}`)}</AlertDescription>
                  </Alert>
                )}
              </div>

              <Field
                label={t('login.email')}
                error={
                  fieldErrors.email === undefined
                    ? undefined
                    : t(`login.errors.${fieldErrors.email}`)
                }
              >
                {(control) => (
                  <Input
                    {...control}
                    ref={emailRef}
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    dir="ltr"
                    className="text-start"
                    required
                    autoFocus
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                    }}
                  />
                )}
              </Field>

              <Field
                label={t('login.password')}
                error={
                  fieldErrors.password === undefined
                    ? undefined
                    : t(`login.errors.${fieldErrors.password}`)
                }
              >
                {(control) => (
                  <div className="relative">
                    <Input
                      {...control}
                      ref={passwordRef}
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      dir="ltr"
                      className="pe-12 text-start"
                      required
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                      }}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                      className="absolute end-0.5 top-0.5 inline-flex size-10 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setShowPassword((shown) => !shown);
                      }}
                    >
                      {showPassword ? (
                        <EyeOffIcon aria-hidden="true" className="size-4" />
                      ) : (
                        <EyeIcon aria-hidden="true" className="size-4" />
                      )}
                    </button>
                  </div>
                )}
              </Field>

              <Button type="submit" size="lg" disabled={submitting} aria-busy={submitting}>
                {submitting && <LoaderCircleIcon aria-hidden="true" className="animate-spin" />}
                {submitting ? t('login.submitting') : t('login.submit')}
              </Button>
            </form>
          </div>
          <p className="mt-4 px-2 text-center text-sm leading-relaxed text-muted-foreground">
            {t('login.noSelfSignup')}
          </p>
        </div>
      </main>
    </div>
  );
}

export { LoginPage };
