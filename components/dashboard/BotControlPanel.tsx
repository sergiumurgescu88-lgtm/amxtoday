'use client';

import { useEffect, useState } from 'react';
import { Activity, Play, Square, RefreshCw } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

interface BotStatus {
  enabled: boolean;
  running: boolean;
  intervalMs: number;
  minConfidence: number;
  maxDailyLossPct: number;
  volumeLots: number;
  tradesExecuted: number;
  lastSignalId: string | null;
}

interface TradeLogEntry {
  timestamp: string;
  signalId: string;
  direction: string;
  entryPrice: number;
  stopLossPips: number;
  takeProfitPips: number;
  confidence: number;
  executed: boolean;
  reason?: string;
}

export function BotControlPanel() {
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [log, setLog] = useState<TradeLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fetchStatus = async () => {
    try {
      const res = await fetch('/api/bot/status');
      const data = await res.json();
      setStatus(data);
    } catch (err) {
      console.error('Failed to fetch bot status:', err);
    }
  };

  const fetchLog = async () => {
    try {
      const res = await fetch('/api/bot/log');
      const data = await res.json();
      setLog(data);
    } catch (err) {
      console.error('Failed to fetch bot log:', err);
    }
  };

  const handleStart = async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/bot/start', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        setStatus(data.status);
        setFeedback({ type: 'success', message: 'Bot started successfully.' });
      } else {
        setFeedback({ type: 'error', message: 'Failed to start bot.' });
      }
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unknown error' });
    } finally {
      setLoading(false);
    }
  };

  const handleStop = async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/bot/stop', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        setStatus(data.status);
        setFeedback({ type: 'success', message: 'Bot stopped.' });
      } else {
        setFeedback({ type: 'error', message: 'Failed to stop bot.' });
      }
    } catch (err) {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unknown error' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    fetchLog();
    const interval = setInterval(() => {
      fetchStatus();
      fetchLog();
    }, 10000);
    return () => clearInterval(interval);
  }, []);

  if (!status) {
    return (
      <Card variant="elevated" title="Auto-Trader Bot" subtitle="Loading...">
        <div className="py-8 text-center text-sm text-slate-500">Loading bot status...</div>
      </Card>
    );
  }

  return (
    <Card variant="elevated" title="Auto-Trader Bot" subtitle="Confidence > 70% · G4 Risk Limits">
      <div className="space-y-4">
        {/* Status indicator */}
        <div className="flex items-center gap-3">
          <div
            className={cn(
              'h-3 w-3 rounded-full',
              status.running ? 'bg-green-500 animate-pulse' : 'bg-slate-400'
            )}
          />
          <span className="text-sm font-medium">
            {status.running ? 'Running' : 'Stopped'}
          </span>
          <span className="text-xs text-slate-500">
            · Poll every {status.intervalMs / 1000}s
          </span>
        </div>

        {/* Config grid */}
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0E12] p-3">
            <div className="text-xs text-slate-500">Min Confidence</div>
            <div className="font-mono font-semibold">{status.minConfidence}%</div>
          </div>
          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0E12] p-3">
            <div className="text-xs text-slate-500">Max Daily Loss</div>
            <div className="font-mono font-semibold">{status.maxDailyLossPct}%</div>
          </div>
          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0E12] p-3">
            <div className="text-xs text-slate-500">Volume per Trade</div>
            <div className="font-mono font-semibold">{status.volumeLots} BTC</div>
          </div>
          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0E12] p-3">
            <div className="text-xs text-slate-500">Trades Executed</div>
            <div className="font-mono font-semibold">{status.tradesExecuted}</div>
          </div>
        </div>

        {/* Control buttons */}
        <div className="flex gap-2">
          <Button
            variant="primary"
            size="sm"
            onClick={handleStart}
            disabled={status.running || loading}
            leftIcon={<Play className="h-4 w-4" />}
          >
            Start
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={handleStop}
            disabled={!status.running || loading}
            leftIcon={<Square className="h-4 w-4" />}
          >
            Stop
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { fetchStatus(); fetchLog(); }}
            leftIcon={<RefreshCw className="h-4 w-4" />}
          >
            Refresh
          </Button>
        </div>

        {/* Feedback */}
        {feedback && (
          <div
            className={cn(
              'rounded-lg px-3 py-2 text-sm',
              feedback.type === 'success'
                ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400'
                : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400'
            )}
          >
            {feedback.message}
          </div>
        )}

        {/* Trade log */}
        <div className="border-t border-slate-200 dark:border-[#242B38] pt-4">
          <div className="text-xs font-medium text-slate-500 mb-2">Recent Activity</div>
          {log.length === 0 ? (
            <div className="text-sm text-slate-500 py-4 text-center">No trades yet</div>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {log.slice(-10).reverse().map((entry, idx) => (
                <div
                  key={idx}
                  className="rounded-lg bg-slate-50 dark:bg-[#0B0E12] p-2 text-xs"
                >
                  <div className="flex justify-between">
                    <span className="font-mono">
                      {entry.direction.toUpperCase()} @ {entry.entryPrice}
                    </span>
                    <span className={cn(
                      'font-semibold',
                      entry.executed ? 'text-green-600' : 'text-slate-500'
                    )}>
                      {entry.executed ? 'EXECUTED' : 'SKIPPED'}
                    </span>
                  </div>
                  <div className="text-slate-500 mt-1">
                    Conf: {entry.confidence}% · SL: {entry.stopLossPips} pips · TP: {entry.takeProfitPips} pips
                  </div>
                  {entry.reason && (
                    <div className="text-slate-400 mt-1 italic">{entry.reason}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
