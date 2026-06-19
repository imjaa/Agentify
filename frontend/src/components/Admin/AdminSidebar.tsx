/**
 * Admin Sidebar Component
 * Collapsible sidebar for admin dashboard navigation
 */

import {
  Activity,
  AlertCircle,
  Briefcase,
  Calendar,
  ChevronRight,
  FileText,
  Globe,
  MessageSquare,
  Phone,
  SearchCode,
  Settings,
  Target,
  Timer,
  Webhook,
  Zap,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
} from '@/components/ui/sidebar';

// Main navigation items
const mainNavItems = [
  {
    title: 'Clients Meetings',
    url: '/app/admin/meetings',
    icon: Calendar,
  },
  {
    title: 'Clients Deals',
    url: '/app/admin/deals',
    icon: Briefcase,
  },
  {
    title: 'BarrierX Info',
    url: '/app/admin/barrierx-info',
    icon: Target,
  },
  {
    title: 'Investigations',
    url: '/app/admin/agentx-investigations',
    icon: SearchCode,
  },
  {
    title: 'Workflows',
    url: '/app/admin/workflows',
    icon: Zap,
  },
];

// External API sub-navigation items
const externalApiNavItems = [
  {
    title: 'REX Calls',
    url: '/app/admin/external-api/rex-calls',
    icon: Phone,
  },
];

// Logs sub-navigation items
const logsNavItems = [
  {
    title: 'Overview',
    url: '/app/admin/logs',
    icon: Activity,
  },
  {
    title: 'Calls',
    url: '/app/admin/logs/calls',
    icon: Phone,
  },
  {
    title: 'SMS',
    url: '/app/admin/logs/sms',
    icon: MessageSquare,
  },
  {
    title: 'Webhooks',
    url: '/app/admin/logs/webhooks',
    icon: Webhook,
  },
  {
    title: 'CRM Actions',
    url: '/app/admin/logs/crm-actions',
    icon: FileText,
  },
  {
    title: 'Schedulers',
    url: '/app/admin/logs/scheduler',
    icon: Timer,
  },
  {
    title: 'Errors',
    url: '/app/admin/logs/errors',
    icon: AlertCircle,
  },
];

export function AdminSidebar() {
  const navigate = useNavigate();
  const location = useLocation();

  const isActive = (url: string) => {
    if (url === '/app/admin/meetings') {
      return location.pathname === '/app/admin' || location.pathname === '/app/admin/meetings';
    }
    if (url === '/app/admin/logs') {
      return location.pathname === '/app/admin/logs';
    }
    return location.pathname === url;
  };

  const isLogsActive = location.pathname.startsWith('/app/admin/logs');
  const isExternalApiActive = location.pathname.startsWith('/app/admin/external-api');

  return (
    <Sidebar collapsible="icon" className="border-r border-default">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
              onClick={() => navigate('/app/admin')}
            >
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg">
                <svg
                  className="h-[1.25rem] w-auto"
                  viewBox="0 0 42 28"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M42 28H28V14L42 28Z" fill="#53A17D" />
                  <path d="M28 14V0L42 2.00272e-06L28 14Z" fill="#2D6A4F" />
                  <path d="M14 28V14H28L14 28Z" fill="#2D6A4F" />
                  <path d="M28 14H14V0L28 14Z" fill="#53A17D" />
                  <path d="M14 28H0L14 14V28Z" fill="#53A17D" />
                  <path d="M14 14L0 0H14V14Z" fill="#53A17D" />
                </svg>
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">AgentX</span>
                <span className="truncate text-xs">Admin Dashboard</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Navigation</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {/* Main nav items */}
              {mainNavItems.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton
                    asChild
                    isActive={isActive(item.url)}
                    tooltip={item.title}
                  >
                    <button onClick={() => navigate(item.url)}>
                      <item.icon size={18} />
                      <span>{item.title}</span>
                    </button>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}

              {/* External API collapsible menu */}
              <Collapsible
                asChild
                defaultOpen={isExternalApiActive}
                className="group/collapsible"
              >
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton tooltip="External API" isActive={isExternalApiActive}>
                      <Globe size={18} />
                      <span>External API</span>
                      <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <SidebarMenuSub>
                      {externalApiNavItems.map((item) => (
                        <SidebarMenuSubItem key={item.title}>
                          <SidebarMenuSubButton
                            asChild
                            isActive={isActive(item.url)}
                          >
                            <button onClick={() => navigate(item.url)}>
                              <item.icon size={18} />
                              <span>{item.title}</span>
                            </button>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>

              {/* Logs collapsible menu */}
              <Collapsible
                asChild
                defaultOpen={isLogsActive}
                className="group/collapsible"
              >
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton tooltip="Logs" isActive={isLogsActive}>
                      <Activity size={18} />
                      <span>Logs</span>
                      <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <SidebarMenuSub>
                      {logsNavItems.map((item) => (
                        <SidebarMenuSubItem key={item.title}>
                          <SidebarMenuSubButton
                            asChild
                            isActive={isActive(item.url)}
                          >
                            <button onClick={() => navigate(item.url)}>
                              <item.icon size={18} />
                              <span>{item.title}</span>
                            </button>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      {/* Footer */}
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              isActive={location.pathname.startsWith('/app/admin/settings')}
              tooltip="Settings"
            >
              <button onClick={() => navigate('/app/admin/settings')}>
                <Settings size={18} />
                <span>Settings</span>
              </button>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
