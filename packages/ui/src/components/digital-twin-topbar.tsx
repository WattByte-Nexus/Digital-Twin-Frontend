import {
  Activity,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  LogOut,
  Moon,
  Search,
  Settings,
  Sun,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn } from "../lib/utils";
import { Avatar, AvatarFallback } from "./avatar";
import { Button } from "./button";
import { DigitalTwinHelp } from "./digital-twin-help";
import { Kbd } from "./kbd";
import {
  DigitalTwinAlertsDropdown,
  type DigitalTwinAlertSummary,
} from "./digital-twin-alerts-dropdown";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";

export interface DigitalTwinOperator {
  name: string;
  role: string;
  initials: string;
}

export interface DigitalTwinTopbarProps {
  alerts?: readonly DigitalTwinAlertSummary[];
  alertsCount?: number;
  alertsPanelContainer?: Element | DocumentFragment | null;
  mapToolbar?: ReactNode;
  operator: DigitalTwinOperator;
  organizationName: string;
  sidebarTrigger?: ReactNode;
  themeMode?: "light" | "dark";
  onOpenAdministration?: () => void;
  onOpenAccount?: () => void;
  onOpenAlerts?: () => void;
  onOpenDiagnostics?: () => void;
  onOpenExpertWorkspace?: () => void;
  onOpenSearch?: () => void;
  onSignOut?: () => void;
  onToggleTheme?: () => void;
}

function IconAction({
  label,
  icon: Icon,
  onClick,
  overlayClassName,
}: {
  label: string;
  icon: LucideIcon;
  onClick?: () => void;
  overlayClassName: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          className="h-11 w-11 shrink-0 text-muted-foreground hover:text-foreground"
          onClick={onClick}
          size="icon"
          type="button"
          variant="ghost"
        >
          <Icon aria-hidden="true" className="h-4 w-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent className={overlayClassName}>{label}</TooltipContent>
    </Tooltip>
  );
}

function MenuAction({
  children,
  icon: Icon,
  onSelect,
}: {
  children: ReactNode;
  icon: LucideIcon;
  onSelect?: () => void;
}) {
  return (
    <DropdownMenuItem onSelect={onSelect}>
      <Icon aria-hidden="true" className="me-2 h-4 w-4 text-muted-foreground" />
      {children}
    </DropdownMenuItem>
  );
}

export function DigitalTwinTopbar({
  alerts = [],
  alertsCount = 0,
  alertsPanelContainer,
  mapToolbar,
  operator,
  organizationName,
  sidebarTrigger,
  themeMode = "dark",
  onOpenAdministration,
  onOpenAccount,
  onOpenAlerts,
  onOpenDiagnostics,
  onOpenExpertWorkspace,
  onOpenSearch,
  onSignOut,
  onToggleTheme,
}: DigitalTwinTopbarProps) {
  const [isMapToolbarCollapsed, setIsMapToolbarCollapsed] = useState(false);
  const themeLabel =
    themeMode === "dark" ? "Switch to light mode" : "Switch to dark mode";
  const ThemeIcon = themeMode === "dark" ? Sun : Moon;
  const themeClassName = themeMode === "dark" ? "dark" : "theme-light";
  const overlayClassName = cn(themeClassName, "surface-glass-overlay");

  return (
    <TooltipProvider delayDuration={300}>
      <div className="@container/chrome shrink-0">
      <div className={cn(mapToolbar && "@[65rem]/chrome:flex @[65rem]/chrome:items-center @[65rem]/chrome:border-b @[65rem]/chrome:border-separator @[65rem]/chrome:bg-card @[65rem]/chrome:px-3")}>
      <header
        aria-label="Digital Twin application header"
        className={cn(
          themeClassName,
          "@container/topbar flex h-16 w-full min-w-0 shrink-0 items-center border-b border-separator bg-card px-4 text-card-foreground shadow-none",
          mapToolbar && "@[65rem]/chrome:contents"
        )}
      >
        {sidebarTrigger ? (
          <div className="me-1 flex shrink-0 items-center">
            {sidebarTrigger}
          </div>
        ) : null}

        <div className="order-last ms-auto flex min-w-0 items-center gap-1 @sm/topbar:gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Search regions, assets, and runs"
                className="h-11 min-w-11 gap-2 px-2.5 text-muted-foreground hover:text-foreground"
                onClick={onOpenSearch}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Search aria-hidden="true" className="h-4 w-4" />
                <span className="hidden text-xs @5xl/topbar:inline">
                  Search
                </span>
                <Kbd className="hidden @5xl/topbar:inline-flex">/</Kbd>
              </Button>
            </TooltipTrigger>
            <TooltipContent className={overlayClassName}>
              Search regions, assets, and runs
            </TooltipContent>
          </Tooltip>

          <IconAction
            icon={ThemeIcon}
            label={themeLabel}
            onClick={onToggleTheme}
            overlayClassName={overlayClassName}
          />

          <DigitalTwinHelp theme={themeMode} />

          {onOpenAlerts || alerts.length > 0 || alertsCount > 0 ? <DigitalTwinAlertsDropdown
            alerts={alerts}
            alertsCount={alertsCount}
            inboxContainer={alertsPanelContainer}
            onOpenAlerts={onOpenAlerts}
            overlayClassName={overlayClassName}
          /> : null}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label="Open operator and system menu"
                className="h-11 min-w-11 gap-2.5 px-1.5 @sm/topbar:px-2.5"
                size="sm"
                type="button"
                variant="ghost"
              >
                <Avatar className="h-8 w-8 shrink-0">
                  <AvatarFallback className="bg-primary text-xs font-bold text-primary-foreground">
                    {operator.initials}
                  </AvatarFallback>
                </Avatar>
                <span className="hidden min-w-0 text-start @[96rem]/topbar:block">
                  <span className="block max-w-32 truncate text-xs font-medium">
                    {operator.name}
                  </span>
                  <span className="block max-w-32 truncate text-[10px] font-normal text-muted-foreground">
                    {operator.role}
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className="hidden h-3.5 w-3.5 shrink-0 text-muted-foreground @sm/topbar:block"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className={cn(
                overlayClassName,
                "w-80 min-w-[var(--radix-dropdown-menu-trigger-width)]"
              )}
            >
              <DropdownMenuLabel>
                <span className="block truncate">{operator.name}</span>
                <span className="block truncate text-xs font-normal text-muted-foreground">
                  {operator.role} · {organizationName}
                </span>
                <span className="block text-xs font-normal text-muted-foreground">
                  Decision support only
                </span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {onOpenAccount ? <MenuAction icon={Settings} onSelect={onOpenAccount}>Account and usage</MenuAction> : null}
              <MenuAction icon={Activity} onSelect={onOpenDiagnostics}>
                Diagnostics
              </MenuAction>
              {onOpenExpertWorkspace ? (
                <MenuAction icon={Wrench} onSelect={onOpenExpertWorkspace}>
                  Open Expert GIS workspace
                  <ExternalLink
                    aria-hidden="true"
                    className="ms-auto h-3.5 w-3.5"
                  />
                </MenuAction>
              ) : null}
              {onOpenAdministration ? (
                <MenuAction icon={Settings} onSelect={onOpenAdministration}>
                  Administration
                </MenuAction>
              ) : null}
              {onSignOut ? (
                <>
                  <DropdownMenuSeparator />
                  <MenuAction icon={LogOut} onSelect={onSignOut}>
                    Sign out
                  </MenuAction>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {mapToolbar ? (
        <nav
          aria-label="Map controls"
          className={cn(
            themeClassName,
            "@container/mapbar flex w-full min-w-0 shrink-0 items-center border-b border-separator bg-card text-card-foreground shadow-none",
            "@[65rem]/chrome:h-16 @[65rem]/chrome:flex-1 @[65rem]/chrome:border-0 @[65rem]/chrome:px-0",
            isMapToolbarCollapsed
              ? "h-8 justify-end px-3"
              : "h-12 overflow-x-auto px-1 sm:px-3"
          )}
        >
          {isMapToolbarCollapsed ? (
            <Button
              aria-label="Show map controls"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setIsMapToolbarCollapsed(false)}
              size="sm"
              type="button"
              variant="ghost"
            >
              <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
              Show map controls
            </Button>
          ) : (
            <>
              {mapToolbar}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="Collapse map controls"
                    className="ms-auto size-11 shrink-0 text-muted-foreground hover:text-foreground"
                    onClick={() => setIsMapToolbarCollapsed(true)}
                    size="icon"
                    type="button"
                    variant="ghost"
                  >
                    <ChevronUp aria-hidden="true" className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent className={overlayClassName}>
                  Collapse map controls
                </TooltipContent>
              </Tooltip>
            </>
          )}
        </nav>
      ) : null}
      </div>
      </div>
    </TooltipProvider>
  );
}
