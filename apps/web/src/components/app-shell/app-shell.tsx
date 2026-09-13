'use client';

import Link from 'next/link';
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
import { logout, useAuthSession } from '@/lib/api-client';

type AppRole = 'candidate' | 'recruiter' | 'admin';

type NavigationItem = { href: string; label: string; icon: LucideIcon };

const candidateNavigation: NavigationItem[] = [
  { href: '/candidate', label: 'Overview', icon: Home },
  { href: '/jobs', label: 'Jobs', icon: BriefcaseBusiness },
  { href: '/candidate/recommendations', label: 'Recommendations', icon: BarChart3 },
  { href: '/candidate/saved-jobs', label: 'Saved jobs', icon: Bookmark },
  { href: '/candidate/applications', label: 'Applications', icon: FileCheck2 },
  { href: '/candidate/resumes', label: 'Resumes', icon: Files },
  { href: '/candidate/profile', label: 'Profile', icon: UserRound },
  { href: '/candidate/settings', label: 'Settings', icon: Settings },
];

const recruiterNavigation: NavigationItem[] = [
  { href: '/recruiter', label: 'Overview', icon: Home },
  { href: '/recruiter/companies', label: 'Companies', icon: Building2 },
  { href: '/recruiter/profile', label: 'Profile', icon: UserRound },
];

const adminNavigation: NavigationItem[] = [
  { href: '/admin', label: 'Overview', icon: Home },
  { href: '/admin/users', label: 'Users', icon: Users },
  { href: '/admin/recruiter-requests', label: 'Recruiter requests', icon: ShieldCheck },
  { href: '/admin/companies', label: 'Companies', icon: Building2 },
  { href: '/admin/jobs', label: 'Jobs', icon: BriefcaseBusiness },
  { href: '/admin/applications', label: 'Applications', icon: FileCheck2 },
  { href: '/admin/ai-runs', label: 'AI runs', icon: Activity },
  { href: '/admin/audit-events', label: 'Audit log', icon: ScrollText },
];

function isActivePath(pathname: string, href: string) {
  if (pathname === href) return true;
  if (href === '/candidate' || href === '/recruiter') return false;
  return pathname.startsWith(`${href}/`);
}

function getCompanyId(pathname: string) {
  return pathname.match(/^\/recruiter\/companies\/([^/]+)/)?.[1] ?? null;
}

function getPageTitle(pathname: string, role: AppRole) {
  if (role === 'candidate') {
    if (pathname === '/candidate') return 'Overview';
    if (pathname === '/candidate/profile') return 'Profile';
    if (pathname === '/candidate/resumes') return 'Resumes';
    if (pathname === '/candidate/recommendations') return 'Recommendations';
    if (pathname === '/candidate/saved-jobs') return 'Saved jobs';
    if (pathname === '/candidate/applications') return 'Applications';
    if (pathname === '/candidate/settings') return 'Settings';
    if (/^\/candidate\/applications\/[^/]+$/.test(pathname)) return 'Application details';
    return 'Candidate';
  }

  if (role === 'admin') {
    if (pathname === '/admin') return 'Overview';
    if (pathname === '/admin/users') return 'Users';
    if (pathname === '/admin/recruiter-requests') return 'Recruiter requests';
    if (pathname === '/admin/companies') return 'Companies';
    if (/^\/admin\/companies\/[^/]+$/.test(pathname)) return 'Company';
    if (pathname === '/admin/jobs') return 'Jobs';
    if (pathname === '/admin/applications') return 'Applications';
    if (pathname === '/admin/ai-runs') return 'AI runs';
    if (pathname === '/admin/audit-events') return 'Audit log';
    return 'Administration';
  }

  if (pathname === '/recruiter') return 'Overview';
  if (pathname === '/recruiter/profile') return 'Profile';
  if (pathname === '/recruiter/companies') return 'Companies';
  if (/^\/recruiter\/companies\/[^/]+$/.test(pathname)) return 'Company';
  if (/^\/recruiter\/companies\/[^/]+\/analytics$/.test(pathname)) return 'Analytics';
  if (/^\/recruiter\/companies\/[^/]+\/jobs$/.test(pathname)) return 'Jobs';
  if (/^\/recruiter\/companies\/[^/]+\/jobs\/new$/.test(pathname)) return 'Create job';
  if (/^\/recruiter\/companies\/[^/]+\/jobs\/[^/]+\/applications$/.test(pathname))
    return 'Applicants';
  if (/^\/recruiter\/companies\/[^/]+\/applications\/[^/]+$/.test(pathname))
    return 'Applicant review';
  if (/^\/recruiter\/companies\/[^/]+\/jobs\/[^/]+$/.test(pathname)) return 'Job details';
  return 'Recruiter';
}

function AppNavigation({ items, pathname }: { items: NavigationItem[]; pathname: string }) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Workspace</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <SidebarMenuItem key={item.href}>
              <SidebarMenuButton
                render={<Link href={item.href} />}
                isActive={isActivePath(pathname, item.href)}
                tooltip={item.label}
              >
                <Icon />
                <span>{item.label}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function RecruiterCompanyNavigation({ pathname }: { pathname: string }) {
  const companyId = getCompanyId(pathname);
  if (!companyId) return null;
  const items: NavigationItem[] = [
    { href: `/recruiter/companies/${companyId}`, label: 'Company overview', icon: Building2 },
    { href: `/recruiter/companies/${companyId}/analytics`, label: 'Analytics', icon: BarChart3 },
    { href: `/recruiter/companies/${companyId}/jobs`, label: 'Jobs', icon: BriefcaseBusiness },
  ];
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Company</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <SidebarMenuItem key={item.href}>
              <SidebarMenuButton
                render={<Link href={item.href} />}
                isActive={isActivePath(pathname, item.href)}
                tooltip={item.label}
              >
                <Icon />
                <span>{item.label}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function AccountMenu({ role }: { role: AppRole }) {
  const router = useRouter();
  const session = useAuthSession();
  const { resolvedTheme, setTheme } = useTheme();
  const roleLabel =
    role === 'candidate' ? 'Candidate' : role === 'recruiter' ? 'Recruiter' : 'Admin';
  const email = session?.user.email ?? roleLabel;
  const initials = email.slice(0, 2).toUpperCase();

  async function signOut() {
    try {
      await logout();
    } catch (error) {
      toast.add({
        type: 'error',
        title: 'Server session could not be revoked',
        description: error instanceof Error ? error.message : 'You were signed out on this device.',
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
                aria-label="Open account menu"
              />
            }
          >
            <Avatar size="sm">
              {session?.user.avatarUrl ? (
                <AvatarImage src={session.user.avatarUrl} alt="Account avatar" />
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
                  Profile
                </DropdownMenuItem>
              ) : null}
              {role === 'candidate' ? (
                <DropdownMenuItem render={<Link href="/candidate/settings" />}>
                  <Settings />
                  Settings
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              >
                {resolvedTheme === 'dark' ? <Sun /> : <Moon />}
                {resolvedTheme === 'dark' ? 'Light theme' : 'Dark theme'}
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => void signOut()}>
              <LogOut />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function AppShell({ role, children }: { role: AppRole; children: React.ReactNode }) {
  const pathname = usePathname();
  const navigation =
    role === 'candidate'
      ? candidateNavigation
      : role === 'recruiter'
        ? recruiterNavigation
        : adminNavigation;
  const homeHref =
    role === 'candidate' ? '/candidate' : role === 'recruiter' ? '/recruiter' : '/admin';
  const title = getPageTitle(pathname, role);
  const roleLabel =
    role === 'candidate' ? 'Candidate' : role === 'recruiter' ? 'Recruiter' : 'Admin';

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
                    {roleLabel} workspace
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
