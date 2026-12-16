import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useTranslation } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { LANGUAGE_STORAGE_KEY } from '@/i18n';
import { renderApp } from '@/test/render';
import { useDirection } from '@/components/ui/direction';
import { LanguageSwitch } from './language-switch';

function DirectionProbe() {
  return <output data-testid="radix-direction">{useDirection()}</output>;
}

function Heading() {
  const { t } = useTranslation();
  return <h1>{t('notFound.title')}</h1>;
}

function Screen() {
  return (
    <>
      <LanguageSwitch />
      <DirectionProbe />
      <Heading />
    </>
  );
}

describe('LanguageSwitch', () => {
  it('starts in English, left to right', () => {
    renderApp(<Screen />);
    expect(document.documentElement).toHaveAttribute('lang', 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    expect(screen.getByTestId('radix-direction')).toHaveTextContent('ltr');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Page not found');
  });

  it('switches to Urdu: flips the document and Radix to RTL and renders Urdu text', async () => {
    const user = userEvent.setup();
    renderApp(<Screen />);

    await user.click(screen.getByRole('button', { name: 'Switch language to Urdu' }));

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    });
    expect(document.documentElement).toHaveAttribute('lang', 'ur');
    expect(screen.getByTestId('radix-direction')).toHaveTextContent('rtl');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('صفحہ نہیں ملا');
    expect(screen.queryByText('Page not found')).not.toBeInTheDocument();
    // The control now offers the way back, named in Urdu.
    expect(screen.getByRole('button', { name: 'زبان انگریزی میں تبدیل کریں' })).toHaveTextContent(
      'English',
    );
  });

  it('remembers the choice and can switch back', async () => {
    const user = userEvent.setup();
    renderApp(<Screen />);

    await user.click(screen.getByRole('button', { name: 'Switch language to Urdu' }));
    await waitFor(() => {
      expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('ur');
    });

    await user.click(screen.getByRole('button', { name: 'زبان انگریزی میں تبدیل کریں' }));
    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    });
    expect(document.documentElement).toHaveAttribute('lang', 'en');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en');
  });
});
