import crypto from 'node:crypto';
import WebSocket from 'ws';
import type {
  CandlePoint,
  PendingOrder,
  Position,
  QuoteTick,
  Timeframe,
} from '@/types/trading';
import { createInitialQuote } from '@/lib/market-engine';

export type CTraderEnv = 'demo' | 'live';

export interface CTraderCredentialsInput {
  clientId: string;
  clientSecret: string;
  accessToken: string;
  refreshToken?: string;
  accountId: number;
  env?: CTraderEnv;
}

export interface CTraderStatus {
  configured: boolean;
  connected: boolean;
  appAuthenticated: boolean;
  accountAuthenticated: boolean;
  env: CTraderEnv;
  accountId: number | null;
  brokerName: string | null;
  symbolName: string | null;
  symbolId: number | null;
  balance: number | null;
  currency: string;
  leverage: number | null;
  source: 'ctrader' | 'fallback';
  lastTickAt: number | null;
  lastError: string | null;
}

export interface CTraderAccountSnapshot {
  connected: boolean;
  source: 'ctrader' | 'fallback';
  accountId: number | null;
  balance: number | null;
  equity: number | null;
  margin: number;
  freeMargin: number;
  marginLevel: number;
  currency: string;
  leverage: number;
  brokerName: string | null;
  positions: Position[];
  pendingOrders: PendingOrder[];
}

const PAYLOAD_TYPE = {
  HEARTBEAT_EVENT: 51,
  ERROR_RES: 50,
  APPLICATION_AUTH_REQ: 2100,
  APPLICATION_AUTH_RES: 2101,
  ACCOUNT_AUTH_REQ: 2102,
  ACCOUNT_AUTH_RES: 2103,
  SYMBOLS_LIST_REQ: 2114,
  SYMBOLS_LIST_RES: 2115,
  TRADER_REQ: 2121,
  TRADER_RES: 2122,
  RECONCILE_REQ: 2124,
  RECONCILE_RES: 2125,
  SUBSCRIBE_SPOTS_REQ: 2127,
  SUBSCRIBE_SPOTS_RES: 2128,
  SPOT_EVENT: 2131,
  GET_TRENDBARS_REQ: 2137,
  GET_TRENDBARS_RES: 2138,
  OA_ERROR_RES: 2142,
  REFRESH_TOKEN_REQ: 2173,
  REFRESH_TOKEN_RES: 2174,
  NEW_ORDER_REQ: 2106,
  CLOSE_POSITION_REQ: 2111,
  EXECUTION_EVENT: 2126,
} as const;

const TIMEFRAME_TO_CTRADER_PERIOD: Record<Timeframe, string> = {
  '1m': 'M1',
  '5m': 'M5',
  '15m': 'M15',
  '1H': 'H1',
  '4H': 'H4',
  '1D': 'D1',
  '1W': 'W1',
};

const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1H': 3_600_000,
  '4H': 14_400_000,
  '1D': 86_400_000,
  '1W': 604_800_000,
};

interface PendingRpc {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface RawTrendbar {
  volume?: number | string;
  low?: number | string;
  deltaOpen?: number | string;
  deltaHigh?: number | string;
  deltaClose?: number | string;
  utcTimestampInMinutes?: number | string;
}

class CTraderOpenApiManager {
  private credentials: CTraderCredentialsInput | null = null;
  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshIntervalTimer: ReturnType<typeof setInterval> | null = null;
  private manualClose = false;
  private reconnectAttempt = 0;

  private appAuthenticated = false;
  private accountAuthenticated = false;
  private xauSymbolId: number | null = null;
  private xauSymbolName: string | null = null;
  private xauDigits = 2;
  private xauLotSize = 10000; // cTrader 1 lot XAUUSD = 100 oz -> volume 10000 cents

  private lastBid: number | null = null;
  private lastAsk: number | null = null;
  private prevDailyClose: number | null = null;
  private dailyHigh: number | null = null;
  private dailyLow: number | null = null;
  private latestQuote: QuoteTick = createInitialQuote();
  private lastTickAt: number | null = null;
  private lastError: string | null = null;

  private brokerName: string | null = null;
  private balance: number | null = null;
  private currency = 'EUR';
  private leverage = 30;
  private positions: Position[] = [];
  private pendingOrders: PendingOrder[] = [];

  private pendingRpcs = new Map<string, PendingRpc>();
  private candleCache = new Map<Timeframe, { at: number; candles: CandlePoint[] }>();
  private tickListeners = new Set<(event: { quote: QuoteTick; source: 'ctrader' | 'fallback' }) => void>();
  private statusListeners = new Set<(status: CTraderStatus) => void>();

  public initFromEnv(): void {
    const clientId = process.env['CTRADER_CLIENT_ID']?.trim();
    const clientSecret = process.env['CTRADER_CLIENT_SECRET']?.trim();
    const accessToken = process.env['CTRADER_ACCESS_TOKEN']?.trim();
    const refreshToken = process.env['CTRADER_REFRESH_TOKEN']?.trim();
    const accountIdRaw = process.env['CTRADER_ACCOUNT_ID']?.trim();
    const envRaw = process.env['CTRADER_ENV']?.trim().toLowerCase();

    if (clientId && clientSecret && accessToken && accountIdRaw) {
      const accountId = Number(accountIdRaw);
      if (Number.isFinite(accountId) && accountId > 0) {
        void this.connect({
          clientId,
          clientSecret,
          accessToken,
          refreshToken: refreshToken || undefined,
          accountId,
          env: envRaw === 'live' ? 'live' : 'demo',
        });
      }
    }
  }

  public getStatus(): CTraderStatus {
    const isLive = this.isLiveActive();

    return {
      configured: Boolean(this.credentials),
      connected: this.ws?.readyState === WebSocket.OPEN,
      appAuthenticated: this.appAuthenticated,
      accountAuthenticated: this.accountAuthenticated,
      env: this.credentials?.env ?? 'demo',
      accountId: this.credentials?.accountId ?? null,
      brokerName: this.brokerName,
      symbolName: this.xauSymbolName,
      symbolId: this.xauSymbolId,
      balance: this.balance,
      currency: this.currency,
      leverage: this.credentials ? this.leverage : null,
      source: isLive ? 'ctrader' : 'fallback',
      lastTickAt: this.lastTickAt,
      lastError: this.lastError,
    };
  }

  public getLatestQuote(): { quote: QuoteTick; source: 'ctrader' | 'fallback' } {
    return {
      quote: this.latestQuote,
      source: this.isLiveActive() ? 'ctrader' : 'fallback',
    };
  }

  public getAccountSnapshot(): CTraderAccountSnapshot {
    const isLive = this.isLiveActive();
    const liveBalance = this.balance ?? 0;
    const unrealized = this.positions.reduce((sum, pos) => {
      const dir = pos.side === 'BUY' ? 1 : -1;
      const mark = pos.side === 'BUY' ? this.latestQuote.bid : this.latestQuote.ask;
      return sum + (mark - pos.entryPrice) * dir * pos.volumeLots * 100 + pos.swap + pos.commission;
    }, 0);
    const marginUsed = this.positions.reduce((sum, pos) => {
      return sum + (pos.entryPrice * pos.volumeLots * 100) / Math.max(1, this.leverage);
    }, 0);
    const equity = Number((liveBalance + unrealized).toFixed(2));
    const freeMargin = Number(Math.max(0, equity - marginUsed).toFixed(2));
    const marginLevel = marginUsed > 0 ? Number(((equity / marginUsed) * 100).toFixed(1)) : 0;

    return {
      connected: this.ws?.readyState === WebSocket.OPEN && this.accountAuthenticated,
      source: isLive ? 'ctrader' : 'fallback',
      accountId: this.credentials?.accountId ?? null,
      balance: this.balance,
      equity: this.balance !== null ? equity : null,
      margin: Number(marginUsed.toFixed(2)),
      freeMargin,
      marginLevel,
      currency: this.currency,
      leverage: this.leverage,
      brokerName: this.brokerName,
      positions: this.positions.map((pos) => ({
        ...pos,
        currentPrice:
          pos.side === 'BUY' ? this.latestQuote.bid : this.latestQuote.ask,
      })),
      pendingOrders: this.pendingOrders,
    };
  }

  public registerTickListener(
    cb: (event: { quote: QuoteTick; source: 'ctrader' | 'fallback' }) => void
  ): () => void {
    this.tickListeners.add(cb);
    return () => {
      this.tickListeners.delete(cb);
    };
  }

  public registerStatusListener(cb: (status: CTraderStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  public async connect(input: CTraderCredentialsInput): Promise<CTraderStatus> {
    this.credentials = {
      ...input,
      env: input.env === 'live' ? 'live' : 'demo',
    };
    this.manualClose = false;
    this.reconnectAttempt = 0;
    this.lastError = null;
    this.candleCache.clear();

    await this.openSocketAndBootstrap();
    return this.getStatus();
  }

  public disconnect(): void {
    this.manualClose = true;
    this.cleanupSocket();
    this.credentials = null;
    this.appAuthenticated = false;
    this.accountAuthenticated = false;
    this.xauSymbolId = null;
    this.xauSymbolName = null;
    this.lastTickAt = null;
    this.lastError = null;
    this.emitStatus();
  }

  public async fetchCandles(
    timeframe: Timeframe,
    count = 160
  ): Promise<{ candles: CandlePoint[]; source: 'ctrader' | 'fallback' } | null> {
    if (
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN ||
      !this.accountAuthenticated ||
      !this.xauSymbolId ||
      !this.credentials
    ) {
      return null;
    }

    const cached = this.candleCache.get(timeframe);
    if (cached && Date.now() - cached.at < 8_000 && cached.candles.length > 0) {
      return { candles: cached.candles, source: 'ctrader' };
    }

    const period = TIMEFRAME_TO_CTRADER_PERIOD[timeframe] ?? 'M15';
    const stepMs = TIMEFRAME_MS[timeframe] ?? 900_000;
    const toTimestamp = Date.now();
    // Request a slightly wider window to account for weekend market closures
    const lookbackMultiplier = timeframe === '1m' || timeframe === '5m' ? 2.5 : 1.8;
    const fromTimestamp = Math.floor(
      toTimestamp - count * stepMs * lookbackMultiplier
    );

    try {
      const res = await this.sendRpc(PAYLOAD_TYPE.GET_TRENDBARS_REQ, {
        ctidTraderAccountId: this.credentials.accountId,
        symbolId: this.xauSymbolId,
        period,
        fromTimestamp,
        toTimestamp,
        count,
      });

      const rawBars = Array.isArray(res['trendbar'])
        ? (res['trendbar'] as RawTrendbar[])
        : [];
      const decoded = this.decodeTrendbars(rawBars);
      if (decoded.length > 0) {
        const sliced = decoded.slice(-count);
        this.candleCache.set(timeframe, { at: Date.now(), candles: sliced });
        return { candles: sliced, source: 'ctrader' };
      }
      return null;
    } catch (err) {
      this.lastError =
        err instanceof Error ? err.message : 'Unable to fetch cTrader trendbars.';
      return null;
    }
  }

  private isLiveActive(): boolean {
    return Boolean(
      this.ws?.readyState === WebSocket.OPEN &&
        this.appAuthenticated &&
        this.accountAuthenticated &&
        (this.lastTickAt !== null || this.xauSymbolId !== null)
    );
  }

  private async openSocketAndBootstrap(): Promise<void> {
    this.cleanupSocket();

    if (!this.credentials) return;
    const creds = this.credentials;
    const endpoint =
      creds.env === 'live'
        ? 'wss://live.ctraderapi.com:5036'
        : 'wss://demo.ctraderapi.com:5036';

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const ws = new WebSocket(endpoint);
      this.ws = ws;

      const connectTimeout = setTimeout(() => {
        if (!settled) {
          this.lastError = 'Connection to cTrader Open API timed out.';
          finish();
        }
      }, 10_000);

      ws.on('open', async () => {
        this.reconnectAttempt = 0;
        this.startHeartbeat();
        try {
          await this.authenticateAndSubscribe();
          this.lastError = null;
        } catch (err) {
          this.lastError =
            err instanceof Error ? err.message : 'cTrader authentication failed.';
        } finally {
          clearTimeout(connectTimeout);
          this.emitStatus();
          finish();
        }
      });

      ws.on('message', (data) => {
        this.handleMessage(data.toString());
      });

      ws.on('error', (err) => {
        this.lastError = err.message;
        clearTimeout(connectTimeout);
        this.emitStatus();
        finish();
      });

      ws.on('close', () => {
        clearTimeout(connectTimeout);
        this.appAuthenticated = false;
        this.accountAuthenticated = false;
        this.stopHeartbeat();
        this.rejectAllPending(new Error('cTrader WebSocket closed'));
        this.emitStatus();
        finish();
        if (!this.manualClose && this.credentials) {
          this.scheduleReconnect();
        }
      });
    });
  }

  private async authenticateAndSubscribe(): Promise<void> {
    if (!this.credentials) return;

    // 1. Application Auth
    await this.sendRpc(PAYLOAD_TYPE.APPLICATION_AUTH_REQ, {
      clientId: this.credentials.clientId,
      clientSecret: this.credentials.clientSecret,
    });
    this.appAuthenticated = true;

    // 2. Account Auth (with automatic token refresh retry if needed)
    try {
      await this.sendRpc(PAYLOAD_TYPE.ACCOUNT_AUTH_REQ, {
        ctidTraderAccountId: this.credentials.accountId,
        accessToken: this.credentials.accessToken,
      });
    } catch (err) {
      if (this.credentials.refreshToken) {
        await this.refreshAccessToken();
        await this.sendRpc(PAYLOAD_TYPE.ACCOUNT_AUTH_REQ, {
          ctidTraderAccountId: this.credentials.accountId,
          accessToken: this.credentials.accessToken,
        });
      } else {
        throw err;
      }
    }
    this.accountAuthenticated = true;

    // 3. Fetch Trader Info, Open Positions & Symbols List in parallel
    const [symbolsRes] = await Promise.all([
      this.sendRpc(PAYLOAD_TYPE.SYMBOLS_LIST_REQ, {
        ctidTraderAccountId: this.credentials.accountId,
        includeArchivedSymbols: false,
      }),
      this.syncTraderAndReconcile(),
    ]);

    const symbols = Array.isArray(symbolsRes['symbol'])
      ? (symbolsRes['symbol'] as Array<Record<string, unknown>>)
      : [];

    const envSymbol = (process.env['CTRADER_SYMBOL']?.trim() || 'BTCUSD').toUpperCase();
    const envSymbolIdRaw = process.env['CTRADER_SYMBOL_ID']?.trim();
    const envSymbolId = envSymbolIdRaw ? Number(envSymbolIdRaw) : NaN;

    const matchedById =
      Number.isFinite(envSymbolId) && envSymbolId > 0
        ? symbols.find((s) => Number(s['symbolId']) === envSymbolId)
        : undefined;

    const slashVariant =
      envSymbol.length === 6 ? `${envSymbol.slice(0, 3)}/${envSymbol.slice(3)}` : envSymbol;

    const targetSymbol =
      matchedById ??
      symbols.find(
        (s) => String(s['symbolName'] ?? '').toUpperCase() === envSymbol
      ) ??
      symbols.find(
        (s) => String(s['symbolName'] ?? '').toUpperCase() === slashVariant
      ) ??
      symbols.find((s) =>
        String(s['symbolName'] ?? '').toUpperCase().includes(envSymbol)
      ) ??
      symbols.find((s) => {
        const upper = String(s['symbolName'] ?? '').toUpperCase();
        return upper.includes('BTC') || upper.includes('BITCOIN');
      });

    if (!targetSymbol && !(Number.isFinite(envSymbolId) && envSymbolId > 0)) {
      throw new Error(`${envSymbol} symbol not found on this cTrader account.`);
    }

    this.xauSymbolId = targetSymbol
      ? Number(targetSymbol['symbolId'])
      : envSymbolId;
    this.xauSymbolName = targetSymbol
      ? String(targetSymbol['symbolName'] ?? envSymbol)
      : envSymbol;
    if (targetSymbol && typeof targetSymbol['digits'] === 'number') {
      this.xauDigits = targetSymbol['digits'];
    }

    // 4. Fetch recent D1 & M15 trendbars to establish 24h range & initial mark
    await this.seedDailyStatsFromTrendbars();

    // 5. Subscribe to live XAUUSD spot prices
    await this.sendRpc(PAYLOAD_TYPE.SUBSCRIBE_SPOTS_REQ, {
      ctidTraderAccountId: this.credentials.accountId,
      symbolId: [this.xauSymbolId],
      subscribeToSpotTimestamp: true,
    });

    // Periodically reconcile trader balance & positions every 15s
    if (this.refreshIntervalTimer) clearInterval(this.refreshIntervalTimer);
    this.refreshIntervalTimer = setInterval(() => {
      void this.syncTraderAndReconcile();
    }, 15_000);
  }

  private async refreshAccessToken(): Promise<void> {
    if (!this.credentials?.refreshToken) {
      throw new Error('Missing cTrader refresh token.');
    }

    try {
      const res = await this.sendRpc(PAYLOAD_TYPE.REFRESH_TOKEN_REQ, {
        refreshToken: this.credentials.refreshToken,
      });
      if (typeof res['accessToken'] === 'string' && res['accessToken']) {
        this.credentials.accessToken = res['accessToken'];
      }
      if (typeof res['refreshToken'] === 'string' && res['refreshToken']) {
        this.credentials.refreshToken = res['refreshToken'];
      }
    } catch {
      const params = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.credentials.refreshToken,
        client_id: this.credentials.clientId,
        client_secret: this.credentials.clientSecret,
      });
      const resp = await fetch(`https://openapi.ctrader.com/apps/token?${params.toString()}`);
      if (!resp.ok) {
        throw new Error('Failed to refresh cTrader access token.');
      }
      const data = (await resp.json()) as {
        accessToken?: string;
        access_token?: string;
        refreshToken?: string;
        refresh_token?: string;
      };
      const nextAccess = data.accessToken ?? data.access_token;
      const nextRefresh = data.refreshToken ?? data.refresh_token;
      if (!nextAccess) {
        throw new Error('cTrader token refresh response missing access token.');
      }
      this.credentials.accessToken = nextAccess;
      if (nextRefresh) {
        this.credentials.refreshToken = nextRefresh;
      }
    }
  }

  private async syncTraderAndReconcile(): Promise<void> {
    if (
      !this.credentials ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN ||
      !this.accountAuthenticated
    ) {
      return;
    }

    try {
      const [traderRes, reconcileRes] = await Promise.all([
        this.sendRpc(PAYLOAD_TYPE.TRADER_REQ, {
          ctidTraderAccountId: this.credentials.accountId,
        }),
        this.sendRpc(PAYLOAD_TYPE.RECONCILE_REQ, {
          ctidTraderAccountId: this.credentials.accountId,
        }),
      ]);

      const trader = traderRes['trader'] as Record<string, unknown> | undefined;
      if (trader) {
        const moneyDigits = Number(trader['moneyDigits'] ?? 2);
        const rawBalance = Number(trader['balance'] ?? 0);
        this.balance = Number((rawBalance / Math.pow(10, moneyDigits)).toFixed(2));
        const levCents = Number(trader['leverageInCents'] ?? 3000);
        this.leverage = Math.max(1, Math.round(levCents / 100));
        if (typeof trader['brokerName'] === 'string') {
          this.brokerName = trader['brokerName'];
        }
      }

      const rawPositions = Array.isArray(reconcileRes['position'])
        ? (reconcileRes['position'] as Array<Record<string, unknown>>)
        : [];
      const rawOrders = Array.isArray(reconcileRes['order'])
        ? (reconcileRes['order'] as Array<Record<string, unknown>>)
        : [];

      const moneyScale = 100; // cents
      this.positions = rawPositions.map((p): Position => {
        const tradeData = (p['tradeData'] as Record<string, unknown>) ?? {};
        const sideRaw = String(tradeData['tradeSide'] ?? 'BUY').toUpperCase();
        const side: 'BUY' | 'SELL' = sideRaw === 'SELL' ? 'SELL' : 'BUY';
        const volumeCents = Number(tradeData['volume'] ?? 0);
        const volumeLots = Number((volumeCents / this.xauLotSize).toFixed(2));
        const entryPrice = Number(Number(p['price'] ?? this.latestQuote.mid).toFixed(2));
        const stopLoss =
          typeof p['stopLoss'] === 'number' ? Number(p['stopLoss'].toFixed(2)) : undefined;
        const takeProfit =
          typeof p['takeProfit'] === 'number' ? Number(p['takeProfit'].toFixed(2)) : undefined;
        const openTs = Number(tradeData['openTimestamp'] ?? Date.now());

        return {
          id: `CT-${String(p['positionId'] ?? '')}`,
          symbol: 'BTCUSD',
          side,
          volumeLots: volumeLots > 0 ? volumeLots : 0.01,
          entryPrice,
          currentPrice:
            side === 'BUY' ? this.latestQuote.bid : this.latestQuote.ask,
          stopLoss,
          takeProfit,
          swap: Number((Number(p['swap'] ?? 0) / moneyScale).toFixed(2)),
          commission: Number((Number(p['commission'] ?? 0) / moneyScale).toFixed(2)),
          openedAt: new Date(openTs).toISOString(),
          status: 'OPEN',
        };
      });

      this.pendingOrders = rawOrders.map((o): PendingOrder => {
        const tradeData = (o['tradeData'] as Record<string, unknown>) ?? {};
        const sideRaw = String(tradeData['tradeSide'] ?? 'BUY').toUpperCase();
        const typeRaw = String(o['orderType'] ?? 'LIMIT').toUpperCase();
        const volumeCents = Number(tradeData['volume'] ?? 0);
        const triggerPrice = Number(
          Number(o['limitPrice'] ?? o['stopPrice'] ?? this.latestQuote.mid).toFixed(2)
        );
        return {
          id: `ORD-${String(o['orderId'] ?? '')}`,
          symbol: 'BTCUSD',
          side: sideRaw === 'SELL' ? 'SELL' : 'BUY',
          type: typeRaw === 'STOP' ? 'STOP' : 'LIMIT',
          volumeLots: Math.max(0.01, Number((volumeCents / this.xauLotSize).toFixed(2))),
          triggerPrice,
          stopLoss:
            typeof o['stopLoss'] === 'number' ? Number(o['stopLoss'].toFixed(2)) : undefined,
          takeProfit:
            typeof o['takeProfit'] === 'number' ? Number(o['takeProfit'].toFixed(2)) : undefined,
          createdAt: new Date(
            Number(tradeData['openTimestamp'] ?? Date.now())
          ).toISOString(),
        };
      });
    } catch {
      // Non-fatal periodic sync error
    }
  }

  private async seedDailyStatsFromTrendbars(): Promise<void> {
    if (!this.credentials || !this.xauSymbolId) return;
    try {
      const now = Date.now();
      const res = await this.sendRpc(PAYLOAD_TYPE.GET_TRENDBARS_REQ, {
        ctidTraderAccountId: this.credentials.accountId,
        symbolId: this.xauSymbolId,
        period: 'D1',
        fromTimestamp: now - 7 * 86_400_000,
        toTimestamp: now,
        count: 5,
      });
      const rawBars = Array.isArray(res['trendbar'])
        ? (res['trendbar'] as RawTrendbar[])
        : [];
      const bars = this.decodeTrendbars(rawBars);
      if (bars.length > 0) {
        const todayBar = bars[bars.length - 1];
        const prevBar = bars.length > 1 ? bars[bars.length - 2] : todayBar;
        this.dailyHigh = todayBar.high;
        this.dailyLow = todayBar.low;
        this.prevDailyClose = prevBar.close;

        // Seed latestQuote from latest known close until live spot tick arrives
        const mid = todayBar.close;
        const spread = this.latestQuote.spread;
        this.latestQuote = {
          symbol: 'BTCUSD',
          bid: Number((mid - spread / 2).toFixed(this.xauDigits)),
          ask: Number((mid + spread / 2).toFixed(this.xauDigits)),
          mid: Number(mid.toFixed(this.xauDigits)),
          spread,
          change24h: Number((mid - prevBar.close).toFixed(2)),
          changePercent24h:
            prevBar.close > 0
              ? Number((((mid - prevBar.close) / prevBar.close) * 100).toFixed(2))
              : 0,
          high24h: todayBar.high,
          low24h: todayBar.low,
          timestamp: Date.now(),
        };
        this.tickListeners.forEach((cb) => {
          try {
            cb({ quote: this.latestQuote, source: 'ctrader' });
          } catch {
            // Ignore listener errors
          }
        });
      }
    } catch {
      // Non-fatal
    }
  }

  private decodeTrendbars(rawBars: RawTrendbar[]): CandlePoint[] {
    const scale = 100_000;
    const byTime = new Map<number, CandlePoint>();

    for (const bar of rawBars) {
      const lowInt = Number(bar.low ?? 0);
      const mins = Number(bar.utcTimestampInMinutes ?? 0);
      if (!Number.isFinite(lowInt) || !Number.isFinite(mins) || mins <= 0) {
        continue;
      }
      const deltaOpen = Number(bar.deltaOpen ?? 0);
      const deltaHigh = Number(bar.deltaHigh ?? 0);
      const deltaClose = Number(bar.deltaClose ?? 0);

      const low = Number((lowInt / scale).toFixed(this.xauDigits));
      const open = Number(((lowInt + deltaOpen) / scale).toFixed(this.xauDigits));
      const high = Number(((lowInt + deltaHigh) / scale).toFixed(this.xauDigits));
      const close = Number(((lowInt + deltaClose) / scale).toFixed(this.xauDigits));
      const time = mins * 60;
      const volume = Math.max(1, Number(bar.volume ?? 100));

      byTime.set(time, { time, open, high, low, close, volume });
    }

    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }

  private handleMessage(raw: string): void {
    let msg: {
      clientMsgId?: string;
      payloadType?: number;
      payload?: Record<string, unknown>;
    };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    const payloadType = Number(msg.payloadType);
    const payload = msg.payload ?? {};

    if (payloadType === PAYLOAD_TYPE.HEARTBEAT_EVENT) {
      return;
    }

    // Handle RPC response matching clientMsgId
    if (msg.clientMsgId && this.pendingRpcs.has(msg.clientMsgId)) {
      const pending = this.pendingRpcs.get(msg.clientMsgId)!;
      this.pendingRpcs.delete(msg.clientMsgId);
      clearTimeout(pending.timer);

      if (
        payloadType === PAYLOAD_TYPE.OA_ERROR_RES ||
        payloadType === PAYLOAD_TYPE.ERROR_RES
      ) {
        const code = String(payload['errorCode'] ?? 'CTRADER_ERROR');
        const desc = String(payload['description'] ?? 'cTrader Open API request error.');
        pending.reject(new Error(`${code}: ${desc}`));
      } else {
        pending.resolve(payload);
      }
      return;
    }

    // Handle streaming Spot Quotes (2131)
    if (payloadType === PAYLOAD_TYPE.SPOT_EVENT) {
      const symId = Number(payload['symbolId']);
      if (this.xauSymbolId !== null && symId !== this.xauSymbolId) {
        return;
      }

      const rawBid = payload['bid'];
      const rawAsk = payload['ask'];

      if (rawBid !== undefined && rawBid !== null) {
        this.lastBid = Number((Number(rawBid) / 100_000).toFixed(this.xauDigits));
      }
      if (rawAsk !== undefined && rawAsk !== null) {
        this.lastAsk = Number((Number(rawAsk) / 100_000).toFixed(this.xauDigits));
      }

      if (this.lastBid === null && this.lastAsk === null) {
        return;
      }

      const bid = this.lastBid ?? Number(((this.lastAsk ?? 47500) - 0.5).toFixed(this.xauDigits));
      const ask = this.lastAsk ?? Number(((this.lastBid ?? 47500) + 0.5).toFixed(this.xauDigits));
      const mid = Number(((bid + ask) / 2).toFixed(this.xauDigits));
      const spread = Number(Math.max(0.01, ask - bid).toFixed(2));
      const refClose = this.prevDailyClose ?? mid;
      const change24h = Number((mid - refClose).toFixed(2));
      const changePercent24h =
        refClose > 0 ? Number(((change24h / refClose) * 100).toFixed(2)) : 0;

      this.dailyHigh = this.dailyHigh !== null ? Math.max(this.dailyHigh, ask) : ask;
      this.dailyLow = this.dailyLow !== null ? Math.min(this.dailyLow, bid) : bid;

      const ts = Number(payload['timestamp'] ?? Date.now());
      this.lastTickAt = Date.now();
      this.latestQuote = {
        symbol: 'BTCUSD',
        bid,
        ask,
        mid,
        spread,
        change24h,
        changePercent24h,
        high24h: Number(this.dailyHigh.toFixed(this.xauDigits)),
        low24h: Number(this.dailyLow.toFixed(this.xauDigits)),
        timestamp: ts,
      };

      this.tickListeners.forEach((cb) => {
        try {
          cb({ quote: this.latestQuote, source: 'ctrader' });
        } catch {
          // Ignore listener errors
        }
      });
    }
  }

  private sendRpc(
    payloadType: number,
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('cTrader WebSocket is not open.'));
        return;
      }

      const clientMsgId = crypto.randomUUID();
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(clientMsgId);
        reject(new Error(`cTrader RPC timeout (payloadType=${payloadType})`));
      }, 10_000);

      this.pendingRpcs.set(clientMsgId, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ clientMsgId, payloadType, payload }));
    });
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            clientMsgId: `hb-${Date.now()}`,
            payloadType: PAYLOAD_TYPE.HEARTBEAT_EVENT,
            payload: {},
          })
        );
      }
    }, 10_000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.manualClose || !this.credentials) return;
    const delay = Math.min(30_000, 1500 * Math.pow(2, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualClose && this.credentials) {
        void this.openSocketAndBootstrap();
      }
    }, delay);
  }

  private rejectAllPending(err: Error): void {
    this.pendingRpcs.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(err);
    });
    this.pendingRpcs.clear();
  }

  private cleanupSocket(): void {
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.refreshIntervalTimer) {
      clearInterval(this.refreshIntervalTimer);
      this.refreshIntervalTimer = null;
    }
    this.rejectAllPending(new Error('cTrader socket reset'));
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
  }

  private emitStatus(): void {
    const status = this.getStatus();
    this.statusListeners.forEach((cb) => {
      try {
        cb(status);
      } catch {
        // Ignore listener errors
      }
    });
  }

  // ═══════════════════════════════════════════
  // METODE NOI: placeOrder și closePosition
  // ═══════════════════════════════════════════

  public async placeOrder(params: {
    symbolId: number;
    side: 'BUY' | 'SELL';
    volumeLots: number;
    relativeStopLoss: number;
    relativeTakeProfit: number;
  }): Promise<Record<string, unknown>> {
    if (!this.credentials || !this.accountAuthenticated) {
      throw new Error('cTrader account not authenticated.');
    }

    const volumeCents = Math.round(params.volumeLots * this.xauLotSize);
    const tradeSide = params.side === 'BUY' ? 1 : 2;

    const payload = {
      ctidTraderAccountId: this.credentials.accountId,
      symbolId: params.symbolId,
      orderType: 1,
      tradeSide,
      volume: volumeCents,
      relativeStopLoss: params.relativeStopLoss,
      relativeTakeProfit: params.relativeTakeProfit,
      comment: 'AMX Auto Executor BTC',
    };

    console.log('[cTrader BTC] Placing order:', {
      side: params.side,
      volumeLots: params.volumeLots,
      volumeCents,
      relativeStopLoss: params.relativeStopLoss,
      relativeTakeProfit: params.relativeTakeProfit,
    });

    const res = await this.sendRpc(PAYLOAD_TYPE.NEW_ORDER_REQ, payload);
    console.log('[cTrader BTC] Order placed:', res);
    return res;
  }

  public async closePosition(params: {
    positionId: number;
    volumeLots: number;
  }): Promise<Record<string, unknown>> {
    if (!this.credentials || !this.accountAuthenticated) {
      throw new Error('cTrader account not authenticated.');
    }

    const volumeCents = Math.round(params.volumeLots * this.xauLotSize);

    const payload = {
      ctidTraderAccountId: this.credentials.accountId,
      positionId: params.positionId,
      volume: volumeCents,
    };

    console.log('[cTrader BTC] Closing position:', {
      positionId: params.positionId,
      volumeLots: params.volumeLots,
      volumeCents,
    });

    const res = await this.sendRpc(PAYLOAD_TYPE.CLOSE_POSITION_REQ, payload);
    console.log('[cTrader BTC] Position closed:', res);
    return res;
  }

}

export const ctraderManager = new CTraderOpenApiManager();
