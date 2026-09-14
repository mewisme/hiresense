'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  BarChart3,
  Bookmark,
  BriefcaseBusiness,
  Building2,
  ChevronUp,
  CircleUserRound,
  FileCheck2,
  Files,
  Home,
  LogOut,
  Moon,
  ScrollText,
  Settings,
  ShieldCheck,
  Sun,
  UserRound,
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
import { LocaleMenuSub } from '@/components/locale-switcher';
import { logout, useAuthSession } from '@/lib/api-client';
import type { AppMessages } from '@/i18n/messages';

type AppRole = 'candidate' | 'recruiter' | 'admin';
type AppShellMessageKey = keyof AppMessages['appShell'];

type NavigationItem = { href: string; labelKey: AppShellMessageKey; icon: LucideIcon };

const candidateNavigation: NavigationItem[] = [
  { href: '/candidate', labelKey: 'overview', icon: Home },
  { href: '/jobs', labelKey: 'jobs', icon: BriefcaseBusiness },
  { href: '/candidate/recommendations', labelKey: 'recommendations', icon: BarChart3 },
  { href: '/candidate/saved-jobs', labelKey: 'savedJobs', icon: Bookmark },
  { href: '/candidate/applications', labelKey: 'applications', icon: FileCheck2 },
  { href: '/candidate/resumes', labelKey: 'resumes', icon: Files },
  { href: '/candidate/profile', labelKey: 'profile', icon: UserRound },
  { href: '/candidate/settings', labelKey: 'settings', icon: Settings },
];

const recruiterNavigation: NavigationItem[] = [
  { href: '/recruiter', labelKey: 'overview', icon: Home },
  { href: '/recruiter/companies', labelKey: 'companies', icon: Building2 },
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
  { href: '/admin/audit-events', labelKey: 'auditLog', icon: ScrollText },
];

function isActivePath(pathname: string, href: string) {
  if (pathname === href) return true;
  if (href === '/candidate' || href === '/recruiter') return false;
  return pathname.startsWith(`${href}/`);
}

function getCompanyId(pathname: string) {
  return pathname.match(/^\/recruiter\/companies\/([^/]+)/)?.[1] ?? null;
}

function getPageTitleKey(pathname: string, role: AppRole): AppShellMessageKey {
  if (role === 'candidate') {
    if (pathname === '/candidate') return 'overview';
    if (pathname === '/candidate/profile') return 'profile';
    if (pathname === '/candidate/resumes') return 'resumes';
    if (pathname === '/candidate/recommendations') return 'recommendations';
    if (pathname === '/candidate/saved-jobs') return 'savedJobs';
    if (pathname === '/candidate/applications') return 'applications';
    if (pathname === '/candidate/settings') return 'settings';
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
    return 'administration';
  }

  if (pathname === '/recruiter') return 'overview';
  if (pathname === '/recruiter/profile') return 'profile';
  if (pathname === '/recruiter/companies') return 'companies';
  if (/^\/recruiter\/companies\/[^/]+$/.test(pathname)) return 'company';
  if (/^\/recruiter\/companies\/[^/]+\/analytics$/.test(pathname)) return 'analytics';
  if (/^\/recruiter\/companies\/[^/]+\/jobs$/.test(pathname)) return 'jobs';
  if (/^\/recruiter\/companies\/[^/]+\/jobs\/new$/.test(pathname)) return 'createJob';
  if (/^\/recruiter\/companies\/[^/]+\/jobs\/[^/]+\/applications$/.test(pathname))
    return 'applicants';
  if (/^\/recruiter\/companies\/[^/]+\/applications\/[^/]+$/.test(pathname))
    return 'applicantReview';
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

function AccountMenu({ role }: { role: AppRole }) {
  const t = useTranslations('appShell');
  const router = useRouter();
  const session = useAuthSession();
  const { resolvedTheme, setTheme } = useTheme();
  const roleLabel = t(role);
  const email = session?.user.email ?? roleLabel;
  const initials = email.slice(0, 2).toUpperCase();

  async function signOut() {
    try {
      await logout();
    } catch (error) {
      toast.add({
        type: 'error',
        title: t('sessionRevokeFailed'),
        description: error instanceof Error ? error.message : t('signedOutLocally'),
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
            <Avatar size="sm">
              {session?.user.avatarUrl ? (
                <AvatarImage src={session.user.avatarUrl} alt={t('accountAvatar')} />
              ) : null}
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
            <div className="grid min-w-0 flex-1 text-left leading-tight">
              <span className="truncate font-medium">{roleLabel}</span>
              <span className="truncate text-[0.625rem] text-muted-foreground">{email}</span>
            </div>
            <ChevronUp className="ml-auto" />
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
              {role === 'candidate' ? (
                <DropdownMenuItem render={<Link href="/candidate/settings" />}>
                  <Settings />
                  {t('settings')}
                </DropdownMenuItem>
              ) : null}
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

export function AppShell({ role, children }: { role: AppRole; children: React.ReactNode }) {
  const t = useTranslations('appShell');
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

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                render={<Link href={homeHref} />}
                className="data-open:bg-sidebar-accent"
              >
                <div className="flex size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <BriefcaseBusiness className="size-4" />
                </div>
                <div className="grid min-w-0 flex-1 text-left leading-tight">
                  <span className="truncate text-sm font-semibold">HireSense</span>
                  <span className="truncate text-[0.625rem] text-muted-foreground">
                    {t('workspaceLabel', { role: roleLabel })}
                  </span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <AppNavigation items={navigation} pathname={pathname} />
          {role === 'recruiter' ? <RecruiterCompanyNavigation pathname={pathname} /> : null}
        </SidebarContent>
        <SidebarFooter>
          <AccountMenu role={role} />
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div className="flex w-full items-center gap-2 px-4 lg:px-6">
            <SidebarTrigger className="-ml-1 size-8" />
            <Separator orientation="vertical" className="mx-2 h-4 data-vertical:self-auto" />
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <span className="text-muted-foreground">{roleLabel}</span>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage>{title}</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
        </header>
        <main className="flex min-w-0 flex-1 flex-col bg-muted/20 p-4 lg:p-6">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}
