import type { SessionUser } from '@pk3d/shared/contracts/me';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOutIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { authClient } from '@/features/auth/auth-client';
import { clearSession } from '@/features/auth/session';
import { toast } from '@/stores/toasts';

/** Up to two initials for the avatar; falls back to the email's first character. */
function initialsOf(user: SessionUser): string {
  const words = user.name.trim().split(/\s+/u).filter(Boolean);
  const source = words.length > 0 ? words.slice(0, 2) : [user.email];
  return source
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toLocaleUpperCase();
}

function UserMenu({ user }: { user: SessionUser }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const signOut = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signOut();
      if (error !== null) throw new Error(error.message ?? 'Sign-out failed');
    },
    onSuccess: async () => {
      clearSession(queryClient);
      await navigate('/login', { replace: true });
    },
    onError: () => {
      toast({ variant: 'error', title: t('userMenu.signOutFailed') });
    },
  });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${t('userMenu.label')}: ${user.name}`}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full outline-offset-2 aria-expanded:bg-muted hover:bg-muted"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-8 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground ring-1 ring-primary/40"
        >
          {initialsOf(user)}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <div className="grid gap-1 px-2.5 py-2">
          <p className="eyebrow text-muted-foreground">{t('userMenu.signedInAs')}</p>
          <p className="truncate text-sm font-semibold">{user.name}</p>
          <p className="truncate text-start font-mono text-xs text-muted-foreground">
            {user.email}
          </p>
          <Badge variant={user.role === 'admin' ? 'marker' : 'neutral'} className="mt-1.5">
            {t(`roles.${user.role}`)}
          </Badge>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={signOut.isPending}
          onSelect={(event) => {
            // Keep the menu open until the request settles so a failure is visible in context.
            event.preventDefault();
            signOut.mutate();
          }}
        >
          <LogOutIcon aria-hidden="true" className="rtl:-scale-x-100" />
          {signOut.isPending ? t('common.signingOut') : t('common.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { UserMenu };
