'use client';

import { Component, Suspense, lazy, useCallback, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Sidebar } from '@/components/layout/Sidebar';
import { MobileBottomNav } from '@/components/layout/MobileBottomNav';
import { TopBar } from '@/components/layout/TopBar';
import { Footer } from '@/components/layout/Footer';
import { Notifications } from '@/components/realtime/Notifications';
import { TickerTape } from '@/components/realtime/TickerTape';

const ChatOverlay = lazy(() =>
  import('@/components/chat/ChatOverlay').then((m) => ({
    default: m.ChatOverlay,
  }))
);
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useTradingStore } from '@/hooks/useTradingStore';
import { useAccountSummary } from '@/hooks/useAccountSummary';
import { useMarketStream } from '@/hooks/useMarketStream';
import type { NavRoute } from '@/types/trading';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class DashboardErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  public state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected rendering error occurred.',
    };
  }

  public componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error captured for clean UI recovery
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="py-12 max-w-lg mx-auto">
          <Card
            variant="elevated"
            title="Workspace Recovery"
            subtitle="A module encountered an unexpected state."
          >
            <div className="flex items-start gap-3 text-sm text-slate-600 dark:text-slate-300">
              <AlertTriangle
                className="h-5 w-5 text-amber-500 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p>{this.state.message}</p>
            </div>
            <div className="mt-5 flex justify-end">
              <Button
                variant="primary"
                size="sm"
                onClick={this.handleReset}
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Reload View
              </Button>
            </div>
          </Card>
        </div>
      );
    }

    return this.props.children;
  }
}

export interface MainLayoutProps {
  children: ReactNode;
  routeOverride?: NavRoute;
  onRouteChange?: (route: NavRoute) => void;
  isAuthLoading?: boolean;
}

export function MainLayout({
  children,
  routeOverride,
  onRouteChange,
  isAuthLoading = false,
}: MainLayoutProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signedOutBanner, setSignedOutBanner] = useState(false);

  const storeRoute = useTradingStore((s) => s.activeRoute);
  const setStoreRoute = useTradingStore((s) => s.setActiveRoute);
  const positions = useTradingStore((s) => s.positions);

  useMarketStream();
  const account = useAccountSummary();

  const activeRoute = routeOverride ?? storeRoute;

  const stripQueryStringIfNeeded = useCallback((route: NavRoute) => {
    if (typeof window === 'undefined' || !window.location.search) return;
    if (window.location.pathname.startsWith('/livestream/overlay')) return;
    if (route === 'forgot-password' || route === 'checkout') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('obs') === '1') return;
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  useEffect(() => {
    stripQueryStringIfNeeded(activeRoute);
  }, [activeRoute, stripQueryStringIfNeeded]);

  const handleNavigate = useCallback(
    (nextRoute: NavRoute) => {
      setSignedOutBanner(false);
      stripQueryStringIfNeeded(nextRoute);
      setStoreRoute(nextRoute);
      onRouteChange?.(nextRoute);
    },
    [setStoreRoute, onRouteChange, stripQueryStringIfNeeded]
  );

  const handleToggleCollapse = useCallback(() => {
    setSidebarCollapsed((c) => !c);
  }, []);

  const handleCloseMobile = useCallback(() => {
    setMobileOpen(false);
  }, []);

  const handleOpenMobile = useCallback(() => {
    setMobileOpen(true);
  }, []);

  const handleLogout = useCallback(() => {
    setSignedOutBanner(true);
  }, []);

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#090B0E] text-slate-900 dark:text-slate-100">
      <Sidebar
        activeRoute={activeRoute}
        onNavigate={handleNavigate}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleCollapse}
        mobileOpen={mobileOpen}
        onCloseMobile={handleCloseMobile}
        openPositionsCount={positions.length}
      />

      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <TopBar
          activeRoute={activeRoute}
          account={account}
          onOpenMobileMenu={handleOpenMobile}
          onLogout={handleLogout}
        />
        <TickerTape />
        <MobileBottomNav onOpenMore={handleOpenMobile} />

        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-6">
          <div className="mx-auto max-w-[1600px] space-y-6">
            {signedOutBanner && (
              <Card variant="outlined" className="py-4 px-5">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-slate-700 dark:text-slate-300">
                    Session signed out. Paper desk preview remains active in read-only mode.
                  </span>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setSignedOutBanner(false)}
                  >
                    Reconnect Session
                  </Button>
                </div>
              </Card>
            )}

            {isAuthLoading ? (
              <div
                role="status"
                aria-label="Verifying trading session"
                className="space-y-4 animate-pulse"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="h-28 rounded-[12px] bg-slate-200 dark:bg-[#1a1a1a] border border-slate-200 dark:border-[#2a2a2a]"
                    />
                  ))}
                </div>
                <div className="h-[440px] rounded-[12px] bg-slate-200 dark:bg-[#1a1a1a] border border-slate-200 dark:border-[#2a2a2a]" />
              </div>
            ) : (
              <DashboardErrorBoundary key={activeRoute}>{children}</DashboardErrorBoundary>
            )}
          </div>
        </main>

        <Footer onNavigate={handleNavigate} />
      </div>

      <Notifications position="top-right" />
      {activeRoute !== 'chat' && activeRoute !== 'livestream' && (
        <Suspense fallback={null}>
          <ChatOverlay />
        </Suspense>
      )}
    </div>
  );
}
