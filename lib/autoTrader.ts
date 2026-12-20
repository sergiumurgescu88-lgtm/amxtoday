import { ctraderManager } from './ctrader';

interface AutoTraderConfig {
  enabled: boolean;
  intervalMs: number;
  minConfidence: number;
  maxDailyLossPct: number;
  volumeLots: number;
  symbolId?: number;
}

interface TradeLog {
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

let config: AutoTraderConfig = {
  enabled: process.env['AUTO_TRADER_ENABLED'] === 'true',
  intervalMs: Number(process.env['AUTO_TRADER_INTERVAL_MS'] || 60000),
  minConfidence: Number(process.env['AUTO_TRADER_MIN_CONFIDENCE'] || 70),
  maxDailyLossPct: Number(process.env['AUTO_TRADER_MAX_DAILY_LOSS_PCT'] || 3),
  volumeLots: Number(process.env['AUTO_TRADER_VOLUME_LOTS'] || 0.25),
  symbolId: process.env['CTRADER_SYMBOL_ID'] ? Number(process.env['CTRADER_SYMBOL_ID']) : undefined,
};

let intervalId: NodeJS.Timeout | null = null;
let tradeLog: TradeLog[] = [];
let lastSignalId: string | null = null;

export function getAutoTraderStatus() {
  return {
    enabled: config.enabled,
    running: intervalId !== null,
    intervalMs: config.intervalMs,
    minConfidence: config.minConfidence,
    maxDailyLossPct: config.maxDailyLossPct,
    volumeLots: config.volumeLots,
    tradesExecuted: tradeLog.filter(t => t.executed).length,
    lastSignalId,
  };
}

export function startAutoTrader() {
  if (intervalId) {
    console.log('[AutoTrader] Already running.');
    return;
  }
  if (!config.enabled) {
    console.log('[AutoTrader] Disabled via env.');
    return;
  }
  console.log(`[AutoTrader] Starting (interval=${config.intervalMs}ms, minConfidence=${config.minConfidence}%, volume=${config.volumeLots} BTC)`);
  intervalId = setInterval(pollAndExecute, config.intervalMs);
  // Delay inițial 10s pentru a aștepta ca serverul HTTP să fie gata
  setTimeout(pollAndExecute, 10000);
}

export function stopAutoTrader() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
    console.log('[AutoTrader] Stopped.');
  }
}

export function updateConfig(updates: Partial<AutoTraderConfig>) {
  Object.assign(config, updates);
  console.log('[AutoTrader] Config updated:', config);
}

async function pollAndExecute() {
  try {
    const signalsRes = await fetch('http://127.0.0.1:3005/api/signals');
    const signals = await signalsRes.json();
    
    if (!Array.isArray(signals) || signals.length === 0) {
      console.log('[AutoTrader] No signals available.');
      return;
    }

    const latestSignal = signals[0];
    
    if (latestSignal.id === lastSignalId) {
      console.log('[AutoTrader] Signal already processed:', latestSignal.id);
      return;
    }

    console.log('[AutoTrader] New signal:', {
      id: latestSignal.id,
      direction: latestSignal.direction,
      confidence: latestSignal.confidence,
      entryPrice: latestSignal.entryPrice,
    });

    const logEntry: TradeLog = {
      timestamp: new Date().toISOString(),
      signalId: latestSignal.id,
      direction: latestSignal.direction,
      entryPrice: latestSignal.entryPrice,
      stopLossPips: 0,
      takeProfitPips: 0,
      confidence: latestSignal.confidence,
      executed: false,
    };

    if (latestSignal.confidence < config.minConfidence) {
      logEntry.reason = `Confidence ${latestSignal.confidence}% < ${config.minConfidence}%`;
      console.log('[AutoTrader] Skipping:', logEntry.reason);
      tradeLog.push(logEntry);
      lastSignalId = latestSignal.id;
      return;
    }

    const account = ctraderManager.getAccountSnapshot();
    const dailyLossLimit = account.balance * (config.maxDailyLossPct / 100);
    const dailyLossUsed = Math.abs(Math.min(0, account.equity - account.balance));
    
    if (dailyLossUsed >= dailyLossLimit * 0.8) {
      logEntry.reason = `Daily loss ${dailyLossUsed.toFixed(2)} >= 80% of limit ${dailyLossLimit.toFixed(2)}`;
      console.log('[AutoTrader] Skipping:', logEntry.reason);
      tradeLog.push(logEntry);
      lastSignalId = latestSignal.id;
      return;
    }

    const side = latestSignal.direction.toUpperCase();
    const entryPrice = latestSignal.entryPrice;
    const stopLossPrice = latestSignal.stopLoss;
    const takeProfitPrice = latestSignal.takeProfit1;

    const stopLossPips = Math.abs(entryPrice - stopLossPrice);
    const takeProfitPips = Math.abs(entryPrice - takeProfitPrice);

    logEntry.stopLossPips = stopLossPips;
    logEntry.takeProfitPips = takeProfitPips;

    console.log('[AutoTrader] Executing trade:', {
      side,
      volumeLots: config.volumeLots,
      stopLossPips,
      takeProfitPips,
    });

    const result = await (ctraderManager as any).placeOrder({
      symbolId: config.symbolId || (ctraderManager as any).xauSymbolId,
      side,
      volumeLots: config.volumeLots,
      relativeStopLoss: Math.round(stopLossPips * Math.pow(10, 5 - 2)),
      relativeTakeProfit: Math.round(takeProfitPips * Math.pow(10, 5 - 2)),
    });

    logEntry.executed = true;
    console.log('[AutoTrader] Trade executed:', result);
    tradeLog.push(logEntry);
    lastSignalId = latestSignal.id;
  } catch (err) {
    console.error('[AutoTrader] Error:', err);
  }
}

export function getTradeLog() {
  return tradeLog.slice(-50);
}
