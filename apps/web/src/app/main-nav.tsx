import type { Role } from '@pk3d/shared/roles';
import { KeyRoundIcon, MapIcon, MenuIcon, ScrollTextIcon, UsersIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { navItemsFor, type NavItem, type NavItemId } from '@/lib/nav';
import { cn } from '@/lib/utils';

const ICON: Record<NavItemId, ComponentType<{ className?: string }>> = {
  map: MapIcon,
  users: UsersIcon,
  audit: ScrollTextIcon,
  keys: KeyRoundIcon,
};

function isActive(item: NavItem, pathname: string): boolean {
  return item.end ? pathname === item.to : pathname.startsWith(item.to);
}

interface MainNavProps {
  /** Role of the signed-in user; links the role may not use are not rendered at all. */
  role: Role | null;
  className?: string;
}

/** Inline links for wide screens. */
function MainNav({ role, className }: MainNavProps) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('nav.label')} className={className}>
      <ul className="flex items-center gap-1">
        {navItemsFor(role).map((item) => (
          <li key={item.id}>
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive: active }) =>
                cn(
                  'relative inline-flex h-10 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors',
                  'text-muted-foreground hover:bg-muted hover:text-foreground',
                  active &&
                    'text-foreground after:absolute after:inset-x-3 after:-bottom-2 after:h-0.5 after:rounded-full after:bg-primary',
                )
              }
            >
              {t(`nav.${item.id}`)}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The same links behind a menu button, for narrow screens. */
function MainNavMenu({ role, className }: MainNavProps) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className={className} aria-label={t('nav.openMenu')}>
          <MenuIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label={t('nav.label')} className="min-w-56">
        {navItemsFor(role).map((item) => {
          const Icon = ICON[item.id];
          const active = isActive(item, pathname);
          return (
            <DropdownMenuItem key={item.id} asChild>
              <Link
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={cn(active && 'font-semibold text-primary')}
              >
                <Icon aria-hidden="true" className={active ? undefined : 'text-muted-foreground'} />
                {t(`nav.${item.id}`)}
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { MainNav, MainNavMenu };
