import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, meResponseBody, renderApp } from '@/test/render';
import { loginFailureKey, validateLoginForm } from './login-form';
import { LoginPage } from './login-page';

const signInEmail = vi.hoisted(() => vi.fn());

vi.mock('./auth-client', () => ({
  authClient: { signIn: { email: signInEmail }, signOut: vi.fn() },
}));

/** `/api/me` answers 401 until `signedIn.value` is set. */
const signedIn = { value: false };

beforeEach(() => {
  signedIn.value = false;
  signInEmail.mockReset();
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        signedIn.value
          ? jsonResponse(
              meResponseBody({
                id: 'u1',
                email: 'ayesha@example.com',
                name: 'Ayesha Khan',
                role: 'viewer',
              }),
            )
          : jsonResponse({ code: 'unauthenticated', message: 'No session' }, 401),
      ),
    ),
  );
});

function renderLogin(path = '/login') {
  return renderApp(null, {
    path,
    routes: [
      { path: '/login', element: <LoginPage /> },
      { path: '/', element: <h1>Home</h1> },
      { path: '/settings/keys', element: <h1>Keys</h1> },
    ],
  });
}

describe('validateLoginForm', () => {
  it('accepts a valid email and password, trimming the email', () => {
    expect(validateLoginForm({ email: '  a@example.com ', password: 'x' })).toEqual({
      ok: true,
      values: { email: 'a@example.com', password: 'x' },
    });
  });

  it('reports each field once', () => {
    expect(validateLoginForm({ email: '', password: '' })).toEqual({
      ok: false,
      errors: { email: 'emailRequired', password: 'passwordRequired' },
    });
    expect(validateLoginForm({ email: 'not-an-email', password: 'x' })).toEqual({
      ok: false,
      errors: { email: 'emailInvalid' },
    });
  });
});

describe('loginFailureKey', () => {
  it('maps better-auth failures to messages', () => {
    expect(loginFailureKey({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' })).toBe(
      'invalidCredentials',
    );
    expect(loginFailureKey({ status: 403, code: 'BANNED_USER' })).toBe('accountDisabled');
    expect(loginFailureKey({ status: 429 })).toBe('rateLimited');
    expect(loginFailureKey({ status: 0 })).toBe('network');
    expect(loginFailureKey({ status: 500 })).toBe('generic');
  });
});

describe('LoginPage', () => {
  it('labels its fields and focuses the email field', async () => {
    renderLogin();
    const email = await screen.findByLabelText('Email address');
    expect(email).toHaveFocus();
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
  });

  it('shows required-field errors, ties them to the inputs and does not call the server', async () => {
    const user = userEvent.setup();
    renderLogin();

    await user.click(await screen.findByRole('button', { name: 'Sign in' }));

    const email = screen.getByLabelText('Email address');
    const password = screen.getByLabelText('Password');
    expect(email).toBeInvalid();
    expect(email).toHaveAccessibleDescription('Enter your email address.');
    expect(password).toBeInvalid();
    expect(password).toHaveAccessibleDescription('Enter your password.');
    expect(email).toHaveFocus();
    expect(signInEmail).not.toHaveBeenCalled();
  });

  it('rejects a malformed email address and focuses it', async () => {
    const user = userEvent.setup();
    renderLogin();

    await user.type(await screen.findByLabelText('Email address'), 'ayesha@');
    await user.type(screen.getByLabelText('Password'), 'secret-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const email = screen.getByLabelText('Email address');
    expect(email).toHaveAccessibleDescription(
      'Enter a valid email address, like name@example.com.',
    );
    expect(email).toHaveFocus();
    expect(screen.getByLabelText('Password')).toBeValid();
    expect(signInEmail).not.toHaveBeenCalled();
  });

  it('moves focus to the password when only the password is missing', async () => {
    const user = userEvent.setup();
    renderLogin();

    await user.type(await screen.findByLabelText('Email address'), 'ayesha@example.com');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(screen.getByLabelText('Email address')).toBeValid();
    expect(screen.getByLabelText('Password')).toHaveFocus();
  });

  it('clears a field error once the form is valid and submitted', async () => {
    const user = userEvent.setup();
    signInEmail.mockResolvedValue({ data: null, error: { status: 401, message: 'no' } });
    renderLogin();

    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(screen.getByLabelText('Email address')).toBeInvalid();

    await user.type(screen.getByLabelText('Email address'), 'ayesha@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Email address')).toBeValid();
    });
  });

  it('announces wrong credentials, clears the password and refocuses it', async () => {
    const user = userEvent.setup();
    signInEmail.mockResolvedValue({
      data: null,
      error: { status: 401, code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid' },
    });
    renderLogin();

    await user.type(await screen.findByLabelText('Email address'), 'ayesha@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('The email address or password is incorrect.')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Sign-in failed');
    expect(signInEmail).toHaveBeenCalledWith({
      email: 'ayesha@example.com',
      password: 'wrong-password',
    });
    const password = screen.getByLabelText('Password');
    expect(password).toHaveValue('');
    expect(password).toHaveFocus();
    expect(screen.getByLabelText('Email address')).toHaveValue('ayesha@example.com');
  });

  it('reports a network failure', async () => {
    const user = userEvent.setup();
    signInEmail.mockRejectedValue(new TypeError('Failed to fetch'));
    renderLogin();

    await user.type(await screen.findByLabelText('Email address'), 'ayesha@example.com');
    await user.type(screen.getByLabelText('Password'), 'a-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByText(
        'The server could not be reached. Check your connection and try again.',
      ),
    ).toBeVisible();
  });

  it('signs in and continues to the page the visitor asked for', async () => {
    const user = userEvent.setup();
    signInEmail.mockImplementation(() => {
      signedIn.value = true;
      return Promise.resolve({ data: { token: 't' }, error: null });
    });
    const { router } = renderLogin('/login?next=%2Fsettings%2Fkeys');

    await user.type(await screen.findByLabelText('Email address'), 'ayesha@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Keys' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/settings/keys');
  });

  it('ignores an off-site "next" destination', async () => {
    const user = userEvent.setup();
    signInEmail.mockImplementation(() => {
      signedIn.value = true;
      return Promise.resolve({ data: { token: 't' }, error: null });
    });
    const { router } = renderLogin('/login?next=%2F%2Fevil.example');

    await user.type(await screen.findByLabelText('Email address'), 'ayesha@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });

  it('toggles password visibility', async () => {
    const user = userEvent.setup();
    renderLogin();
    const password = await screen.findByLabelText('Password');
    expect(password).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password).toHaveAttribute('type', 'password');
  });
});
