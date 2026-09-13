'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BriefcaseBusiness, Building2, Menu, Search } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@hiresense/ui/components/sheet';
import { hasRole, useAuthSession } from '@/lib/api-client';

const navigation = [
  { href: '/jobs', label: 'Jobs', icon: Search },
  { href: '/companies', label: 'Companies', icon: Building2 },
];

function getDashboardHref(roles: string[]) {
  if (roles.includes('ADMIN')) return '/admin';
  if (roles.includes('RECRUITER')) return '/recruiter';
  if (roles.includes('CANDIDATE')) return '/candidate';
  return '/';
}

function PublicNavigation({ mobile = false }: { mobile?: boolean }) {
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
            {item.label}
          </Button>
        );
      })}
    </nav>
  );
}

function AccountActions({ mobile = false }: { mobile?: boolean }) {
  const session = useAuthSession();
  if (!session) {
    return (
      <div className={mobile ? 'grid gap-2' : 'hidden items-center gap-2 md:flex'}>
        <Button nativeButton={false} variant="ghost" render={<Link href="/login" />}>
          Sign in
        </Button>
        <Button nativeButton={false} render={<Link href="/login" />}>
          Open HireSense
        </Button>
      </div>
    );
  }
  const dashboardHref = getDashboardHref(session.user.roles);
  const dashboardLabel = hasRole(session, 'CANDIDATE')
    ? 'Candidate workspace'
    : hasRole(session, 'RECRUITER')
      ? 'Recruiter workspace'
      : 'Admin workspace';
  return (
    <div className={mobile ? 'grid gap-2' : 'hidden items-center gap-2 md:flex'}>
      <span className="max-w-48 truncate text-xs text-muted-foreground">{session.user.email}</span>
      <Button nativeButton={false} render={<Link href={dashboardHref} />}>
        {dashboardLabel}
      </Button>
    </div>
  );
}

export function PublicSiteShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-muted/30">
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
        <div className="mx-auto flex h-14 w-full max-w-[1200px] items-center gap-6 px-4 sm:px-6 md:h-16">
          <Link href="/" className="flex shrink-0 items-center gap-2 font-semibold">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <BriefcaseBusiness className="size-4" />
            </span>
            HireSense
          </Link>
          <PublicNavigation />
          <div className="ml-auto">
            <AccountActions />
          </div>
          <Sheet>
            <SheetTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="md:hidden"
                  aria-label="Open navigation"
                />
              }
            >
              <Menu />
            </SheetTrigger>
            <SheetContent side="right">
              <SheetHeader>
                <SheetTitle>HireSense</SheetTitle>
                <SheetDescription>
                  Browse jobs and companies, then sign in when you need personal actions.
                </SheetDescription>
              </SheetHeader>
              <div className="grid gap-6 px-4">
                <PublicNavigation mobile />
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
