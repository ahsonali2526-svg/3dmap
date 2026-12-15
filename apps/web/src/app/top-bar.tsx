import type { SessionUser } from '@pk3d/shared/contracts/me';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { BrandMark } from '@/components/brand/brand-mark';
import { LanguageSwitch } from './language-switch';
import { MainNav, MainNavMenu } from './main-nav';
import { ThemeSwitch } from './theme-switch';
import { UserMenu } from './user-menu';

function TopBar({ user }: { user: SessionUser }) {
  const { t } = useTranslation();
  return (
    // Safe-area insets belong to PHYSICAL sides (the notch does not move when the
    // text direction does), so these paddings are deliberately pl-/pr- and apply
    // at every width: a phone in landscape is wider than the sm breakpoint.
    <header className="relative z-20 flex h-14 shrink-0 items-center gap-1 border-b border-border bg-card/95 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] backdrop-blur sm:gap-2 sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))]">
      <MainNavMenu role={user.role} className="md:hidden" />
      <Link
        to="/"
        className="flex min-w-0 items-center gap-2.5 rounded-md py-1 pe-2 outline-offset-4 sm:ps-1"
      >
        <BrandMark />
        <span className="truncate font-display text-base font-semibold tracking-tight">
          <span className="hidden min-[440px]:inline">{t('app.name')}</span>
          <span className="min-[440px]:hidden">{t('app.shortName')}</span>
        </span>
      </Link>
      <MainNav role={user.role} className="ms-4 hidden md:block" />
      <div className="ms-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
        <LanguageSwitch />
        <ThemeSwitch />
        <UserMenu user={user} />
      </div>
    </header>
  );
}

export { TopBar };
