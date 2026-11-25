'use client';

import Link from 'next/link';
import type { AppWorkspace } from '@hiresense/types';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  BarChart3,
  Bookmark,
  CalendarDays,
  BriefcaseBusiness,
  Building2,
  Check,
  ChevronsUpDown,
  ChevronUp,
  CircleUserRound,
  FileCheck2,
  Files,
  FoldHorizontal,
  Home,
  LogOut,
  Moon,
  ScrollText,
  Settings,
  ShieldCheck,
  Sun,
  UnfoldHorizontal,
  UserRound,
  Tags,
  Users,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@hiresense/ui/components/avatar';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@hiresense/ui/components/breadcrumb';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@hiresense/ui/components/dropdown-menu';
import { Button } from '@hiresense/ui/components/button';
import { Separator } from '@hiresense/ui/components/separator';
import { toast } from '@hiresense/ui/components/toast';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from '@hiresense/ui/components/sidebar';
import { LocaleDropdown, LocaleMenuSub } from '@/components/locale-switcher';
import { logout, useAuthSession } from '@/lib/api-client';
import { useContentLayout } from '@/components/content-layout-provider';
import { NotificationsProvider } from '@/features/notifications/notifications-provider';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { cn } from '@hiresense/ui/lib/utils';
import type { AppMessages } from '@/i18n/messages';

type AppShellMessageKey = keyof AppMessages['appShell'];

type NavigationItem = { href: string; labelKey: AppShellMessageKey; icon: LucideIcon };

const candidateNavigation: NavigationItem[] = [
  { href: '/candidate', labelKey: 'overview', icon: Home },
  { href: '/jobs', labelKey: 'jobs', icon: BriefcaseBusiness },
  { href: '/candidate/recommendations', labelKey: 'recommendations', icon: BarChart3 },
  { href: '/candidate/saved-jobs', labelKey: 'savedJobs', icon: Bookmark },
  { href: '/candidate/applications', labelKey: 'applications', icon: FileCheck2 },
  { href: '/candidate/interviews', labelKey: 'interviews', icon: CalendarDays },
  { href: '/candidate/resumes', labelKey: 'resumes', icon: Files },
  { href: '/candidate/profile', labelKey: 'profile', icon: UserRound },
  { href: '/candidate/settings', labelKey: 'settings', icon: Settings },
];

const recruiterNavigation: NavigationItem[] = [
  { href: '/recruiter', labelKey: 'overview', icon: Home },
  { href: '/recruiter/companies', labelKey: 'companies', icon: Building2 },
  { href: '/recruiter/applications', labelKey: 'applicationsInbox', icon: Users },
  { href: '/recruiter/profile', labelKey: 'profile', icon: UserRound },
];

const adminNavigation: NavigationItem[] = [
  { href: '/admin', labelKey: 'overview', icon: Home },
  { href: '/admin/users', labelKey: 'users', icon: Users },
  { href: '/admin/recruiter-requests', labelKey: 'recruiterRequests', icon: ShieldCheck },
  { href: '/admin/companies', labelKey: 'companies', icon: Building2 },
  { href: '/admin/jobs', labelKey: 'jobs', icon: BriefcaseBusiness },
  { href: '/admin/applications', labelKey: 'applications', icon: FileCheck2 },
  { href: '/admin/ai-runs', labelKey: 'aiRuns', icon: Activity },
  { href: '/admin/notifications/operations', labelKey: 'operations', icon: Activity },
  { href: '/admin/audit-events', labelKey: 'auditLog', icon: ScrollText },
  { href: '/admin/skills', labelKey: 'skills', icon: Tags },
];

function isActivePath(pathname: string, href: string) {
  if (pathname === href) return true;
  if (href === '/candidate' || href === '/recruiter') return false;
  return pathname.startsWith(`${href}/`);
}

function getCompanyId(pathname: string) {
  return pathname.match(/^\/recruiter\/companies\/([^/]+)/)?.[1] ?? null;
}

function getPageTitleKey(pathname: string, role: AppWorkspace): AppShellMessageKey {
  if (role === 'candidate') {
    if (pathname === '/candidate') return 'overview';
    if (pathname === '/candidate/profile') return 'profile';
    if (pathname === '/candidate/resumes') return 'resumes';
    if (pathname === '/candidate/recommendations') return 'recommendations';
    if (pathname === '/candidate/saved-jobs') return 'savedJobs';
    if (pathname === '/candidate/applications') return 'applications';
    if (pathname === '/candidate/settings') return 'settings';
    if (pathname === '/candidate/notifications') return 'notifications';
    if (pathname === '/candidate/interviews') return 'interviews';
    if (/^\/candidate\/applications\/[^/]+$/.test(pathname)) return 'applicationDetails';
    return 'candidate';
  }

  if (role === 'admin') {
    if (pathname === '/admin') return 'overview';
    if (pathname === '/admin/users') return 'users';
    if (pathname === '/admin/recruiter-requests') return 'recruiterRequests';
    if (pathname === '/admin/companies') return 'companies';
    if (/^\/admin\/companies\/[^/]+$/.test(pathname)) return 'company';
    if (pathname === '/admin/jobs') return 'jobs';
    if (pathname === '/admin/applications') return 'applications';
    if (pathname === '/admin/ai-runs') return 'aiRuns';
    if (pathname === '/admin/audit-events') return 'auditLog';
    if (pathname === '/admin/skills') return 'skills';
    if (pathname === '/admin/notifications') return 'notifications';
    if (pathname === '/admin/notifications/operations') return 'operations';
    return 'administration';
  }

  if (pathname === '/recruiter') return 'overview';
  if (pathname === '/recruiter/profile') return 'profile';
  if (pathname === '/recruiter/companies') return 'companies';
  if (pathname === '/recruiter/applications') return 'applicationsInbox';
  if (pathname === '/recruiter/notifications') return 'notifications';
  if (/^\/recruiter\/companies\/[^/]+$/.test(pathname)) return 'company';
  if (/^\/recruiter\/companies\/[^/]+\/analytics$/.test(pathname)) return 'analytics';
  if (/^\/recruiter\/companies\/[^/]+\/jobs$/.test(pathname)) return 'jobs';
  if (/^\/recruiter\/companies\/[^/]+\/jobs\/new$/.test(pathname)) return 'createJob';
  if (/^\/recruiter\/companies\/[^/]+\/jobs\/[^/]+\/applications$/.test(pathname))
    return 'applicants';
  if (/^\/recruiter\/companies\/[^/]+\/applications\/[^/]+$/.test(pathname))
    return 'applicantReview';
  if (/^\/recruiter\/companies\/[^/]+\/interviews$/.test(pathname)) return 'interviews';
  if (/^\/recruiter\/companies\/[^/]+\/jobs\/[^/]+$/.test(pathname)) return 'jobDetails';
  return 'recruiter';
}

function AppNavigation({ items, pathname }: { items: NavigationItem[]; pathname: string }) {
  const t = useTranslations('appShell');
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{t('workspace')}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <SidebarMenuItem key={item.href}>
              <SidebarMenuButton
                render={<Link href={item.href} />}
                isActive={isActivePath(pathname, item.href)}
                tooltip={t(item.labelKey)}
              >
                <Icon />
                <span>{t(item.labelKey)}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function RecruiterCompanyNavigation({ pathname }: { pathname: string }) {
  const t = useTranslations('appShell');
  const companyId = getCompanyId(pathname);
  if (!companyId) return null;
  const items: NavigationItem[] = [
    { href: `/recruiter/companies/${companyId}`, labelKey: 'companyOverview', icon: Building2 },
    { href: `/recruiter/companies/${companyId}/analytics`, labelKey: 'analytics', icon: BarChart3 },
    { href: `/recruiter/companies/${companyId}/jobs`, labelKey: 'jobs', icon: BriefcaseBusiness },
    {
      href: `/recruiter/companies/${companyId}/interviews`,
      labelKey: 'interviews',
      icon: CalendarDays,
    },
  ];
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{t('company')}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <SidebarMenuItem key={item.href}>
              <SidebarMenuButton
                render={<Link href={item.href} />}
                isActive={isActivePath(pathname, item.href)}
                tooltip={t(item.labelKey)}
              >
                <Icon />
                <span>{t(item.labelKey)}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function WorkspaceSwitcher({ workspace }: { workspace: AppWorkspace }) {
  const t = useTranslations('appShell');
  const session = useAuthSession();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton aria-label={t('switchWorkspace')} tooltip={t('switchWorkspace')} />
            }
          >
            <BriefcaseBusiness />
            <span className="truncate">{t('workspaceLabel', { role: t(workspace) })}</span>
            <ChevronsUpDown className="ml-auto size-3.5 shrink-0" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t('switchWorkspace')}</DropdownMenuLabel>
              {(session?.user.workspaces ?? []).map((item) => (
                <DropdownMenuItem
                  key={item}
                  render={
                    <Link
                      href={`/${item}`}
                      aria-current={item === workspace ? 'page' : undefined}
                    />
                  }
                >
                  <span className="flex-1">{t('workspaceLabel', { role: t(item) })}</span>
                  {item === workspace ? <Check aria-hidden="true" /> : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function AccountMenu({ role }: { role: AppWorkspace }) {
  const t = useTranslations('appShell');
  const router = useRouter();
  const session = useAuthSession();
  const { resolvedTheme, setTheme } = useTheme();
  const { layout, toggleLayout } = useContentLayout();
  const roleLabel = t(role);
  const email = session?.user.email ?? roleLabel;
  const initials = email.slice(0, 2).toUpperCase();

  async function signOut() {
    try {
      await logout();
    } catch {
      toast.add({
        type: 'error',
        title: t('sessionRevokeFailed'),
        description: t('signedOutLocally'),
      });
    } finally {
      router.push('/login');
    }
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                className="aria-expanded:bg-muted"
                aria-label={t('openAccountMenu')}
              />
            }
          >
            <Avatar size="sm" className="size-7 shrink-0 rounded-full">
              {session?.user.avatarUrl ? (
                <AvatarImage src={session.user.avatarUrl} alt={t('accountAvatar')} />
              ) : null}
              <AvatarFallback className="rounded-full text-xs font-semibold">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-1 flex-col text-left leading-tight">
              <span className="truncate text-xs font-medium text-foreground">{roleLabel}</span>
              <span className="truncate text-xs text-muted-foreground">{email}</span>
            </div>
            <ChevronUp className="ml-auto size-3.5 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="end" className="min-w-52">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="truncate">{email}</DropdownMenuLabel>
              {role !== 'admin' ? (
                <DropdownMenuItem render={<Link href={`/${role}/profile`} />}>
                  <CircleUserRound />
                  {t('profile')}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem render={<Link href="/candidate/settings" />}>
                <Settings />
                {t('settings')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={toggleLayout}>
                {layout === 'fluid' ? <FoldHorizontal /> : <UnfoldHorizontal />}
                {layout === 'fluid' ? t('containedLayout') : t('fluidLayout')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              >
                {resolvedTheme === 'dark' ? <Sun /> : <Moon />}
                {resolvedTheme === 'dark' ? t('lightTheme') : t('darkTheme')}
              </DropdownMenuItem>
              <LocaleMenuSub />
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => void signOut()}>
              <LogOut />
              {t('signOut')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function HeaderThemeToggle() {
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
      <Sun className="size-3.5 hidden dark:block" />
      <Moon className="size-3.5 block dark:hidden" />
    </Button>
  );
}

export function AppShell({ role, children }: { role: AppWorkspace; children: React.ReactNode }) {
  const t = useTranslations('appShell');
  const tCommon = useTranslations('common');
  const pathname = usePathname();
  const navigation =
    role === 'candidate'
      ? candidateNavigation
      : role === 'recruiter'
        ? recruiterNavigation
        : adminNavigation;
  const homeHref =
    role === 'candidate' ? '/candidate' : role === 'recruiter' ? '/recruiter' : '/admin';
  const title = t(getPageTitleKey(pathname, role));
  const roleLabel = t(role);
  const { layout } = useContentLayout();
  return (
    <NotificationsProvider>
      <SidebarProvider>
        <Sidebar
          collapsible="icon"
          mobileTitle={tCommon('sidebar')}
          mobileDescription={tCommon('sidebarDescription')}
        >
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  size="lg"
                  render={<Link href={homeHref} />}
                  className="data-open:bg-sidebar-accent"
                >
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand text-primary-foreground">
                    <BriefcaseBusiness className="size-3.5" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col text-left leading-tight">
                    <span className="truncate text-xs font-semibold tracking-tight text-foreground">
                      {tCommon('brand')}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {t('workspaceLabel', { role: roleLabel })}
                    </span>
                  </div>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
            <WorkspaceSwitcher workspace={role} />
          </SidebarHeader>
          <SidebarContent>
            <AppNavigation items={navigation} pathname={pathname} />
            {role === 'recruiter' ? <RecruiterCompanyNavigation pathname={pathname} /> : null}
          </SidebarContent>
          <SidebarFooter>
            <AccountMenu role={role} />
          </SidebarFooter>
          <SidebarRail label={tCommon('toggleSidebar')} />
        </Sidebar>
        <SidebarInset className="min-w-0">
          <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center border-b border-border/60 bg-background">
            <div className="flex w-full items-center justify-between gap-2 px-4 lg:px-6">
              <div className="flex items-center gap-2 min-w-0">
                <SidebarTrigger className="-ml-1 size-8" label={tCommon('toggleSidebar')} />
                <Separator orientation="vertical" className="mx-1 h-3.5" />
                <Breadcrumb label={tCommon('breadcrumb')}>
                  <BreadcrumbList className="text-xs">
                    <BreadcrumbItem>
                      <span className="text-muted-foreground">{roleLabel}</span>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem>
                      <BreadcrumbPage className="font-medium text-foreground">
                        {title}
                      </BreadcrumbPage>
                    </BreadcrumbItem>
                  </BreadcrumbList>
                </Breadcrumb>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <NotificationBell workspace={role} />
                <LocaleDropdown />
                <HeaderThemeToggle />
              </div>
            </div>
          </header>
          <main
            data-content-layout={layout}
            className={cn(
              'flex min-w-0 flex-1 flex-col gap-6 bg-background p-4 lg:p-6 w-full',
              layout === 'contained' && 'max-w-7xl mx-auto',
            )}
          >
            {children}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </NotificationsProvider>
  );
}
