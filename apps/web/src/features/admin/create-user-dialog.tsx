import {
  createUserRequestSchema,
  MAX_USER_NAME_LENGTH,
  MIN_USER_PASSWORD_LENGTH,
  type CreateUserRequest,
} from '@pk3d/shared/contracts/admin-users';
import { MAX_PASSWORD_LENGTH } from '@pk3d/shared/env';
import { DEFAULT_ROLE, isRole, ROLES, type Role } from '@pk3d/shared/roles';
import { CircleAlertIcon, LoaderCircleIcon, UserPlusIcon } from 'lucide-react';
import { useRef, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { errorCodeOf, isApiRequestError, type RequestErrorCode } from '@/lib/api-client';
import { toast } from '@/stores/toasts';
import { useCreateUser } from './users-api';

type FieldName = 'name' | 'email' | 'password';

type FieldErrorKey =
  | 'nameRequired'
  | 'nameTooLong'
  | 'emailRequired'
  | 'emailInvalid'
  | 'passwordTooShort'
  | 'passwordTooLong'
  | 'emailTaken';

type FieldErrors = Partial<Record<FieldName, FieldErrorKey>>;

const FIELD_ORDER: readonly FieldName[] = ['name', 'email', 'password'];

interface FormValues {
  name: string;
  email: string;
  password: string;
  role: Role;
}

const EMPTY: FormValues = { name: '', email: '', password: '', role: DEFAULT_ROLE };

/** Client-side check with the same schema the API applies, mapped to translated messages. */
function validate(
  values: FormValues,
): { ok: true; body: CreateUserRequest } | { ok: false; errors: FieldErrors } {
  const result = createUserRequestSchema.safeParse({ ...values, email: values.email.trim() });
  if (result.success) return { ok: true, body: result.data };

  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (field === 'name' && errors.name === undefined) {
      errors.name = issue.code === 'too_big' ? 'nameTooLong' : 'nameRequired';
    } else if (field === 'email' && errors.email === undefined) {
      errors.email = values.email.trim() === '' ? 'emailRequired' : 'emailInvalid';
    } else if (field === 'password' && errors.password === undefined) {
      errors.password = issue.code === 'too_big' ? 'passwordTooLong' : 'passwordTooShort';
    }
  }
  return { ok: false, errors };
}

function CreateUserDialog() {
  const { t } = useTranslation();
  const createUser = useCreateUser();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<RequestErrorCode | null>(null);
  const refs: Record<FieldName, React.RefObject<HTMLInputElement | null>> = {
    name: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
  };

  function reset(): void {
    setValues(EMPTY);
    setErrors({});
    setFailure(null);
    createUser.reset();
  }

  function focusFirstInvalid(found: FieldErrors): void {
    const first = FIELD_ORDER.find((field) => found[field] !== undefined);
    if (first !== undefined) refs[first].current?.focus();
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (createUser.isPending) return;
    setFailure(null);

    const validation = validate(values);
    if (!validation.ok) {
      setErrors(validation.errors);
      focusFirstInvalid(validation.errors);
      return;
    }
    setErrors({});

    createUser.mutate(validation.body, {
      onSuccess: ({ user }) => {
        toast({ variant: 'success', title: t('users.toast.created', { email: user.email }) });
        setOpen(false);
        reset();
      },
      onError: (error) => {
        if (isApiRequestError(error) && error.code === 'conflict') {
          const taken: FieldErrors = { email: 'emailTaken' };
          setErrors(taken);
          focusFirstInvalid(taken);
          return;
        }
        setFailure(errorCodeOf(error));
      },
    });
  }

  function errorText(field: FieldName): string | undefined {
    const key = errors[field];
    if (key === undefined) return undefined;
    return t(`users.create.errors.${key}`, {
      min: MIN_USER_PASSWORD_LENGTH,
      max: field === 'name' ? MAX_USER_NAME_LENGTH : MAX_PASSWORD_LENGTH,
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <UserPlusIcon aria-hidden="true" />
          {t('users.add')}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t('common.close')}>
        <DialogHeader>
          <DialogTitle>{t('users.create.title')}</DialogTitle>
          <DialogDescription>{t('users.create.description')}</DialogDescription>
        </DialogHeader>

        <form
          noValidate
          className="grid gap-4"
          aria-busy={createUser.isPending}
          onSubmit={handleSubmit}
        >
          <div role="alert">
            {failure !== null && (
              <Alert variant="destructive">
                <CircleAlertIcon aria-hidden="true" />
                <AlertDescription className="text-foreground">
                  {t(`errors.${failure}`)}
                </AlertDescription>
              </Alert>
            )}
          </div>

          <Field label={t('users.create.name')} error={errorText('name')}>
            {(control) => (
              <Input
                {...control}
                ref={refs.name}
                name="name"
                autoComplete="off"
                required
                value={values.name}
                onChange={(event) => {
                  setValues((current) => ({ ...current, name: event.target.value }));
                }}
              />
            )}
          </Field>

          <Field label={t('users.create.email')} error={errorText('email')}>
            {(control) => (
              <Input
                {...control}
                ref={refs.email}
                name="email"
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
                className="text-start"
                required
                value={values.email}
                onChange={(event) => {
                  setValues((current) => ({ ...current, email: event.target.value }));
                }}
              />
            )}
          </Field>

          <Field
            label={t('users.create.password')}
            hint={t('users.create.passwordHint', { min: MIN_USER_PASSWORD_LENGTH })}
            error={errorText('password')}
          >
            {(control) => (
              <Input
                {...control}
                ref={refs.password}
                name="password"
                type="text"
                autoComplete="new-password"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
                className="text-start font-mono"
                required
                value={values.password}
                onChange={(event) => {
                  setValues((current) => ({ ...current, password: event.target.value }));
                }}
              />
            )}
          </Field>

          <Field label={t('users.create.role')} hint={t(`users.roleHelp.${values.role}`)}>
            {(control) => (
              <NativeSelect
                {...control}
                name="role"
                value={values.role}
                onChange={(event) => {
                  const role = event.target.value;
                  if (isRole(role)) setValues((current) => ({ ...current, role }));
                }}
              >
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {t(`roles.${role}`)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>

          <DialogFooter className="mt-2">
            <DialogClose asChild>
              <Button variant="secondary">{t('common.cancel')}</Button>
            </DialogClose>
            <Button type="submit" disabled={createUser.isPending} aria-busy={createUser.isPending}>
              {createUser.isPending && (
                <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
              )}
              {createUser.isPending ? t('users.create.submitting') : t('users.create.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export { CreateUserDialog };
