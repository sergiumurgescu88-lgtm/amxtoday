'use client';

import { LayoutDashboard, TrendingUp, Zap, History, MoreHorizontal } from 'lucide-react';
import { useTradingStore } from '@/hooks/useTradingStore';
import type { NavRoute } from '@/types/trading';
import { cn } from '@/lib/utils';

interface MobileBottomNavProps {
  onOpenMore: () => void;
}

const TABS: { id: NavRoute; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Home', icon: LayoutDashboard },
  { id: 'terminal', label: 'Trade', icon: TrendingUp },
  { id: 'signals', label: 'Signals', icon: Zap },
  { id: 'backtest', label: 'Backtest', icon: History },
];

export function MobileBottomNav({ onOpenMore }: MobileBottomNavProps) {
  const activeRoute = useTradingStore((s) => s.activeRoute);
  const setActiveRoute = useTradingStore((s) => s.setActiveRoute);

  return (
    <nav
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-slate-200 dark:border-[#1E2430] bg-white/95 dark:bg-[#0D1016]/95 backdrop-blur safe-bottom"
      aria-label="Mobile navigation"
    >
      <div className="grid grid-cols-5">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeRoute === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveRoute(tab.id)}
              className={cn(
                'flex flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition-colors',
                active
                  ? 'text-[#F7931A]'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              )}
            >
              <Icon className="h-5 w-5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={onOpenMore}
          className="flex flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
        >
          <MoreHorizontal className="h-5 w-5" />
          <span>More</span>
        </button>
      </div>
    </nav>
  );
}
