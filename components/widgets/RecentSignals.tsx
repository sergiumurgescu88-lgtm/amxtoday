'use client';

import { Suspense, lazy, memo, useMemo, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { useSignals } from '@/lib/queryClient';
import { formatPrice } from '@/lib/format';
import type { Signal } from '@/types';
import { cn } from '@/lib/utils';

const AlertModal = lazy(() =>
  import('@/components/modals/AlertModal').then((m) => ({
    default: m.AlertModal,
  }))
);
const SignalDetailModal = lazy(() =>
  import('@/components/modals/SignalDetailModal').then((m) => ({
    default: m.SignalDetailModal,
  }))
);

type SignalStatus = 'Active' | 'Hit TP1' | 'Closed';

interface EnhancedSignal extends Signal {
  displayStatus: SignalStatus;
}

const EXTRA_SIGNAL_SAMPLES: EnhancedSignal[] = [];

export const RecentSignals = memo(function RecentSignals() {
  const { data: fetchedSignals, isLoading } = useSignals();

  const [filter, setFilter] = useState<'All' | 'Active' | 'Closed'>('All');
  const [selectedSignal, setSelectedSignal] = useState<EnhancedSignal | null>(
    null
  );
  const [alertPrefill, setAlertPrefill] = useState<{ symbol: string; price: number } | null>(null);

  const combinedSignals: EnhancedSignal[] = useMemo(
    () =>
      fetchedSignals && fetchedSignals.length > 0
        ? [
            ...EXTRA_SIGNAL_SAMPLES,
            ...fetchedSignals
              .filter(
                (fs) => !EXTRA_SIGNAL_SAMPLES.some((ex) => ex.id === fs.id)
              )
              .map((fs, idx) => ({
                ...fs,
                displayStatus: ((fs as any).displayStatus ?? (idx === 0 ? 'Active' : 'Closed')) as SignalStatus,
              })),
          ]
        : EXTRA_SIGNAL_SAMPLES,
    [fetchedSignals]
  );

  const filtered = useMemo(
    () =>
      combinedSignals.filter((sig) => {
        if (filter === 'All') return true;
        if (filter === 'Active') {
          return sig.displayStatus === 'Active' || sig.displayStatus === 'Hit TP1';
        }
        return sig.displayStatus === 'Closed';
      }),
    [combinedSignals, filter]
  );

  const calcPctDiff = (base: number, target: number) =>
    (((target - base) / base) * 100).toFixed(2);

  return (
    <>
      <Card
        title="Recent AI Signals"
        subtitle="Confidence-weighted BTCUSD setups"
        action={
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-[#121212] p-1 border border-slate-200 dark:border-[#2a2a2a]">
            {(['All', 'Active', 'Closed'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={cn(
                  'px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                  filter === tab
                    ? 'bg-[#F7931A] text-[#090B0E] font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                )}
              >
                {tab}
              </button>
            ))}
          </div>
        }
      >
        {isLoading && combinedSignals.length === 0 ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-24 rounded-lg bg-slate-200 dark:bg-[#242424]" />
            <div className="h-24 rounded-lg bg-slate-200 dark:bg-[#242424]" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No {filter.toLowerCase()} signals found.
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((sig) => {
              const isBuy = sig.direction === 'buy';
              const slPct = calcPctDiff(sig.entryPrice, sig.stopLoss);
              const tp1Pct = calcPctDiff(sig.entryPrice, sig.takeProfit1);
              const tp2Pct = calcPctDiff(sig.entryPrice, sig.takeProfit2);

              return (
                <div
                  key={sig.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedSignal(sig)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedSignal(sig);
                    }
                  }}
                  className="rounded-xl border border-slate-200 dark:border-[#2a2a2a] bg-slate-50 dark:bg-[#141414] p-4 hover:border-[#F7931A]/45 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F7931A]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 font-semibold',
                          isBuy
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        )}
                      >
                        {isBuy ? (
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {sig.direction.toUpperCase()} {sig.symbol}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">
                        ·
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatDistanceToNow(new Date(sig.timestamp), {
                          addSuffix: true,
                        })}
                      </span>
                    </div>

                    <span
                      className={cn(
                        'text-xs font-medium',
                        sig.displayStatus === 'Active'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : sig.displayStatus === 'Hit TP1'
                          ? 'text-[#D97706] dark:text-[#F7931A]'
                          : 'text-slate-500 dark:text-slate-400'
                      )}
                    >
                      {sig.displayStatus}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs tabular-nums">
                    <div>
                      <span className="text-[11px] font-sans text-slate-500 dark:text-slate-400 block">
                        Entry
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        ${formatPrice(sig.entryPrice)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] font-sans text-slate-500 dark:text-slate-400 block">
                        SL
                      </span>
                      <span className="text-red-600 dark:text-red-400">
                        ${formatPrice(sig.stopLoss)} ({slPct}%)
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] font-sans text-slate-500 dark:text-slate-400 block">
                        TP1
                      </span>
                      <span className="text-emerald-600 dark:text-emerald-400">
                        ${formatPrice(sig.takeProfit1)} (+{Math.abs(Number(tp1Pct)).toFixed(2)}%)
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] font-sans text-slate-500 dark:text-slate-400 block">
                        TP2
                      </span>
                      <span className="text-emerald-600 dark:text-emerald-400">
                        ${formatPrice(sig.takeProfit2)} (+{Math.abs(Number(tp2Pct)).toFixed(2)}%)
                      </span>
                    </div>
                  </div>

                  {/* Confidence Bar + MTF Badge */}
                  <div className="mt-3 flex items-center gap-3">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      Confidence {sig.confidence}%
                    </span>
                    <div className="h-1.5 flex-1 rounded-full bg-slate-200 dark:bg-[#2a2a2a] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#FFA500] to-[#F7931A]"
                        style={{ width: `${sig.confidence}%` }}
                      />
                    </div>
                    {/* MTF Alignment Badge */}
                    {(() => {
                      const mtf = (sig as any).multiTimeframe;
                      if (!mtf || typeof mtf.aligned !== 'number') return null;
                      const aligned = mtf.aligned;
                      const badgeColor =
                        aligned === 3 ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30' :
                        aligned === 2 ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30' :
                        'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30';
                      const badgeText =
                        aligned === 3 ? '🟢 3/3 ALIGNED' :
                        aligned === 2 ? '🟡 2/3 ALIGNED' :
                        '⚪ 1/3 MIXED';
                      return (
                        <span className={cn('ml-2 px-2 py-0.5 rounded-md text-[10px] font-semibold border', badgeColor)}>
                          {badgeText}
                        </span>
                      );
                    })()}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {selectedSignal !== null && (
        <Suspense fallback={null}>
          <SignalDetailModal
            signal={selectedSignal}
            onOpenChange={(open) => {
              if (!open) setSelectedSignal(null);
            }}
            onOpenAlertModal={(symbol, price) => setAlertPrefill({ symbol, price })}
          />
        </Suspense>
      )}

      {alertPrefill !== null && (
        <Suspense fallback={null}>
          <AlertModal
            open={alertPrefill !== null}
            onOpenChange={(open) => {
              if (!open) setAlertPrefill(null);
            }}
            initialSymbol={alertPrefill?.symbol}
            initialPrice={alertPrefill?.price}
          />
        </Suspense>
      )}
    </>
  );
});
