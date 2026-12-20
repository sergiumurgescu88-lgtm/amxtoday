'use client';

import { memo, useMemo, useRef, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileText } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { useTradingStore } from '@/hooks/useTradingStore';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

type Horizon = 'Daily' | 'Weekly' | 'Monthly';

interface EquityDataPoint {
  label: string;
  equity: number;
  pnl: number;
  drawdownPct: number;
  drawdownBand: number;
  tradeNote?: string;
}


const DAILY_30_DATA: EquityDataPoint[] = [];

const WEEKLY_DATA: EquityDataPoint[] = []

const MONTHLY_DATA: EquityDataPoint[] = []

export const PerformanceChart = memo(function PerformanceChart() {
  const [horizon, setHorizon] = useState<Horizon>('Daily');
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const theme = useTradingStore((s) => s.theme);
  const balance = useTradingStore((s) => s.accountBaseBalance);

  const isDark = theme === 'dark';

  const seriesData = useMemo(() => {
    const base = balance || 0;
    return [{ label: 'Now', equity: base, pnl: 0, drawdownPct: 0, drawdownBand: base }];
  }, [balance]);

  const annotatedPoints = useMemo(
    () => seriesData.filter((pt) => Boolean(pt.tradeNote)),
    [seriesData]
  );

  const handleExportPng = () => {
    const svgEl = chartContainerRef.current?.querySelector('svg');
    if (!svgEl) return;

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgEl);
    const svgBlob = new Blob([svgString], {
      type: 'image/svg+xml;charset=utf-8',
    });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();

    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = svgEl.clientWidth * 2 || 1200;
      canvas.height = svgEl.clientHeight * 2 || 600;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = isDark ? '#1a1a1a' : '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `btcusd-equity-curve-${horizon.toLowerCase()}.png`;
        link.click();
      }
      URL.revokeObjectURL(url);
      setExportStatus('PNG exported');
      setTimeout(() => setExportStatus(null), 2000);
    };

    img.src = url;
  };

  const handleExportPdf = () => {
    if (typeof window !== 'undefined') {
      window.print();
      setExportStatus('Print/PDF dialog opened');
      setTimeout(() => setExportStatus(null), 2000);
    }
  };

  return (
    <Card
      action={
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-[#121212] p-1 border border-slate-200 dark:border-[#2a2a2a]">
            {(['Daily', 'Weekly', 'Monthly'] as Horizon[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setHorizon(tab)}
                className={cn(
                  'px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                  horizon === tab
                    ? 'bg-[#F7931A] text-[#090B0E] font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                )}
              >
                {tab}
              </button>
            ))}
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportPng}
            leftIcon={<Download className="h-3.5 w-3.5" />}
          >
            PNG
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportPdf}
            leftIcon={<FileText className="h-3.5 w-3.5" />}
          >
            PDF
          </Button>
        </div>
      }
    >
      <div className="mb-3">
        <h3 className="text-base font-semibold text-slate-900 dark:text-white">30-Day Equity Curve & Drawdown</h3>
        <p className="text-lg font-bold text-[#F7931A] mt-1">Real Account Equity · Base {formatCurrency(balance || 0)} · No closed trades yet</p>
      </div>
      {seriesData.length <= 1 && (
        <div className="mb-3 rounded-lg border border-amber-300/40 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          No closed trades yet — showing current real equity; the curve populates as you trade.
        </div>
      )}
      <div ref={chartContainerRef} className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={seriesData}
            margin={{ top: 14, right: 16, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id="drawdownShade" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#EF4444" stopOpacity={0.22} />
                <stop offset="100%" stopColor="#EF4444" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid
              stroke={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)'}
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="label"
              stroke={isDark ? '#64748B' : '#475569'}
              tick={{ fontSize: 11 }}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              stroke={isDark ? '#64748B' : '#475569'}
              tick={{ fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              domain={['auto', 'auto']}
              tickFormatter={(v: number) => `$${(v / 1000).toFixed(1)}k`}
            />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const pt = payload[0]?.payload as EquityDataPoint | undefined;
                if (!pt) return null;
                return (
                  <div className="rounded-lg border border-slate-200 dark:border-[#2a2a2a] bg-white dark:bg-[#141414] p-2.5 shadow-xl text-xs space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {pt.label}
                    </div>
                    <div className="font-mono tabular-nums text-[#D97706] dark:text-[#F7931A]">
                      Equity: {formatCurrency(pt.equity)}
                    </div>
                    <div
                      className={cn(
                        'font-mono tabular-nums',
                        pt.pnl >= 0 ? 'text-emerald-500' : 'text-red-500'
                      )}
                    >
                      Period P&amp;L: {formatCurrency(pt.pnl, true)}
                    </div>
                    <div className="font-mono tabular-nums text-red-400">
                      Drawdown: -{pt.drawdownPct.toFixed(2)}%
                    </div>
                    {pt.tradeNote && (
                      <div className="pt-1 border-t border-slate-200 dark:border-[#2a2a2a] text-[11px] text-slate-500 dark:text-slate-300">
                        {pt.tradeNote}
                      </div>
                    )}
                  </div>
                );
              }}
            />
            <Area
              type="monotone"
              dataKey="drawdownBand"
              stroke="none"
              fill="url(#drawdownShade)"
              baseValue={balance || 0}
            />
            <Line
              type="monotone"
              dataKey="equity"
              stroke="#F7931A"
              strokeWidth={2.5}
              dot={{ r: 2.5, fill: '#F7931A' }}
              activeDot={{ r: 5, fill: '#FFA500' }}
            />
            {annotatedPoints.map((pt) => (
              <ReferenceDot
                key={pt.label}
                x={pt.label}
                y={pt.equity}
                r={5}
                fill={pt.pnl >= 0 ? '#10B981' : '#EF4444'}
                stroke="#090B0E"
                strokeWidth={1.5}
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 rounded-xs bg-[#F7931A]" />
            Equity Curve
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 rounded-xs bg-red-500/40" />
            Drawdown Region
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 rounded-xs bg-emerald-500" />
            Real Account Equity
          </span>
        </div>
        {exportStatus && (
          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
            {exportStatus}
          </span>
        )}
      </div>
    </Card>
  );
});
