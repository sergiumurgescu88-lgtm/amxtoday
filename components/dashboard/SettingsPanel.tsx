'use client';

import { useEffect, useState, type FormEvent } from 'react';
import * as Switch from '@radix-ui/react-switch';
import {
  Activity,
  CheckCircle2,
  Link2,
  RefreshCw,
  ShieldCheck,
  Unplug,
  XCircle,
} from 'lucide-react';
import { useTradingStore } from '@/hooks/useTradingStore';
import {
  connectCTrader,
  disconnectCTrader,
  fetchCTraderAccount,
  fetchCTraderStatus,
} from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { marketWsClient, type FeedStatusSnapshot } from '@/lib/websocket';
import type { PendingOrder, Position } from '@/types/trading';
import { cn } from '@/lib/utils';
import { BotControlPanel } from '@/components/dashboard/BotControlPanel';

export function SettingsPanel() {
  const settings = useTradingStore((s) => s.settings);
  const theme = useTradingStore((s) => s.theme);
  const setTheme = useTradingStore((s) => s.setTheme);
  const updateSettings = useTradingStore((s) => s.updateSettings);
  const syncBrokerSnapshot = useTradingStore((s) => s.syncBrokerSnapshot);

  const [defaultLots, setDefaultLots] = useState(settings.defaultLots.toString());
  const [maxRisk, setMaxRisk] = useState(settings.maxRiskPercent.toString());
  const [wsUrl, setWsUrl] = useState(settings.wsUrl);
  const [apiUrl, setApiUrl] = useState(settings.apiUrl);
  const [savedNotice, setSavedNotice] = useState(false);

  // cTrader Open API live feed connection state (credentials kept in memory only)
  const [ctStatus, setCtStatus] = useState<FeedStatusSnapshot | null>(
    marketWsClient.getCTraderStatus()
  );
  const [ctEnv, setCtEnv] = useState<'demo' | 'live'>('demo');
  const [ctAccountId, setCtAccountId] = useState('49364330');
  const [ctClientId, setCtClientId] = useState('');
  const [ctClientSecret, setCtClientSecret] = useState('');
  const [ctAccessToken, setCtAccessToken] = useState('');
  const [ctRefreshToken, setCtRefreshToken] = useState('');
  const [ctSubmitting, setCtSubmitting] = useState(false);
  const [ctFeedback, setCtFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void fetchCTraderStatus()
      .then((status: FeedStatusSnapshot) => {
        if (active) setCtStatus(status);
      })
      .catch(() => {
        // Ignore initial status error
      });

    const unsub = marketWsClient.onStatusChange((next) => {
      if (next) setCtStatus(next);
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleConnectCTrader = async (e: FormEvent) => {
    e.preventDefault();
    setCtFeedback(null);

    const parsedAccountId = Number.parseInt(ctAccountId.trim(), 10);
    if (!Number.isFinite(parsedAccountId) || parsedAccountId <= 0) {
      setCtFeedback({
        type: 'error',
        message: 'Enter a valid numeric cTrader Account ID (e.g. 49364330).',
      });
      return;
    }

    if (!ctClientId.trim() || !ctClientSecret.trim() || !ctAccessToken.trim()) {
      setCtFeedback({
        type: 'error',
        message: 'Client ID, Client Secret, and Access Token are required.',
      });
      return;
    }

    setCtSubmitting(true);
    try {
      const res = (await connectCTrader({
        clientId: ctClientId.trim(),
        clientSecret: ctClientSecret.trim(),
        accessToken: ctAccessToken.trim(),
        refreshToken: ctRefreshToken.trim() || undefined,
        accountId: parsedAccountId,
        env: ctEnv,
      })) as { status?: FeedStatusSnapshot };

      if (res.status) {
        setCtStatus(res.status);
      }

      // Clear secret fields from browser state after server handshake
      setCtClientSecret('');
      setCtAccessToken('');
      setCtRefreshToken('');

      const snap = (await fetchCTraderAccount()) as {
        connected: boolean;
        balance: number | null;
        leverage: number;
        positions: Position[];
        pendingOrders: PendingOrder[];
      };
      if (snap.connected) {
        syncBrokerSnapshot({
          balance: snap.balance,
          leverage: snap.leverage,
          positions: snap.positions,
          pendingOrders: snap.pendingOrders,
        });
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['xauusd', 'candles'] }),
        queryClient.invalidateQueries({ queryKey: ['g4markets', 'account'] }),
        queryClient.invalidateQueries({ queryKey: ['trading', 'positions'] }),
      ]);

      marketWsClient.reconnect();
      setCtFeedback({
        type: 'success',
        message: `Connected to cTrader ${ctEnv.toUpperCase()} (${parsedAccountId}) · Streaming live BTCUSD.`,
      });
    } catch (err) {
      setCtFeedback({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Unable to authenticate with cTrader Open API.',
      });
    } finally {
      setCtSubmitting(false);
    }
  };

  const handleDisconnectCTrader = async () => {
    setCtSubmitting(true);
    setCtFeedback(null);
    try {
      const res = (await disconnectCTrader()) as { status?: FeedStatusSnapshot };
      if (res.status) setCtStatus(res.status);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['xauusd', 'candles'] }),
        queryClient.invalidateQueries({ queryKey: ['g4markets', 'account'] }),
      ]);
      setCtFeedback({
        type: 'success',
        message: 'Disconnected cTrader Open API session. Reverted to spot reference feed.',
      });
    } catch (err) {
      setCtFeedback({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Failed to disconnect cTrader session.',
      });
    } finally {
      setCtSubmitting(false);
    }
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    updateSettings({
      defaultLots: Math.max(0.01, Number.parseFloat(defaultLots) || 0.5),
      maxRiskPercent: Math.max(0.25, Number.parseFloat(maxRisk) || 2.0),
      wsUrl,
      apiUrl,
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  const isLiveCTrader = Boolean(
    ctStatus?.connected && ctStatus?.accountAuthenticated
  );

  return (
    <div className="max-w-3xl space-y-6">
      {/* cTrader Open API Live Broker Feed */}
      <form
        onSubmit={handleConnectCTrader}
        className="rounded-xl border border-slate-200 dark:border-[#1E2430] bg-white dark:bg-[#101318] p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-[#1E2430] pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Link2 className="h-4 w-4 text-[#F7931A]" aria-hidden="true" />
              <span>cTrader Open API Live Feed (BTCUSD)</span>
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Connect your cTrader Open API application and Pepperstone Demo/Live account to stream real-time spot ticks, trendbars, and account balance.
            </p>
          </div>

          <div
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold',
              isLiveCTrader
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            )}
          >
            <Activity className="h-3 w-3" aria-hidden="true" />
            <span>
              {isLiveCTrader
                ? `cTrader ${ctStatus?.env.toUpperCase()} Live`
                : 'Spot Reference ($3,705)'}
            </span>
          </div>
        </div>

        {/* Live Telemetry Summary when connected or partially configured */}
        {ctStatus?.configured && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] p-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Broker / Account</div>
              <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                {ctStatus.brokerName ?? ctStatus.env} #{ctStatus.accountId ?? '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Balance</div>
              <div className="mt-0.5 font-mono font-semibold text-[#D97706] dark:text-[#F7931A]">
                {ctStatus.balance !== null
                  ? `${ctStatus.balance.toLocaleString('en-US', { minimumFractionDigits: 2 })} ${ctStatus.currency}`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Symbol Resolved</div>
              <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                {ctStatus.symbolName ?? 'BTCUSD'} {ctStatus.symbolId ? `(#${ctStatus.symbolId})` : ''}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Leverage</div>
              <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                {ctStatus.leverage ? `1:${ctStatus.leverage}` : '—'}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="ct-env"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              cTrader Environment
            </label>
            <select
              id="ct-env"
              value={ctEnv}
              onChange={(e) => setCtEnv(e.target.value === 'live' ? 'live' : 'demo')}
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            >
              <option value="demo">Demo (wss://demo.ctraderapi.com:5036)</option>
              <option value="live">Live (wss://live.ctraderapi.com:5036)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="ct-account-id"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              cTrader Account ID
            </label>
            <input
              id="ct-account-id"
              type="text"
              value={ctAccountId}
              onChange={(e) => setCtAccountId(e.target.value)}
              placeholder="49364330"
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="ct-client-id"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Open API Client ID
            </label>
            <input
              id="ct-client-id"
              type="text"
              value={ctClientId}
              onChange={(e) => setCtClientId(e.target.value)}
              placeholder="App Client ID"
              autoComplete="off"
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="ct-client-secret"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Open API Client Secret
            </label>
            <input
              id="ct-client-secret"
              type="password"
              value={ctClientSecret}
              onChange={(e) => setCtClientSecret(e.target.value)}
              placeholder="App Secret"
              autoComplete="off"
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="ct-access-token"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              OAuth Access Token
            </label>
            <input
              id="ct-access-token"
              type="password"
              value={ctAccessToken}
              onChange={(e) => setCtAccessToken(e.target.value)}
              placeholder="Bearer Access Token"
              autoComplete="off"
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="ct-refresh-token"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              OAuth Refresh Token (Optional)
            </label>
            <input
              id="ct-refresh-token"
              type="password"
              value={ctRefreshToken}
              onChange={(e) => setCtRefreshToken(e.target.value)}
              placeholder="Auto-refresh token"
              autoComplete="off"
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-lg bg-slate-50 dark:bg-[#0B0E12] border border-slate-200 dark:border-[#242B38] px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
          <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Credentials are transmitted securely to the server bridge only and are never saved in browser storage. For permanent auto-connect on boot, set CTRADER_CLIENT_ID, CTRADER_CLIENT_SECRET, CTRADER_ACCESS_TOKEN, CTRADER_REFRESH_TOKEN, and CTRADER_ACCOUNT_ID in Secrets.
          </span>
        </div>

        {(ctFeedback || ctStatus?.lastError) && (
          <div
            className={cn(
              'flex items-center gap-2 rounded-lg px-3 py-2 text-xs',
              ctFeedback?.type === 'success' && !ctStatus?.lastError
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'bg-red-500/10 text-red-600 dark:text-red-400'
            )}
          >
            {ctFeedback?.type === 'success' && !ctStatus?.lastError ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{ctFeedback?.message ?? ctStatus?.lastError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {ctStatus?.configured && (
            <button
              type="button"
              onClick={handleDisconnectCTrader}
              disabled={ctSubmitting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#2a2a2a] px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-red-500/40 hover:text-red-500 transition-colors disabled:opacity-50"
            >
              <Unplug className="h-3.5 w-3.5" />
              <span>Disconnect</span>
            </button>
          )}
          <button
            type="submit"
            disabled={ctSubmitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F7931A] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#F5B800] transition-colors disabled:opacity-50"
          >
            {ctSubmitting && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
            <span>{isLiveCTrader ? 'Reconnect cTrader Feed' : 'Connect cTrader Feed'}</span>
          </button>
        </div>
      </form>

      <form
        onSubmit={handleSave}
        className="rounded-xl border border-slate-200 dark:border-[#1E2430] bg-white dark:bg-[#101318] p-6 space-y-6"
      >
        <div className="border-b border-slate-200 dark:border-[#1E2430] pb-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Execution &amp; Feed Preferences
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Configure default BTCUSD risk sizing, WebSocket streams, and visual theme.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="default-lots"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Default Order Volume (Lots)
            </label>
            <input
              id="default-lots"
              type="number"
              step="0.01"
              value={defaultLots}
              onChange={(e) => setDefaultLots(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="max-risk"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Max Risk Per Trade (%)
            </label>
            <input
              id="max-risk"
              type="number"
              step="0.25"
              value={maxRisk}
              onChange={(e) => setMaxRisk(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4">
          <div>
            <label
              htmlFor="ws-url"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              WebSocket Feed Endpoint
            </label>
            <input
              id="ws-url"
              type="text"
              value={wsUrl}
              onChange={(e) => setWsUrl(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="api-url"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              REST Market API Base URL
            </label>
            <input
              id="api-url"
              type="text"
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0B0E12] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#F7931A] focus:outline-none"
            />
          </div>
        </div>

        {/* Toggle Switches */}
        <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-[#1E2430]">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                Dark Trading Theme
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Obsidian dark surface palette with #F7931A Bitcoin orange accents
              </div>
            </div>
            <Switch.Root
              checked={theme === 'dark'}
              onCheckedChange={(checked) => setTheme(checked ? 'dark' : 'light')}
              aria-label="Toggle dark trading theme"
              className={cn(
                'relative h-6 w-11 rounded-full transition-colors cursor-pointer',
                theme === 'dark' ? 'bg-[#F7931A]' : 'bg-slate-300'
              )}
            >
              <Switch.Thumb
                className={cn(
                  'block h-5 w-5 rounded-full bg-[#090B0E] transition-transform',
                  theme === 'dark' ? 'translate-x-5' : 'translate-x-0.5'
                )}
              />
            </Switch.Root>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                Require Order Confirmation
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Prompt before routing market executions over 2.00 lots
              </div>
            </div>
            <Switch.Root
              checked={settings.confirmOrders}
              onCheckedChange={(checked) =>
                updateSettings({ confirmOrders: checked })
              }
              aria-label="Toggle order confirmation"
              className={cn(
                'relative h-6 w-11 rounded-full transition-colors cursor-pointer',
                settings.confirmOrders
                  ? 'bg-[#F7931A]'
                  : 'bg-slate-300 dark:bg-[#242B38]'
              )}
            >
              <Switch.Thumb
                className={cn(
                  'block h-5 w-5 rounded-full bg-white dark:bg-[#090B0E] transition-transform',
                  settings.confirmOrders ? 'translate-x-5' : 'translate-x-0.5'
                )}
              />
            </Switch.Root>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-emerald-600 dark:text-emerald-400">
            {savedNotice ? 'Preferences saved.' : ''}
          </span>
          <button
            type="submit"
            className="rounded-lg bg-[#F7931A] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#F5B800] transition-colors"
          >
            Save Preferences
          </button>
        </div>
      </form>
    </div>
  );
      <BotControlPanel />

}
