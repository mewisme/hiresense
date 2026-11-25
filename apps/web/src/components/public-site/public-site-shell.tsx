'use client';

import Link from 'next/link';
import type { AppWorkspace } from '@hiresense/types';
import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bookmark,
  BriefcaseBusiness,
  Building2,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@hiresense/ui/components/avatar';
import { Button } from '@hiresense/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@hiresense/ui/components/dropdown-menu';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@hiresense/ui/components/sheet';
import { toast } from '@hiresense/ui/components/toast';
import { LocaleDropdown, LocaleMenuSub, LocaleSwitcher } from '@/components/locale-switcher';
import { hasWorkspaceAccess, logout, useAuthSession } from '@/lib/api-client';
import { getDefaultWorkspace } from '@/lib/workspace-navigation';

const navigation = [
  { href: '/jobs', labelKey: 'jobs', icon: Search },
  { href: '/companies', labelKey: 'companies', icon: Building2 },
] as const;

const workspaceLabelKeys = {
  candidate: 'candidateWorkspace',
  recruiter: 'recruiterWorkspace',
  admin: 'adminWorkspace',
} as const satisfies Record<AppWorkspace, string>;

function ThemeToggle() {
  const t = useTranslations('appShell');
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      suppressHydrationWarning
      onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
      aria-label={resolvedTheme === 'dark' ? t('lightTheme') : t('darkTheme')}
      className="text-muted-foreground hover:text-foreground"
    >
      <Sun className="hidden size-3.5 dark:block" />
      <Moon className="block size-3.5 dark:hidden" />
    </Button>
  );
}

function PublicNavigation({ mobile = false }: { mobile?: boolean }) {
  const t = useTranslations('public.shell');
  const pathname = usePathname();
  return (
    <nav className={mobile ? 'flex flex-col gap-1' : 'hidden items-center gap-1.5 md:flex'}>
      {navigation.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Button
            key={item.href}
            nativeButton={false}
            variant={active ? 'secondary' : 'ghost'}
            size="sm"
            className={mobile ? 'justify-start text-xs font-medium' : 'text-xs font-medium'}
            render={<Link href={item.href} />}
          >
            {mobile ? <Icon className="size-3.5" /> : null}
            {t(item.labelKey)}
          </Button>
        );
      })}
    </nav>
  );
}

function AccountActions({ mobile = false }: { mobile?: boolean }) {
  const t = useTranslations('public.shell');
  const tApp = useTranslations('appShell');
  const pathname = usePathname();
  const session = useAuthSession();
  const router = useRouter();

  async function handleSignOut() {
    try {
      await logout();
    } catch {
      toast.add({
        type: 'error',
        title: tApp('sessionRevokeFailed'),
        description: tApp('signedOutLocally'),
      });
    } finally {
      router.push('/login');
    }
  }
  if (!session) {
    return (
      <div className={mobile ? 'grid gap-2' : 'hidden items-center md:flex'}>
        <Button
          nativeButton={false}
          size="sm"
          render={<Link href={{ pathname: '/login', query: { returnTo: pathname } }} />}
        >
          {t('openHireSense')}
        </Button>
      </div>
    );
  }
  const workspaces = session.user.workspaces ?? [];
  const defaultWorkspace = getDefaultWorkspace(workspaces);
  const dashboardHref = defaultWorkspace ? `/${defaultWorkspace}` : '/';
  const dashboardLabel = defaultWorkspace
    ? t(workspaceLabelKeys[defaultWorkspace])
    : t('openHireSense');
  const otherWorkspaces = workspaces.filter((workspace) => workspace !== defaultWorkspace);
  const candidate = hasWorkspaceAccess(session, 'candidate');
  if (mobile) {
    return (
      <div className="grid gap-2 border-t pt-4">
        {candidate ? (
          <>
            <Button
              nativeButton={false}
              variant="ghost"
              className="justify-start"
              render={<Link href="/candidate/recommendations" />}
            >
              <Sparkles />
              {t('recommendations')}
            </Button>
            <Button
              nativeButton={false}
              variant="ghost"
              className="justify-start"
              render={<Link href="/candidate/saved-jobs" />}
            >
              <Bookmark />
              {t('savedJobs')}
            </Button>
          </>
        ) : null}
        <Button nativeButton={false} render={<Link href={dashboardHref} />}>
          {dashboardLabel}
        </Button>
        {otherWorkspaces.map((workspace) => (
          <Button
            key={workspace}
            nativeButton={false}
            variant="outline"
            className="justify-start"
            render={<Link href={`/${workspace}`} />}
          >
            <BriefcaseBusiness />
            {t(workspaceLabelKeys[workspace])}
          </Button>
        ))}
        <Button
          variant="outline"
          className="justify-start text-destructive hover:text-destructive gap-2"
          onClick={() => void handleSignOut()}
        >
          <LogOut className="size-3.5" />
          {t('signOut')}
        </Button>
      </div>
    );
  }
  const initials = session.user.email.slice(0, 2).toUpperCase();
  return (
    <div className="hidden items-center gap-1 md:flex">
      {candidate ? (
        <>
          <Button
            nativeButton={false}
            variant="ghost"
            size="sm"
            render={<Link href="/candidate/recommendations" />}
          >
            <Sparkles />
            {t('forYou')}
          </Button>
          <Button
            nativeButton={false}
            variant="ghost"
            size="icon-sm"
            aria-label={t('savedJobs')}
            render={<Link href="/candidate/saved-jobs" />}
          >
            <Bookmark />
          </Button>
        </>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" aria-label={t('openAccountMenu')} />}
        >
          <Avatar size="sm">
            {session.user.avatarUrl ? (
              <AvatarImage src={session.user.avatarUrl} alt={t('accountAvatar')} />
            ) : null}
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="truncate">{session.user.email}</DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem render={<Link href={dashboardHref} />}>
              <BriefcaseBusiness />
              {dashboardLabel}
            </DropdownMenuItem>
            {otherWorkspaces.map((workspace) => (
              <DropdownMenuItem key={workspace} render={<Link href={`/${workspace}`} />}>
                <BriefcaseBusiness />
                {t(workspaceLabelKeys[workspace])}
              </DropdownMenuItem>
            ))}
            {candidate ? (
              <>
                <DropdownMenuItem render={<Link href="/candidate/recommendations" />}>
                  <Sparkles />
                  {t('recommendations')}
                </DropdownMenuItem>
                <DropdownMenuItem render={<Link href="/candidate/saved-jobs" />}>
                  <Bookmark />
                  {t('savedJobs')}
                </DropdownMenuItem>
                <DropdownMenuItem render={<Link href="/candidate/settings" />}>
                  <Settings />
                  {t('settings')}
                </DropdownMenuItem>
              </>
            ) : null}
            <LocaleMenuSub />
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => void handleSignOut()}>
            <LogOut />
            {t('signOut')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function PublicSiteShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations('public.shell');
  const tCommon = useTranslations('common');
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="sticky top-0 z-40 border-b border-border/60 bg-background">
        <div className="layout-container flex h-14 items-center gap-5 px-4 sm:px-6">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2 font-serif text-lg tracking-tight text-foreground"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-brand text-primary-foreground">
              <BriefcaseBusiness className="size-3.5" />
            </span>
            {tCommon('brand')}
          </Link>
          <PublicNavigation />
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            <div className="hidden md:block">
              <LocaleDropdown />
            </div>
            <AccountActions />
          </div>
          <Sheet>
            <SheetTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="md:hidden"
                  aria-label={t('openNavigation')}
                />
              }
            >
              <Menu />
            </SheetTrigger>
            <SheetContent side="right">
              <SheetHeader>
                <SheetTitle>{tCommon('brand')}</SheetTitle>
                <SheetDescription>{t('navigationDescription')}</SheetDescription>
              </SheetHeader>
              <div className="grid gap-6 px-4">
                <PublicNavigation mobile />
                <div className="grid gap-2 border-t pt-4">
                  <span className="text-sm font-medium">{t('language')}</span>
                  <LocaleSwitcher />
                </div>
                <AccountActions mobile />
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </header>
      <main className="flex-1">{children}</main>
    </div>
  );
}
