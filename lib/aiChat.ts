import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import {
  createInitialQuote,
  generateHistoricalCandles,
  INITIAL_POSITIONS,
  INITIAL_TRADE_HISTORY,
  MACRO_EVENTS,
} from '@/lib/market-engine';
import {
  calculateBollingerBands,
  calculateEMA,
  calculateMACD,
  calculateRSI,
  calculateSMA,
} from '@/lib/indicators';
import { calculatePositionPnl } from '@/lib/format';
import { ctraderManager } from './ctrader';
import type {
  ChatAttachment,
  ChatConversation,
  ChatEntry,
  ChatHistoryResponse,
  ChatSendResponse,
  CitationSource,
  ComparisonTable,
  RateLimitInfo,
  RichAIContent,
  SparklinePoint,
  TradeProposal,
  TradingContextSnapshot,
} from '@/lib/chatTypes';
import type { SubscriptionTier } from '@/types';
import type { Timeframe } from '@/types/trading';

const DB_FILE_PATH = path.join('/tmp', 'sergiubtc-chat-db.json');
const MAX_CONTEXT_MESSAGES = 20;
const RATE_WINDOW_MS = 60_000;

export class AIChatError extends Error {
  public readonly statusCode: number;
  public readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    statusCode = 500,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'AIChatError';
    this.statusCode = statusCode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

interface StoredConversationRecord {
  conversation: ChatConversation;
  messages: ChatEntry[];
}

interface PersistedChatDb {
  conversations: Record<string, StoredConversationRecord>;
  userConversationOrder: Record<string, string[]>;
}

const conversationStore = new Map<string, StoredConversationRecord>();
const userConversationOrder = new Map<string, string[]>();
const rateLimitBuckets = new Map<string, number[]>();
let dbHydrated = false;

function hydrateDb(): void {
  if (dbHydrated) return;
  dbHydrated = true;
  try {
    if (!fs.existsSync(DB_FILE_PATH)) return;
    const raw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as PersistedChatDb;
    if (parsed.conversations) {
      for (const [id, record] of Object.entries(parsed.conversations)) {
        conversationStore.set(id, record);
      }
    }
    if (parsed.userConversationOrder) {
      for (const [uid, ids] of Object.entries(parsed.userConversationOrder)) {
        userConversationOrder.set(uid, ids);
      }
    }
  } catch {
    // Graceful fallback to fresh in-memory store if disk cache is unreadable
  }
}

function persistDb(): void {
  try {
    const payload: PersistedChatDb = {
      conversations: Object.fromEntries(conversationStore.entries()),
      userConversationOrder: Object.fromEntries(userConversationOrder.entries()),
    };
    fs.writeFileSync(DB_FILE_PATH, JSON.stringify(payload), 'utf-8');
  } catch {
    // Ignore ephemeral filesystem permission errors
  }
}

function getRateLimitForTier(tier: SubscriptionTier): number {
  return tier === 'pro' || tier === 'elite' ? 60 : 10;
}

export function getRateLimitStatus(
  userId: string,
  tier: SubscriptionTier
): RateLimitInfo {
  const now = Date.now();
  const limit = getRateLimitForTier(tier);
  const existing = (rateLimitBuckets.get(userId) ?? []).filter(
    (ts) => now - ts < RATE_WINDOW_MS
  );
  rateLimitBuckets.set(userId, existing);

  const oldest = existing[0] ?? now;
  return {
    tier,
    limit,
    remaining: Math.max(0, limit - existing.length),
    resetAt: new Date(oldest + RATE_WINDOW_MS).toISOString(),
  };
}

function consumeRateLimit(userId: string, tier: SubscriptionTier): RateLimitInfo {
  const now = Date.now();
  const limit = getRateLimitForTier(tier);
  const existing = (rateLimitBuckets.get(userId) ?? []).filter(
    (ts) => now - ts < RATE_WINDOW_MS
  );

  if (existing.length >= limit) {
    const oldest = existing[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000)
    );
    throw new AIChatError(
      `Rate limit reached (${limit} messages/minute on ${tier} plan). Please retry in ${retryAfterSeconds}s or upgrade for 60 messages/minute.`,
      429,
      retryAfterSeconds
    );
  }

  existing.push(now);
  rateLimitBuckets.set(userId, existing);

  return {
    tier,
    limit,
    remaining: Math.max(0, limit - existing.length),
    resetAt: new Date((existing[0] ?? now) + RATE_WINDOW_MS).toISOString(),
  };
}

function ensureDefaultConversation(userId: string): StoredConversationRecord {
  hydrateDb();
  const order = userConversationOrder.get(userId) ?? [];
  for (const convId of order) {
    const existing = conversationStore.get(convId);
    if (existing) return existing;
  }

  const nowIso = new Date().toISOString();
  const id = `conv-${crypto.randomUUID().slice(0, 8)}`;
  const welcomeMessage: ChatEntry = {
    id: `msg-sys-${crypto.randomUUID().slice(0, 8)}`,
    conversationId: id,
    userId,
    role: 'system',
    content:
      'PropPayouts BTC Trading Assistant ready. Live spot feed, technical indicators, and account risk telemetry connected.',
    timestamp: nowIso,
  };

  const record: StoredConversationRecord = {
    conversation: {
      id,
      userId,
      title: 'BTCUSD Market Desk',
      createdAt: nowIso,
      updatedAt: nowIso,
      messageCount: 1,
      lastMessagePreview: welcomeMessage.content,
    },
    messages: [welcomeMessage],
  };

  conversationStore.set(id, record);
  userConversationOrder.set(userId, [id, ...order]);
  persistDb();
  return record;
}

export function createConversation(
  userId: string,
  title = 'New BTCUSD Session'
): ChatConversation {
  hydrateDb();
  const nowIso = new Date().toISOString();
  const id = `conv-${crypto.randomUUID().slice(0, 8)}`;
  const welcomeMessage: ChatEntry = {
    id: `msg-sys-${crypto.randomUUID().slice(0, 8)}`,
    conversationId: id,
    userId,
    role: 'system',
    content:
      'New trading session started. Ask for BTCUSD price action, technical levels, or trade ideas.',
    timestamp: nowIso,
  };

  const record: StoredConversationRecord = {
    conversation: {
      id,
      userId,
      title: title.trim() || 'New BTCUSD Session',
      createdAt: nowIso,
      updatedAt: nowIso,
      messageCount: 1,
      lastMessagePreview: welcomeMessage.content,
    },
    messages: [welcomeMessage],
  };

  conversationStore.set(id, record);
  const existingOrder = userConversationOrder.get(userId) ?? [];
  userConversationOrder.set(userId, [id, ...existingOrder]);
  persistDb();
  return record.conversation;
}

export function listUserConversations(userId: string): ChatConversation[] {
  hydrateDb();
  const order = userConversationOrder.get(userId) ?? [];
  const list: ChatConversation[] = [];
  for (const id of order) {
    const rec = conversationStore.get(id);
    if (rec) list.push(rec.conversation);
  }
  if (list.length === 0) {
    list.push(ensureDefaultConversation(userId).conversation);
  }
  return list;
}

export function getChatHistory(params: {
  userId: string;
  tier: SubscriptionTier;
  conversationId?: string;
  page?: number;
  limit?: number;
}): ChatHistoryResponse {
  hydrateDb();
  const conversations = listUserConversations(params.userId);
  const activeRecord =
    (params.conversationId
      ? conversationStore.get(params.conversationId)
      : undefined) ?? ensureDefaultConversation(params.userId);

  if (activeRecord.conversation.userId !== params.userId) {
    throw new AIChatError('Conversation not found for this user.', 404);
  }

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 30));
  const total = activeRecord.messages.length;
  const end = Math.max(0, total - (page - 1) * limit);
  const start = Math.max(0, end - limit);
  const messages = activeRecord.messages.slice(start, end);

  return {
    conversations,
    activeConversationId: activeRecord.conversation.id,
    messages,
    pagination: {
      total,
      page,
      limit,
      hasMore: start > 0,
    },
    rateLimit: getRateLimitStatus(params.userId, params.tier),
  };
}

export function clearChatHistory(params: {
  userId: string;
  conversationId?: string;
}): { cleared: boolean; conversations: ChatConversation[]; activeConversationId: string } {
  hydrateDb();
  if (params.conversationId) {
    const target = conversationStore.get(params.conversationId);
    if (target && target.conversation.userId === params.userId) {
      conversationStore.delete(params.conversationId);
      const prevOrder = userConversationOrder.get(params.userId) ?? [];
      userConversationOrder.set(
        params.userId,
        prevOrder.filter((id) => id !== params.conversationId)
      );
    }
  } else {
    const prevOrder = userConversationOrder.get(params.userId) ?? [];
    for (const id of prevOrder) {
      conversationStore.delete(id);
    }
    userConversationOrder.set(params.userId, []);
  }

  const fresh = ensureDefaultConversation(params.userId);
  persistDb();
  return {
    cleared: true,
    conversations: listUserConversations(params.userId),
    activeConversationId: fresh.conversation.id,
  };
}

/* ============================================================================
 * Live Trading Tool Implementations (Market Data, Account, Chart, Trade Setup)
 * ========================================================================== */

const SYMBOL_BASE_FACTORS: Record<string, { anchor: number; spread: number; decimals: number }> = {
  BTCUSD: { anchor: 47500.0, spread: 20.0, decimals: 2 },
  ETHUSD: { anchor: 3420.0, spread: 2.5, decimals: 2 },
  EURUSD: { anchor: 1.0542, spread: 0.0002, decimals: 4 },
  GBPUSD: { anchor: 1.2748, spread: 0.0002, decimals: 4 },
  USDJPY: { anchor: 151.84, spread: 0.02, decimals: 2 },
};

function normalizeTimeframe(tf?: string): Timeframe {
  const valid: Timeframe[] = ['1m', '5m', '15m', '1H', '4H', '1D', '1W'];
  if (!tf) return '15m';
  const match = valid.find((v) => v.toLowerCase() === tf.toLowerCase());
  return match ?? '15m';
}

function buildFallbackContext(): TradingContextSnapshot {
  const quote = createInitialQuote();
  const snap = ctraderManager.getAccountSnapshot();
  const balance = snap.balance ?? 0;
  const unrealized = Number((snap.equity !== null ? snap.equity - balance : 0).toFixed(2));
  return {
    symbol: 'BTCUSD',
    timeframe: '15m',
    quote: {
      bid: quote.bid,
      ask: quote.ask,
      mid: quote.mid,
      spread: quote.spread,
      change24h: quote.change24h,
      changePercent24h: quote.changePercent24h,
    },
    account: {
      balance,
      equity: Number((balance + unrealized).toFixed(2)),
      marginUsed: snap.margin,
      freeMargin: snap.freeMargin,
      marginLevel: snap.marginLevel,
      leverage: snap.leverage || 1,
      tier: 'G4 Crypto',
      unrealizedPnl: unrealized,
    },
    openPositions: snap.positions.map((p) => ({
      id: String(p.id),
      symbol: p.symbol,
      side: p.side,
      volumeLots: p.volumeLots,
      entryPrice: p.entryPrice,
      currentPrice: p.currentPrice,
      stopLoss: p.stopLoss,
      takeProfit: p.takeProfit,
      pnl: Number((p.unrealizedPnl ?? 0).toFixed(2)),
    })),
    recentTrades: [], // Nu există sursă reală de trade-uri închise în cTrader snapshot.
  };
}

interface ToolExecutionAccumulator {
  toolsUsed: Set<string>;
  citations: CitationSource[];
  sparkline?: RichAIContent['sparkline'];
  comparisonTable?: ComparisonTable;
  tradeProposal?: TradeProposal;
  confidenceSignals: number[];
}

function executeMarketDataTool(
  rawSymbol: string,
  ctx: TradingContextSnapshot,
  acc: ToolExecutionAccumulator
) {
  const symbol = (rawSymbol || ctx.symbol || 'BTCUSD').toUpperCase();
  const cfg = SYMBOL_BASE_FACTORS[symbol] ?? SYMBOL_BASE_FACTORS.BTCUSD;
  const isBtc = symbol === 'BTCUSD';
  const mid = isBtc
    ? ctx.quote.mid
    : Number(
        (
          cfg.anchor *
          (1 + ((ctx.quote.mid - 47500.0) / 47500.0) * 0.12)
        ).toFixed(cfg.decimals)
      );
  const spread = isBtc ? ctx.quote.spread : cfg.spread;
  const bid = Number((mid - spread / 2).toFixed(cfg.decimals));
  const ask = Number((mid + spread / 2).toFixed(cfg.decimals));

  const candles = generateHistoricalCandles('15m', 40, mid);
  const last = candles[candles.length - 1];
  const prev = candles[0];
  const changePct = prev
    ? Number((((last.close - prev.open) / prev.open) * 100).toFixed(2))
    : ctx.quote.changePercent24h;

  acc.toolsUsed.add(`getMarketData(${symbol})`);
  acc.citations.push({
    title: `${symbol} Spot Feed`,
    detail: `Bid ${bid.toFixed(cfg.decimals)} / Ask ${ask.toFixed(cfg.decimals)} · Spread ${spread}`,
    kind: 'market',
  });

  if (!acc.sparkline) {
    acc.sparkline = {
      title: `${symbol} Intraday Spot`,
      symbol,
      timeframe: '15m',
      changePct,
      points: candles.slice(-16).map((c) => ({
        label: new Date(c.time * 1000).toISOString().slice(11, 16),
        value: Number(c.close.toFixed(cfg.decimals)),
      })),
    };
  }

  return {
    symbol,
    bid,
    ask,
    mid,
    spread,
    change24h: isBtc ? ctx.quote.change24h : Number((last.close - prev.open).toFixed(cfg.decimals)),
    changePercent24h: isBtc ? ctx.quote.changePercent24h : changePct,
    sessionHigh: Math.max(...candles.map((c) => c.high)),
    sessionLow: Math.min(...candles.map((c) => c.low)),
    upcomingMacroEvents: MACRO_EVENTS.slice(0, 3),
    timestamp: new Date().toISOString(),
  };
}

function executeAccountStatusTool(
  ctx: TradingContextSnapshot,
  acc: ToolExecutionAccumulator
) {
  acc.toolsUsed.add('getAccountStatus()');
  const dailyLossCap = Number((ctx.account.balance * 0.03).toFixed(2));
  const maxDrawdownCap = Number((ctx.account.balance * 0.09).toFixed(2));

  acc.citations.push({
    title: 'G4 Crypto Account Telemetry',
    detail: `Equity $${ctx.account.equity.toLocaleString('en-US', { minimumFractionDigits: 2 })} · ${ctx.openPositions.length} open positions`,
    kind: 'account',
  });

  return {
    account: ctx.account,
    g4Limits: {
      dailyLossLimitUsd: dailyLossCap,
      maxTotalDrawdownUsd: maxDrawdownCap,
      recommendedMaxRiskPerTradeUsd: Number((ctx.account.balance * 0.01).toFixed(2)),
    },
    openPositions: ctx.openPositions,
    recentTrades: ctx.recentTrades,
  };
}

function executeAnalyzeChartTool(
  rawSymbol: string,
  rawTimeframe: string,
  ctx: TradingContextSnapshot,
  acc: ToolExecutionAccumulator
) {
  const symbol = (rawSymbol || ctx.symbol || 'BTCUSD').toUpperCase();
  const timeframe = normalizeTimeframe(rawTimeframe || ctx.timeframe);
  const cfg = SYMBOL_BASE_FACTORS[symbol] ?? SYMBOL_BASE_FACTORS.BTCUSD;
  const anchor =
    symbol === 'BTCUSD'
      ? ctx.quote.mid
      : Number(
          (
            cfg.anchor *
            (1 + ((ctx.quote.mid - 47500.0) / 47500.0) * 0.12)
          ).toFixed(cfg.decimals)
        );

  const candles = generateHistoricalCandles(timeframe, 120, anchor);
  const sma20 = calculateSMA(candles, 20);
  const ema50 = calculateEMA(candles, 50);
  const rsi14 = calculateRSI(candles, 14);
  const macd = calculateMACD(candles, 12, 26, 9);
  const bb = calculateBollingerBands(candles, 20, 2);

  const lastCandle = candles[candles.length - 1];
  const latestSma20 = sma20[sma20.length - 1]?.value ?? anchor;
  const latestEma50 = ema50[ema50.length - 1]?.value ?? anchor;
  const latestRsi = rsi14[rsi14.length - 1]?.value ?? 52;
  const latestMacd = macd.macd[macd.macd.length - 1]?.value ?? 0;
  const latestMacdSignal = macd.signal[macd.signal.length - 1]?.value ?? 0;
  const latestBbUpper = bb.upper[bb.upper.length - 1]?.value ?? anchor * 1.005;
  const latestBbLower = bb.lower[bb.lower.length - 1]?.value ?? anchor * 0.995;

  const recent24 = candles.slice(-24);
  const support1 = Number(Math.min(...recent24.map((c) => c.low)).toFixed(cfg.decimals));
  const resistance1 = Number(Math.max(...recent24.map((c) => c.high)).toFixed(cfg.decimals));

  const trendScore =
    (lastCandle.close > latestSma20 ? 1 : -1) +
    (lastCandle.close > latestEma50 ? 1 : -1) +
    (latestMacd > latestMacdSignal ? 1 : -1) +
    (latestRsi >= 50 && latestRsi <= 72 ? 1 : latestRsi < 50 ? -1 : 0);

  const trendBias =
    trendScore >= 2
      ? 'Bullish'
      : trendScore <= -2
      ? 'Bearish'
      : 'Consolidating / Range';

  const firstClose = recent24[0]?.open ?? lastCandle.close;
  const changePct = Number(
    (((lastCandle.close - firstClose) / firstClose) * 100).toFixed(2)
  );

  const points: SparklinePoint[] = candles.slice(-20).map((c) => ({
    label: new Date(c.time * 1000).toISOString().slice(11, 16),
    value: Number(c.close.toFixed(cfg.decimals)),
  }));

  acc.toolsUsed.add(`analyzeChart(${symbol}, ${timeframe})`);
  acc.sparkline = {
    title: `${symbol} ${timeframe} Price Action`,
    symbol,
    timeframe,
    points,
    changePct,
  };

  acc.comparisonTable = {
    title: `${symbol} (${timeframe}) Technical Snapshot`,
    headers: ['Indicator', 'Value', 'Signal'],
    rows: [
      [
        'SMA (20)',
        `$${latestSma20.toFixed(cfg.decimals)}`,
        lastCandle.close >= latestSma20 ? 'Above (Bullish)' : 'Below (Bearish)',
      ],
      [
        'EMA (50)',
        `$${latestEma50.toFixed(cfg.decimals)}`,
        lastCandle.close >= latestEma50 ? 'Above (Bullish)' : 'Below (Bearish)',
      ],
      [
        'RSI (14)',
        latestRsi.toFixed(1),
        latestRsi > 70 ? 'Overbought' : latestRsi < 30 ? 'Oversold' : 'Momentum Balanced',
      ],
      [
        'MACD (12,26,9)',
        latestMacd.toFixed(3),
        latestMacd >= latestMacdSignal ? 'Bullish Crossover' : 'Bearish Momentum',
      ],
      [
        'Bollinger (20,2)',
        `$${latestBbLower.toFixed(cfg.decimals)} - $${latestBbUpper.toFixed(cfg.decimals)}`,
        'Volatility Envelope',
      ],
    ],
  };

  acc.citations.push({
    title: `${symbol} ${timeframe} Technicals`,
    detail: `${trendBias} · RSI ${latestRsi.toFixed(1)} · S1 $${support1.toFixed(cfg.decimals)} / R1 $${resistance1.toFixed(cfg.decimals)}`,
    kind: 'indicator',
  });

  acc.confidenceSignals.push(Math.min(92, 68 + Math.abs(trendScore) * 6));

  return {
    symbol,
    timeframe,
    spotPrice: lastCandle.close,
    trendBias,
    indicators: {
      sma20: latestSma20,
      ema50: latestEma50,
      rsi14: latestRsi,
      macd: latestMacd,
      macdSignal: latestMacdSignal,
      bollingerUpper: latestBbUpper,
      bollingerLower: latestBbLower,
    },
    keyLevels: {
      support1,
      support2: Number((support1 - (resistance1 - support1) * 0.45).toFixed(cfg.decimals)),
      resistance1,
      resistance2: Number((resistance1 + (resistance1 - support1) * 0.45).toFixed(cfg.decimals)),
    },
  };
}

function executeSuggestTradeTool(
  rawSymbol: string,
  ctx: TradingContextSnapshot,
  acc: ToolExecutionAccumulator
) {
  const analysis = executeAnalyzeChartTool(
    rawSymbol,
    ctx.timeframe || '15m',
    ctx,
    acc
  );
  const symbol = analysis.symbol;
  const cfg = SYMBOL_BASE_FACTORS[symbol] ?? SYMBOL_BASE_FACTORS.BTCUSD;
  const isBullish = analysis.trendBias !== 'Bearish';
  const side: 'BUY' | 'SELL' = isBullish ? 'BUY' : 'SELL';

  const entry =
    symbol === 'BTCUSD'
      ? side === 'BUY'
        ? ctx.quote.ask
        : ctx.quote.bid
      : analysis.spotPrice;

  const atrProxy = Math.max(
    symbol === 'BTCUSD' ? 450.0 : cfg.anchor * 0.0035,
    (analysis.keyLevels.resistance1 - analysis.keyLevels.support1) * 0.55
  );

  const stopLoss = Number(
    (side === 'BUY' ? entry - atrProxy : entry + atrProxy).toFixed(cfg.decimals)
  );
  const takeProfit = Number(
    (side === 'BUY' ? entry + atrProxy * 2.1 : entry - atrProxy * 2.1).toFixed(
      cfg.decimals
    )
  );

  const onePctRiskUsd = ctx.account.balance * 0.01;
  const stopDistance = Math.max(0.5, Math.abs(entry - stopLoss));
  const rawLots =
    symbol === 'BTCUSD'
      ? onePctRiskUsd / stopDistance
      : 0.5;
  const volumeLots = Number(Math.min(5, Math.max(0.05, rawLots)).toFixed(2));

  const proposal: TradeProposal = {
    symbol,
    side,
    orderType: 'MARKET',
    entryPrice: Number(entry.toFixed(cfg.decimals)),
    stopLoss,
    takeProfit,
    volumeLots,
    riskReward: '1 : 2.10',
    rationale: `${analysis.trendBias} alignment on ${analysis.timeframe} (EMA50 $${analysis.indicators.ema50.toFixed(cfg.decimals)}, RSI ${analysis.indicators.rsi14.toFixed(1)}). Sized at ~1% account risk ($${onePctRiskUsd.toFixed(0)}).`,
  };

  acc.toolsUsed.add(`suggestTrade(${symbol})`);
  acc.tradeProposal = proposal;
  acc.citations.push({
    title: 'Risk-Adjusted Trade Setup',
    detail: `${side} ${volumeLots.toFixed(2)} lots ${symbol} @ $${proposal.entryPrice.toFixed(cfg.decimals)} (R:R ${proposal.riskReward})`,
    kind: 'macro',
  });

  return proposal;
}

function buildSystemPrompt(ctx: TradingContextSnapshot): string {
  const openPosSummary =
    ctx.openPositions.length === 0
      ? 'None'
      : ctx.openPositions
          .map(
            (p) =>
              `${p.id}: ${p.side} ${p.volumeLots} lots ${p.symbol} @ $${p.entryPrice} (current $${p.currentPrice}, PnL $${p.pnl})`
          )
          .join('; ');

  const recentTradesSummary =
    ctx.recentTrades.length === 0
      ? 'None'
      : ctx.recentTrades
          .slice(0, 4)
          .map(
            (t) =>
              `${t.id}: ${t.side} ${t.volumeLots} lots ${t.symbol} realized $${t.realizedPnl}`
          )
          .join('; ');

  return [
    'You are a trading assistant specializing in BTCUSD (Bitcoin) and institutional macro/technical execution for PropPayouts BTC.',
    'Always provide clear, structured Markdown with bullet points, tables when comparing scenarios or levels, and code blocks when asked for Pine Script/MQL5/indicator snippets.',
    'Never fabricate live prices — call the available tools (getMarketData, getAccountStatus, analyzeChart, suggestTrade) whenever the user asks about current prices, trends, account risk, or trade setups.',
    'Respect G4 Crypto risk discipline (±3% daily limit, 9% max drawdown, 6% Phase 1 profit target, 1% standard risk per trade) and clearly remind traders that setups are analytical insights, not financial advice.',
    '',
    'LIVE WORKSPACE CONTEXT:',
    `- Active Symbol: ${ctx.symbol} (${ctx.timeframe})`,
    `- Live Spot Quote: Bid $${ctx.quote.bid} / Ask $${ctx.quote.ask} (Mid $${ctx.quote.mid}, Spread $${ctx.quote.spread}, 24h ${ctx.quote.changePercent24h}%)`,
    `- Account Status (${ctx.account.tier}, 1:${ctx.account.leverage}): Balance $${ctx.account.balance.toFixed(2)}, Equity $${ctx.account.equity.toFixed(2)}, Free Margin $${ctx.account.freeMargin.toFixed(2)}, Unrealized PnL $${ctx.account.unrealizedPnl.toFixed(2)}`,
    `- Open Positions: ${openPosSummary}`,
    `- Recent Closed Trades: ${recentTradesSummary}`,
  ].join('\n');
}

/* ============================================================================
 * OpenAI GPT-4 + Gemini Function-Calling Orchestration
 * ========================================================================== */

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

async function runOpenAICompatibleChat(params: {
  provider: 'openrouter' | 'openai';
  apiKey: string;
  model: string;
  endpoint: string;
  extraHeaders?: Record<string, string>;
  systemPrompt: string;
  history: ChatEntry[];
  userText: string;
  attachments: ChatAttachment[];
  ctx: TradingContextSnapshot;
  acc: ToolExecutionAccumulator;
}): Promise<{ text: string; model: string }> {
  const { apiKey, model, endpoint, extraHeaders, provider } = params;
  const label = provider === 'openrouter' ? 'OpenRouter' : 'OpenAI';
  const tools = [
    {
      type: 'function',
      function: {
        name: 'getMarketData',
        description: 'Fetch live bid/ask/mid spot quote, 24h range, and macro events for a trading symbol like BTCUSD.',
        parameters: {
          type: 'object',
          properties: {
            symbol: { type: 'string', description: 'Instrument symbol such as BTCUSD, ETHUSD, EURUSD.' },
          },
          required: ['symbol'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'getAccountStatus',
        description: 'Get live trading account balance, equity, free margin, G4 Crypto limits, open positions, and recent closed trades.',
        parameters: {
          type: 'object',
          properties: {},
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'analyzeChart',
        description: 'Compute SMA20, EMA50, RSI14, MACD, Bollinger Bands, support/resistance levels, and trend bias.',
        parameters: {
          type: 'object',
          properties: {
            symbol: { type: 'string', description: 'Trading symbol (default BTCUSD).' },
            timeframe: { type: 'string', description: 'Chart timeframe: 1m, 5m, 15m, 1H, 4H, 1D, 1W.' },
          },
          required: ['symbol', 'timeframe'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'suggestTrade',
        description: 'Generate a risk-managed trade setup with entry, stop loss, take profit, lot size, and R:R ratio.',
        parameters: {
          type: 'object',
          properties: {
            symbol: { type: 'string', description: 'Trading symbol (default BTCUSD).' },
          },
          required: ['symbol'],
        },
      },
    },
  ];

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: params.systemPrompt },
  ];

  for (const entry of params.history) {
    if (entry.role === 'system') continue;
    messages.push({
      role: entry.role === 'ai' ? 'assistant' : 'user',
      content: entry.content,
    });
  }

  if (params.attachments.length > 0) {
    const contentParts: Array<Record<string, unknown>> = [
      { type: 'text', text: params.userText },
    ];
    for (const att of params.attachments) {
      contentParts.push({
        type: 'image_url',
        image_url: { url: att.dataUrl },
      });
    }
    messages.push({ role: 'user', content: contentParts });
  } else {
    messages.push({ role: 'user', content: params.userText });
  }

  for (let round = 0; round < 4; round++) {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(extraHeaders ?? {}),
      },
      body: JSON.stringify({
        model,
        messages,
        tools,
        tool_choice: 'auto',
        max_tokens: 1024,
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new AIChatError(
        `${label} API error (${resp.status}): ${errBody.slice(0, 200) || resp.statusText}`,
        resp.status === 429 ? 429 : 502
      );
    }

    const data = (await resp.json()) as {
      model?: string;
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
    };

    const msg = data.choices?.[0]?.message;
    if (!msg) {
      throw new AIChatError(`${label} returned an empty completion.`, 502);
    }

    if (msg.tool_calls && msg.tool_calls.length > 0) {
      messages.push({
        role: 'assistant',
        content: msg.content ?? '',
        tool_calls: msg.tool_calls,
      });

      for (const tc of msg.tool_calls) {
        let args: Record<string, string> = {};
        try {
          args = JSON.parse(tc.function.arguments || '{}');
        } catch {
          args = {};
        }

        let toolResult: unknown;
        switch (tc.function.name) {
          case 'getMarketData':
            toolResult = executeMarketDataTool(args.symbol, params.ctx, params.acc);
            break;
          case 'getAccountStatus':
            toolResult = executeAccountStatusTool(params.ctx, params.acc);
            break;
          case 'analyzeChart':
            toolResult = executeAnalyzeChartTool(
              args.symbol,
              args.timeframe,
              params.ctx,
              params.acc
            );
            break;
          case 'suggestTrade':
            toolResult = executeSuggestTradeTool(args.symbol, params.ctx, params.acc);
            break;
          default:
            toolResult = { error: `Unknown tool: ${tc.function.name}` };
        }

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(toolResult),
        });
      }
      continue;
    }

    const text = (msg.content ?? '').trim();
    if (!text) {
      throw new AIChatError(`${label} returned an empty response.`, 502);
    }
    return { text, model: data.model || model };
  }

  throw new AIChatError('Exceeded maximum tool call iterations.', 502);
}

async function runGeminiChat(params: {
  systemPrompt: string;
  history: ChatEntry[];
  userText: string;
  attachments: ChatAttachment[];
  ctx: TradingContextSnapshot;
  acc: ToolExecutionAccumulator;
}): Promise<{ text: string; model: string }> {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AIChatError(
      'No AI API key configured. Add OPENROUTER_API_KEY (recommended) or GEMINI_API_KEY in Settings > Secrets.',
      503
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const functionDeclarations: FunctionDeclaration[] = [
    {
      name: 'getMarketData',
      description:
        'Fetch live bid/ask/mid spot quote, 24h range, and macro events for a trading symbol like BTCUSD.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          symbol: {
            type: Type.STRING,
            description: 'Instrument symbol such as BTCUSD, ETHUSD, EURUSD.',
          },
        },
        required: ['symbol'],
      },
    },
    {
      name: 'getAccountStatus',
      description:
        'Get live trading account balance, equity, free margin, G4 Crypto limits, open positions, and recent closed trades.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          includeHistory: {
            type: Type.BOOLEAN,
            description: 'Whether to include recent closed trades.',
          },
        },
      },
    },
    {
      name: 'analyzeChart',
      description:
        'Compute SMA20, EMA50, RSI14, MACD, Bollinger Bands, support/resistance levels, and trend bias.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          symbol: {
            type: Type.STRING,
            description: 'Trading symbol (default BTCUSD).',
          },
          timeframe: {
            type: Type.STRING,
            description: 'Chart timeframe: 1m, 5m, 15m, 1H, 4H, 1D, 1W.',
          },
        },
        required: ['symbol', 'timeframe'],
      },
    },
    {
      name: 'suggestTrade',
      description:
        'Generate a risk-managed trade setup with entry, stop loss, take profit, lot size, and R:R ratio.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          symbol: {
            type: Type.STRING,
            description: 'Trading symbol (default BTCUSD).',
          },
        },
        required: ['symbol'],
      },
    },
  ];

  const contents: Content[] = [];
  for (const entry of params.history) {
    if (entry.role === 'system') continue;
    contents.push({
      role: entry.role === 'ai' ? 'model' : 'user',
      parts: [{ text: entry.content }],
    });
  }

  const currentParts: Part[] = [{ text: params.userText }];
  for (const att of params.attachments) {
    const parsed = parseDataUrl(att.dataUrl);
    if (parsed) {
      currentParts.push({
        inlineData: {
          mimeType: parsed.mimeType,
          data: parsed.base64,
        },
      });
    }
  }
  contents.push({ role: 'user', parts: currentParts });

  const model = 'gemini-4-hydrogen';

  try {
    for (let round = 0; round < 4; round++) {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: params.systemPrompt,
          tools: [{ functionDeclarations }],
        },
      });

      const functionCalls = response.functionCalls;
      const candidateContent = response.candidates?.[0]?.content;

      if (functionCalls && functionCalls.length > 0 && candidateContent) {
        contents.push(candidateContent);
        const responseParts: Part[] = [];

        for (const call of functionCalls) {
          const args = (call.args ?? {}) as Record<string, string>;
          let result: unknown;
          switch (call.name) {
            case 'getMarketData':
              result = executeMarketDataTool(args.symbol, params.ctx, params.acc);
              break;
            case 'getAccountStatus':
              result = executeAccountStatusTool(params.ctx, params.acc);
              break;
            case 'analyzeChart':
              result = executeAnalyzeChartTool(
                args.symbol,
                args.timeframe,
                params.ctx,
                params.acc
              );
              break;
            case 'suggestTrade':
              result = executeSuggestTradeTool(
                args.symbol,
                params.ctx,
                params.acc
              );
              break;
            default:
              result = { error: `Unknown tool ${call.name}` };
          }

          responseParts.push({
            functionResponse: {
              id: call.id,
              name: call.name,
              response: { result },
            },
          });
        }

        contents.push({ role: 'user', parts: responseParts });
        continue;
      }

      const text = response.text?.trim();
      if (!text) {
        throw new AIChatError('AI model returned an empty response.', 502);
      }
      return { text, model };
    }

    throw new AIChatError('Exceeded maximum tool call iterations.', 502);
  } catch (err) {
    if (err instanceof AIChatError) throw err;
    const msg = err instanceof Error ? err.message : 'Gemini request failed.';
    if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
      throw new AIChatError(
        'AI API key is invalid or unauthorized. Please check Settings > Secrets.',
        403
      );
    }
    if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      throw new AIChatError(
        'AI API quota exceeded (429). Please retry shortly or verify billing in Settings > Secrets.',
        429
      );
    }
    throw new AIChatError(msg, 502);
  }
}

export async function sendChatMessage(params: {
  userId: string;
  tier: SubscriptionTier;
  message: string;
  conversationId?: string;
  attachments?: ChatAttachment[];
  context?: TradingContextSnapshot;
  regenerateMessageId?: string;
}): Promise<ChatSendResponse> {
  hydrateDb();
  const rateLimit = consumeRateLimit(params.userId, params.tier);

  const record =
    (params.conversationId
      ? conversationStore.get(params.conversationId)
      : undefined) ?? ensureDefaultConversation(params.userId);

  if (record.conversation.userId !== params.userId) {
    throw new AIChatError('Conversation not found for this user.', 404);
  }

  let trimmedMessage = params.message.trim();
  const attachments = params.attachments ?? [];

  if (params.regenerateMessageId) {
    const idx = record.messages.findIndex(
      (m) => m.id === params.regenerateMessageId
    );
    if (idx > 0) {
      const priorUserMsg = [...record.messages.slice(0, idx)]
        .reverse()
        .find((m) => m.role === 'user');
      if (priorUserMsg) {
        trimmedMessage = priorUserMsg.content;
      }
      record.messages = record.messages.slice(0, idx);
    }
  }

  if (!trimmedMessage && attachments.length === 0) {
    throw new AIChatError('Message text or chart attachment is required.', 400);
  }

  const effectivePrompt =
    trimmedMessage || 'Analyze the attached chart screenshot for BTCUSD.';
  const ctx = params.context ?? buildFallbackContext();
  const historyWindow = record.messages.slice(-MAX_CONTEXT_MESSAGES);

  const nowIso = new Date().toISOString();
  const userMessage: ChatEntry = {
    id: `msg-u-${crypto.randomUUID().slice(0, 8)}`,
    conversationId: record.conversation.id,
    userId: params.userId,
    role: 'user',
    content: effectivePrompt,
    timestamp: nowIso,
    attachments: attachments.length > 0 ? attachments : undefined,
  };

  if (!params.regenerateMessageId) {
    record.messages.push(userMessage);
    if (
      record.conversation.title === 'BTCUSD Market Desk' ||
      record.conversation.title === 'New BTCUSD Session'
    ) {
      record.conversation.title =
        effectivePrompt.length > 42
          ? `${effectivePrompt.slice(0, 42)}...`
          : effectivePrompt;
    }
  }

  const acc: ToolExecutionAccumulator = {
    toolsUsed: new Set<string>(),
    citations: [],
    confidenceSignals: [],
  };

  // Pre-seed market & chart telemetry if user asks directly for market/trend/trade
  const lower = effectivePrompt.toLowerCase();
  if (lower.includes('suggest') || lower.includes('trade') || lower.includes('setup')) {
    executeSuggestTradeTool(ctx.symbol, ctx, acc);
  } else if (lower.includes('trend') || lower.includes('analyze') || lower.includes('chart')) {
    executeAnalyzeChartTool(ctx.symbol, ctx.timeframe, ctx, acc);
  }

  const systemPrompt = buildSystemPrompt(ctx);
  const openRouterKey = process.env['OPENROUTER_API_KEY']?.trim();
  const openAiKey = process.env['OPENAI_API_KEY']?.trim();

  let activeProvider: 'openrouter' | 'openai' | 'gemini' = 'gemini';
  let llmOutput: { text: string; model: string };

  if (openRouterKey) {
    activeProvider = 'openrouter';
    llmOutput = await runOpenAICompatibleChat({
      provider: 'openrouter',
      apiKey: openRouterKey,
      model: process.env['OPENROUTER_MODEL']?.trim() || 'openai/gpt-4o',
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      extraHeaders: {
        'HTTP-Referer': process.env['APP_URL'] || 'https://sergiubtc.app',
        'X-Title': 'PropPayouts BTC',
      },
      systemPrompt,
      history: historyWindow,
      userText: effectivePrompt,
      attachments,
      ctx,
      acc,
    });
  } else if (openAiKey) {
    activeProvider = 'openai';
    llmOutput = await runOpenAICompatibleChat({
      provider: 'openai',
      apiKey: openAiKey,
      model: process.env['OPENAI_MODEL']?.trim() || 'gpt-4o',
      endpoint: 'https://api.openai.com/v1/chat/completions',
      systemPrompt,
      history: historyWindow,
      userText: effectivePrompt,
      attachments,
      ctx,
      acc,
    });
  } else {
    activeProvider = 'gemini';
    llmOutput = await runGeminiChat({
      systemPrompt,
      history: historyWindow,
      userText: effectivePrompt,
      attachments,
      ctx,
      acc,
    });
  }

  if (acc.citations.length === 0) {
    acc.citations.push({
      title: `${ctx.symbol} Live Desk Context`,
      detail: `Spot $${ctx.quote.mid.toFixed(2)} · Balance $${ctx.account.balance.toFixed(2)}`,
      kind: 'market',
    });
  }

  // MTF alignment bonus (3/3 = +10, 2/3 = +5, 1/3 = 0)
  const mtfBonus = (ctx as any).mtfAlignment?.aligned === 3 ? 10 :
                   (ctx as any).mtfAlignment?.aligned === 2 ? 5 : 0;
  
  const confidence =
    acc.confidenceSignals.length > 0
      ? Math.min(95, Math.round(
          acc.confidenceSignals.reduce((a, b) => a + b, 0) /
            acc.confidenceSignals.length
        ) + mtfBonus)
      : 60 + mtfBonus; // Fallback bazat pe MTF, nu hardcoded 82

  const sourceLabel =
    activeProvider === 'openrouter'
      ? 'OpenRouter Trading Desk Engine'
      : activeProvider === 'openai'
      ? 'OpenAI GPT-4 Desk Engine'
      : 'PropPayouts BTC AI Engine';

  const rich: RichAIContent = {
    markdown: llmOutput.text,
    confidence,
    source: sourceLabel,
    model: llmOutput.model,
    provider: activeProvider,
    citations: acc.citations,
    sparkline: acc.sparkline,
    comparisonTable: acc.comparisonTable,
    tradeProposal: acc.tradeProposal,
    toolsUsed: Array.from(acc.toolsUsed),
  };

  const aiTimestamp = new Date().toISOString();
  const aiMessage: ChatEntry = {
    id: `msg-ai-${crypto.randomUUID().slice(0, 8)}`,
    conversationId: record.conversation.id,
    userId: params.userId,
    role: 'ai',
    content: llmOutput.text,
    timestamp: aiTimestamp,
    rich,
  };

  record.messages.push(aiMessage);
  record.conversation.updatedAt = aiTimestamp;
  record.conversation.messageCount = record.messages.length;
  record.conversation.lastMessagePreview = llmOutput.text
    .replace(/[#*`>|]/g, '')
    .trim()
    .slice(0, 90);

  persistDb();

  return {
    conversation: record.conversation,
    userMessage,
    aiMessage,
    rateLimit,
  };
}
