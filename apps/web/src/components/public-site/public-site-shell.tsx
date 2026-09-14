'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import {
  Bookmark,
  BriefcaseBusiness,
  Building2,
  Menu,
  Search,
  Settings,
  Sparkles,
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
import { LocaleDropdown, LocaleMenuSub, LocaleSwitcher } from '@/components/locale-switcher';
import { hasRole, useAuthSession } from '@/lib/api-client';

const navigation = [
  { href: '/jobs', labelKey: 'jobs', icon: Search },
  { href: '/companies', labelKey: 'companies', icon: Building2 },
] as const;

function getDashboardHref(roles: string[]) {
  if (roles.includes('ADMIN')) return '/admin';
  if (roles.includes('RECRUITER')) return '/recruiter';
  if (roles.includes('CANDIDATE')) return '/candidate';
  return '/';
}

function PublicNavigation({ mobile = false }: { mobile?: boolean }) {
  const t = useTranslations('public.shell');
  const pathname = usePathname();
  return (
    <nav className={mobile ? 'flex flex-col gap-1' : 'hidden items-center gap-1 md:flex'}>
      {navigation.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Button
            key={item.href}
            nativeButton={false}
            variant={active ? 'secondary' : 'ghost'}
            className={mobile ? 'justify-start' : undefined}
            render={<Link href={item.href} />}
          >
            {mobile ? <Icon /> : null}
            {t(item.labelKey)}
          </Button>
        );
      })}
    </nav>
  );
}

function AccountActions({ mobile = false }: { mobile?: boolean }) {
  const t = useTranslations('public.shell');
  const pathname = usePathname();
  const session = useAuthSession();
  if (!session) {
    return (
      <div className={mobile ? 'grid gap-2' : 'hidden items-center md:flex'}>
        <Button
          nativeButton={false}
          render={<Link href={{ pathname: '/login', query: { returnTo: pathname } }} />}
        >
          {t('openHireSense')}
        </Button>
      </div>
    );
  }
  const dashboardHref = getDashboardHref(session.user.roles);
  const candidate = hasRole(session, 'CANDIDATE');
  const dashboardLabel = candidate
    ? t('candidateWorkspace')
    : hasRole(session, 'RECRUITER')
      ? t('recruiterWorkspace')
      : t('adminWorkspace');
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
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function PublicSiteShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations('public.shell');
  return (
    <div className="flex min-h-svh flex-col bg-muted/20">
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
        <div className="mx-auto flex h-14 w-full max-w-[1200px] items-center gap-5 px-4 sm:px-6">
          <Link href="/" className="flex shrink-0 items-center gap-2 font-semibold">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <BriefcaseBusiness className="size-4" />
            </span>
            HireSense
          </Link>
          <PublicNavigation />
          <div className="ml-auto flex items-center gap-1">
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
                <SheetTitle>HireSense</SheetTitle>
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
