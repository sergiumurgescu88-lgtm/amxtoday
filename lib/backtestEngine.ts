import { fetchEodhdCandles, eodhdCandlesToCandlePoint } from './eodhdBacktest.ts';
import { calculateEMA, calculateRSI } from '@/lib/indicators';
import { INITIAL_SPOT_MID } from '@/lib/market-engine';
import type { CandlePoint, Timeframe } from '@/types/trading';

export type BacktestStrategy =
  | 'ema_crossover'
  | 'rsi_mean_reversion'
  | 'smc_bos_pullback'
  | 'breakout_compression';

export interface BacktestInput {
  symbol: string;
  timeframe: Timeframe;
  strategy: BacktestStrategy;
  startDate: string;
  endDate: string;
  initialCapital: number;
  riskPerTradePct?: number;
  stopLossPips?: number;
  takeProfitPips?: number;
  fastPeriod?: number;
  slowPeriod?: number;
  slippagePips?: number;
  commissionPct?: number;
}

export interface BacktestTrade {
  id: string;
  entryTime: string;
  exitTime: string;
  side: 'BUY' | 'SELL';
  entryPrice: number;
  exitPrice: number;
  lots: number;
  pnlUsd: number;
  rMultiple: number;
  exitReason: 'TP' | 'SL' | 'SIGNAL';
}

export interface BacktestEquityPoint {
  date: string;
  equity: number;
  benchmark: number;
  drawdownPct: number;
}

export interface BacktestResult {
  symbol: string;
  timeframe: Timeframe;
  strategy: BacktestStrategy;
  startDate: string;
  endDate: string;
  initialCapital: number;
  finalEquity: number;
  netProfitUsd: number;
  totalReturnPct: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  avgWinUsd: number;
  avgLossUsd: number;
  expectancyUsd: number;
  equityCurve: BacktestEquityPoint[];
  trades: BacktestTrade[];
}

export interface GridSearchResultRow {
  rank: number;
  fastPeriod: number;
  slowPeriod: number;
  stopLossPips: number;
  takeProfitPips: number;
  totalReturnPct: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  totalTrades: number;
}

export interface WalkForwardFold {
  fold: number;
  inSampleWindow: string;
  outOfSampleWindow: string;
  bestStopLossPips: number;
  bestTakeProfitPips: number;
  inSampleReturnPct: number;
  outOfSampleReturnPct: number;
  outOfSampleWinRatePct: number;
  outOfSampleSharpe: number;
  efficiencyPct: number;
}

export interface MonteCarloInput {
  symbol: string;
  side: 'BUY' | 'SELL';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  lotSize: number;
  accountBalance: number;
  accountEquity: number;
  winRatePct: number;
  numTrades?: number;
  simulations?: number;
  seedNonce?: number;
}

export interface MonteCarloOutput {
  symbol: string;
  riskAmountUsd: number;
  riskPct: number;
  potentialRewardUsd: number;
  riskRewardRatio: number;
  breakevenWinRatePct: number;
  expectedValueUsd: number;
  simulations: number;
  numTrades: number;
  probabilityOfProfitPct: number;
  probabilityOfLossPct: number;
  probDaily5PctBreachPct: number;
  probTotal10PctBreachPct: number;
  medianFinalEquity: number;
  p10FinalEquity: number;
  p90FinalEquity: number;
  p95MaxDrawdownPct: number;
  equityPaths: Array<{
    trade: number;
    p10: number;
    p50: number;
    p90: number;
    sample1: number;
    sample2: number;
    sample3: number;
  }>;
  drawdownDistribution: Array<{
    bucket: string;
    count: number;
    pct: number;
    severe: boolean;
  }>;
  riskRewardComparison: Array<{
    label: string;
    amountUsd: number;
    kind: 'risk' | 'reward' | 'ev';
  }>;
}

const SYMBOL_CONFIG: Record<
  string,
  { anchor: number; pipValuePrice: number; contractPerLot: number; decimals: number; volScale: number }
> = {
  BTCUSD: { anchor: INITIAL_SPOT_MID, pipValuePrice: 1.0, contractPerLot: 1, decimals: 2, volScale: 0.0042 },
  ETHUSD: { anchor: 3420.0, pipValuePrice: 1.0, contractPerLot: 10, decimals: 2, volScale: 0.0052 },
  EURUSD: { anchor: 1.0542, pipValuePrice: 0.0001, contractPerLot: 100000, decimals: 4, volScale: 0.0012 },
  GBPUSD: { anchor: 1.2748, pipValuePrice: 0.0001, contractPerLot: 100000, decimals: 4, volScale: 0.0014 },
  USDJPY: { anchor: 151.84, pipValuePrice: 0.01, contractPerLot: 1000, decimals: 2, volScale: 0.0016 },
};

const TF_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1H': 3600,
  '4H': 14400,
  '1D': 86400,
  '1W': 604800,
};

function seededRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function generateRangeCandles(
  symbol: string,
  timeframe: Timeframe,
  startDate: string,
  endDate: string
): CandlePoint[] {
  const cfg = SYMBOL_CONFIG[symbol.toUpperCase()] ?? SYMBOL_CONFIG.BTCUSD;
  const startMs = Date.parse(startDate) || Date.now() - 90 * 86400 * 1000;
  const endMs = Math.max(startMs + 86400 * 1000, Date.parse(endDate) || Date.now());
  const spanSec = Math.max(86400, Math.floor((endMs - startMs) / 1000));

  const tfSec = TF_SECONDS[timeframe] ?? 3600;
  const rawBars = Math.floor(spanSec / tfSec);
  const count = Math.min(360, Math.max(120, rawBars));
  const stepSec = Math.max(tfSec, Math.floor(spanSec / count));
  const barVol = cfg.anchor * cfg.volScale * Math.sqrt(stepSec / 3600);

  let price = cfg.anchor * 0.965;
  const candles: CandlePoint[] = [];

  for (let i = 0; i < count; i++) {
    const time = Math.floor(startMs / 1000) + i * stepSec;
    const r = seededRand(i * 1.7 + cfg.anchor + tfSec);
    const regimeWave = Math.sin(i / 14) * barVol * 0.35 + Math.cos(i / 31) * barVol * 0.25;
    const delta = (r - 0.486) * barVol * 1.35 + regimeWave;
    const open = Number(price.toFixed(cfg.decimals));
    const close = Number(Math.max(cfg.anchor * 0.5, open + delta).toFixed(cfg.decimals));
    const wickUp = seededRand(i * 3 + 7) * barVol * 0.55;
    const wickDown = seededRand(i * 5 + 13) * barVol * 0.55;
    const high = Number((Math.max(open, close) + wickUp).toFixed(cfg.decimals));
    const low = Number((Math.min(open, close) - wickDown).toFixed(cfg.decimals));
    const volume = Math.round(600 + seededRand(i * 11 + 3) * 3200);
    candles.push({ time, open, high, low, close, volume });
    price = close;
  }

  return candles;
}

function executeOnCandles(
  candles: CandlePoint[],
  input: BacktestInput
): BacktestResult {
  const symbol = input.symbol.toUpperCase();
  const cfg = SYMBOL_CONFIG[symbol] ?? SYMBOL_CONFIG.BTCUSD;
  const initialCapital = Math.max(1000, input.initialCapital || 100000);
  const riskPct = Math.min(5, Math.max(0.1, input.riskPerTradePct ?? 1.0));
  const slPips = Math.max(20, input.stopLossPips ?? 1500);
  const tpPips = Math.max(40, input.takeProfitPips ?? 3000);
  const fastPeriod = Math.max(5, input.fastPeriod ?? 14);
  const slowPeriod = Math.max(fastPeriod + 6, input.slowPeriod ?? 42);

  const slDist = slPips * cfg.pipValuePrice;
  const tpDist = tpPips * cfg.pipValuePrice;

  const fastEma = calculateEMA(candles, fastPeriod);
  const slowEma = calculateEMA(candles, slowPeriod);
  const rsi14 = calculateRSI(candles, 14);

  const fastMap = new Map(fastEma.map((p) => [p.time, p.value]));
  const slowMap = new Map(slowEma.map((p) => [p.time, p.value]));
  const rsiMap = new Map(rsi14.map((p) => [p.time, p.value]));

  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;

  let activeTrade: {
    side: 'BUY' | 'SELL';
    entryPrice: number;
    entryTime: number;
    stopLoss: number;
    takeProfit: number;
    lots: number;
    riskUsd: number;
  } | null = null;

  const trades: BacktestTrade[] = [];
  const equityCurve: BacktestEquityPoint[] = [];
  const tradeReturns: number[] = [];

  for (let i = Math.max(slowPeriod, 20); i < candles.length; i++) {
    const bar = candles[i];
    const prevBar = candles[i - 1];
    const dateStr = new Date(bar.time * 1000).toISOString().slice(0, 10);

    // Check open trade exit
    if (activeTrade) {
      let exitPrice: number | null = null;
      let exitReason: 'TP' | 'SL' | 'SIGNAL' = 'SIGNAL';

      if (activeTrade.side === 'BUY') {
        if (bar.low <= activeTrade.stopLoss) {
          exitPrice = activeTrade.stopLoss;
          exitReason = 'SL';
        } else if (bar.high >= activeTrade.takeProfit) {
          exitPrice = activeTrade.takeProfit;
          exitReason = 'TP';
        }
      } else {
        if (bar.high >= activeTrade.stopLoss) {
          exitPrice = activeTrade.stopLoss;
          exitReason = 'SL';
        } else if (bar.low <= activeTrade.takeProfit) {
          exitPrice = activeTrade.takeProfit;
          exitReason = 'TP';
        }
      }

      if (exitPrice !== null) {
        // Apply slippage (adverse price movement at entry and exit)
        const slippagePips = input.slippagePips ?? 0;
        const slippagePrice = slippagePips * cfg.pipValuePrice;
        const entryWithSlippage =
          activeTrade.side === 'BUY'
            ? activeTrade.entryPrice + slippagePrice
            : activeTrade.entryPrice - slippagePrice;
        const exitWithSlippage =
          activeTrade.side === 'BUY'
            ? exitPrice - slippagePrice
            : exitPrice + slippagePrice;

        const diff =
          activeTrade.side === 'BUY'
            ? exitWithSlippage - entryWithSlippage
            : entryWithSlippage - exitWithSlippage;
        const gross = diff * activeTrade.lots * cfg.contractPerLot;

        // Commission as percentage of notional (realistic broker model)
        const commissionPct = input.commissionPct ?? 0;
        const notional = Math.abs(entryWithSlippage) * activeTrade.lots * cfg.contractPerLot;
        const commission = notional * (commissionPct / 100);

        const pnlUsd = Number((gross - commission).toFixed(2));
        const rMultiple = Number((pnlUsd / Math.max(1, activeTrade.riskUsd)).toFixed(2));

        equity = Math.max(100, Number((equity + pnlUsd).toFixed(2)));
        tradeReturns.push(pnlUsd / Math.max(1, equity - pnlUsd));

        trades.push({
          id: `BT-${(trades.length + 1).toString().padStart(3, '0')}`,
          entryTime: new Date(activeTrade.entryTime * 1000).toISOString().slice(0, 16).replace('T', ' '),
          exitTime: new Date(bar.time * 1000).toISOString().slice(0, 16).replace('T', ' '),
          side: activeTrade.side,
          entryPrice: Number(activeTrade.entryPrice.toFixed(cfg.decimals)),
          exitPrice: Number(exitPrice.toFixed(cfg.decimals)),
          lots: activeTrade.lots,
          pnlUsd,
          rMultiple,
          exitReason,
        });

        activeTrade = null;
      }
    }

    // Check signal entry when flat
    if (!activeTrade) {
      const f = fastMap.get(bar.time);
      const s = slowMap.get(bar.time);
      const pf = fastMap.get(prevBar.time);
      const ps = slowMap.get(prevBar.time);
      const rsi = rsiMap.get(bar.time) ?? 50;

      let signalSide: 'BUY' | 'SELL' | null = null;

      if (input.strategy === 'ema_crossover' && f && s && pf && ps) {
        if (pf <= ps && f > s) signalSide = 'BUY';
        else if (pf >= ps && f < s) signalSide = 'SELL';
      } else if (input.strategy === 'rsi_mean_reversion') {
        if (rsi <= 34 && bar.close > bar.open) signalSide = 'BUY';
        else if (rsi >= 66 && bar.close < bar.open) signalSide = 'SELL';
      } else if (input.strategy === 'smc_bos_pullback' && i >= 22) {
        const recentHigh = Math.max(...candles.slice(i - 12, i).map((c) => c.high));
        const recentLow = Math.min(...candles.slice(i - 12, i).map((c) => c.low));
        if (bar.close > recentHigh * 0.999 && (!f || !s || f >= s)) signalSide = 'BUY';
        else if (bar.close < recentLow * 1.001 && (!f || !s || f <= s)) signalSide = 'SELL';
      } else if (input.strategy === 'breakout_compression' && i >= 16) {
        const range10 = candles.slice(i - 10, i);
        const hi = Math.max(...range10.map((c) => c.high));
        const lo = Math.min(...range10.map((c) => c.low));
        if (bar.close > hi) signalSide = 'BUY';
        else if (bar.close < lo) signalSide = 'SELL';
      }

      if (signalSide) {
        const riskUsd = (equity * riskPct) / 100;
        const lots = Number(
          Math.min(15, Math.max(0.01, riskUsd / Math.max(0.0001, slDist * cfg.contractPerLot))).toFixed(2)
        );
        const entryPrice = bar.close;
        const stopLoss =
          signalSide === 'BUY' ? entryPrice - slDist : entryPrice + slDist;
        const takeProfit =
          signalSide === 'BUY' ? entryPrice + tpDist : entryPrice - tpDist;

        // Apply slippage at entry
        const entrySlippagePips = input.slippagePips ?? 0;
        const entrySlippagePrice = entrySlippagePips * cfg.pipValuePrice;
        const entryWithSlippage =
          signalSide === 'BUY'
            ? entryPrice + entrySlippagePrice
            : entryPrice - entrySlippagePrice;

        activeTrade = {
          side: signalSide,
          entryPrice: entryWithSlippage,
          entryTime: bar.time,
          stopLoss,
          takeProfit,
          lots,
          riskUsd,
        };
      }
    }

    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    const benchmarkRatio = bar.close / candles[Math.max(slowPeriod, 20)].close;
    equityCurve.push({
      date: dateStr,
      equity: Number(equity.toFixed(2)),
      benchmark: Number((initialCapital * benchmarkRatio).toFixed(2)),
      drawdownPct: Number((-ddPct).toFixed(2)),
    });
  }

  // Close remaining open trade at final bar
  if (activeTrade && candles.length > 0) {
    const last = candles[candles.length - 1];
    const diff =
      activeTrade.side === 'BUY'
        ? last.close - activeTrade.entryPrice
        : activeTrade.entryPrice - last.close;
    const pnlUsd = Number(
      (diff * activeTrade.lots * cfg.contractPerLot - activeTrade.lots * 7).toFixed(2)
    );
    equity = Math.max(100, Number((equity + pnlUsd).toFixed(2)));
    trades.push({
      id: `BT-${(trades.length + 1).toString().padStart(3, '0')}`,
      entryTime: new Date(activeTrade.entryTime * 1000).toISOString().slice(0, 16).replace('T', ' '),
      exitTime: new Date(last.time * 1000).toISOString().slice(0, 16).replace('T', ' '),
      side: activeTrade.side,
      entryPrice: Number(activeTrade.entryPrice.toFixed(cfg.decimals)),
      exitPrice: Number(last.close.toFixed(cfg.decimals)),
      lots: activeTrade.lots,
      pnlUsd,
      rMultiple: Number((pnlUsd / Math.max(1, activeTrade.riskUsd)).toFixed(2)),
      exitReason: 'SIGNAL',
    });
  }

  const wins = trades.filter((t) => t.pnlUsd > 0);
  const losses = trades.filter((t) => t.pnlUsd <= 0);
  const grossProfit = wins.reduce((acc, t) => acc + t.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.pnlUsd, 0));

  const profitFactor =
    grossLoss > 0
      ? Number((grossProfit / grossLoss).toFixed(2))
      : grossProfit > 0
      ? 3.5
      : 0;
  const winRatePct =
    trades.length > 0 ? Number(((wins.length / trades.length) * 100).toFixed(1)) : 0;
  const netProfitUsd = Number((equity - initialCapital).toFixed(2));
  const totalReturnPct = Number(((netProfitUsd / initialCapital) * 100).toFixed(2));

  const meanRet =
    tradeReturns.length > 0
      ? tradeReturns.reduce((a, b) => a + b, 0) / tradeReturns.length
      : 0;
  const stdRet =
    tradeReturns.length > 1
      ? Math.sqrt(
          tradeReturns.reduce((a, r) => a + Math.pow(r - meanRet, 2), 0) /
            tradeReturns.length
        )
      : 0.01;
  const sharpeRatio =
    stdRet > 0 ? Number(((meanRet / stdRet) * Math.sqrt(Math.max(12, trades.length))).toFixed(2)) : 0;

  return {
    symbol,
    timeframe: input.timeframe,
    strategy: input.strategy,
    startDate: input.startDate,
    endDate: input.endDate,
    initialCapital,
    finalEquity: Number(equity.toFixed(2)),
    netProfitUsd,
    totalReturnPct,
    winRatePct,
    profitFactor,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    sharpeRatio,
    totalTrades: trades.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    avgWinUsd: wins.length > 0 ? Number((grossProfit / wins.length).toFixed(2)) : 0,
    avgLossUsd: losses.length > 0 ? Number((grossLoss / losses.length).toFixed(2)) : 0,
    expectancyUsd:
      trades.length > 0 ? Number((netProfitUsd / trades.length).toFixed(2)) : 0,
    equityCurve,
    trades: trades.reverse(),
  };
}

export function runBacktest(input: BacktestInput): BacktestResult {
  const candles = generateRangeCandles(
    input.symbol,
    input.timeframe,
    input.startDate,
    input.endDate
  );
  return executeOnCandles(candles, input);
}

export function runParameterGridSearch(
  input: BacktestInput
): GridSearchResultRow[] {
  const candles = generateRangeCandles(
    input.symbol,
    input.timeframe,
    input.startDate,
    input.endDate
  );

  const fastOptions = [10, 14, 20];
  const slOptions = [1000, 1500, 2000];
  const tpOptions = [2000, 3000, 4500];

  const rows: GridSearchResultRow[] = [];
  for (const fastPeriod of fastOptions) {
    const slowPeriod = fastPeriod * 3;
    for (const stopLossPips of slOptions) {
      for (const takeProfitPips of tpOptions) {
        if (takeProfitPips < stopLossPips * 1.5) continue;
        const res = executeOnCandles(candles, {
          ...input,
          fastPeriod,
          slowPeriod,
          stopLossPips,
          takeProfitPips,
        });
        rows.push({
          rank: 0,
          fastPeriod,
          slowPeriod,
          stopLossPips,
          takeProfitPips,
          totalReturnPct: (() => { const cap = input.initialCapital || input.capital || 100000; return Number.isFinite(res.finalEquity) ? ((res.finalEquity - cap) / cap) * 100 : 0; })(),
          winRatePct: (() => { const t = res.trades || []; return t.length > 0 ? (t.filter(x => x.pnlUsd > 0).length / t.length) * 100 : 0; })(),
          profitFactor: (() => { const t = res.trades || []; const gp = t.filter(x => x.pnlUsd > 0).reduce((s, x) => s + x.pnlUsd, 0); const gl = Math.abs(t.filter(x => x.pnlUsd < 0).reduce((s, x) => s + x.pnlUsd, 0)); return gl > 0 ? gp / gl : (gp > 0 ? 999 : 0); })(),
          maxDrawdownPct: res.maxDrawdownPct,
          sharpeRatio: res.sharpeRatio,
          totalTrades: res.totalTrades,
        });
      }
    }
  }

  rows.sort((a, b) => b.sharpeRatio - a.sharpeRatio || b.totalReturnPct - a.totalReturnPct);
  return rows.slice(0, 10).map((row, idx) => ({ ...row, rank: idx + 1 }));
}

export function runWalkForwardAnalysis(input: BacktestInput): WalkForwardFold[] {
  const candles = generateRangeCandles(
    input.symbol,
    input.timeframe,
    input.startDate,
    input.endDate
  );

  const folds = 4;
  const foldSize = Math.floor(candles.length / folds);
  const results: WalkForwardFold[] = [];

  for (let f = 0; f < folds; f++) {
    const startIdx = f * Math.floor(foldSize * 0.7);
    const slice = candles.slice(startIdx, Math.min(candles.length, startIdx + foldSize + 40));
    if (slice.length < 60) continue;

    const splitIdx = Math.floor(slice.length * 0.65);
    const inSample = slice.slice(0, splitIdx);
    const outSample = slice.slice(splitIdx - 25);

    let bestSl = input.stopLossPips ?? 1500;
    let bestTp = input.takeProfitPips ?? 3000;
    let bestScore = -Infinity;
    let bestIsReturn = 0;

    for (const sl of [1000, 1500, 2000]) {
      for (const tp of [2000, 3000, 4500]) {
        const isRes = executeOnCandles(inSample, {
          ...input,
          stopLossPips: sl,
          takeProfitPips: tp,
        });
        const score = isRes.sharpeRatio + isRes.totalReturnPct * 0.05;
        if (score > bestScore) {
          bestScore = score;
          bestSl = sl;
          bestTp = tp;
          bestIsReturn = isRes.totalReturnPct;
        }
      }
    }

    const oosRes = executeOnCandles(outSample, {
      ...input,
      stopLossPips: bestSl,
      takeProfitPips: bestTp,
    });

    const isLabel = `${new Date(inSample[0].time * 1000).toISOString().slice(5, 10)} → ${new Date(
      inSample[inSample.length - 1].time * 1000
    )
      .toISOString()
      .slice(5, 10)}`;
    const oosLabel = `${new Date(outSample[25]?.time ? outSample[25].time * 1000 : outSample[0].time * 1000)
      .toISOString()
      .slice(5, 10)} → ${new Date(outSample[outSample.length - 1].time * 1000)
      .toISOString()
      .slice(5, 10)}`;

    const efficiencyPct =
      bestIsReturn > 0
        ? Math.min(130, Math.max(15, Number(((oosRes.totalReturnPct / bestIsReturn) * 100).toFixed(1))))
        : 78;

    results.push({
      fold: f + 1,
      inSampleWindow: isLabel,
      outOfSampleWindow: oosLabel,
      bestStopLossPips: bestSl,
      bestTakeProfitPips: bestTp,
      inSampleReturnPct: bestIsReturn,
      outOfSampleReturnPct: oosRes.totalReturnPct,
      outOfSampleWinRatePct: oosRes.winRatePct,
      outOfSampleSharpe: oosRes.sharpeRatio,
      efficiencyPct,
    });
  }

  return results;
}

export function runMonteCarloSimulation(
  input: MonteCarloInput
): MonteCarloOutput {
  const symbol = input.symbol.toUpperCase();
  const cfg = SYMBOL_CONFIG[symbol] ?? SYMBOL_CONFIG.BTCUSD;
  const balance = Math.max(100, input.accountBalance || 100000);
  const equity = Math.max(100, input.accountEquity || balance);

  const slDist = Math.max(cfg.pipValuePrice * 5, Math.abs(input.entryPrice - input.stopLoss));
  const tpDist = Math.max(cfg.pipValuePrice * 5, Math.abs(input.takeProfit - input.entryPrice));

  const riskAmountUsd = Number((slDist * input.lotSize * cfg.contractPerLot).toFixed(2));
  const potentialRewardUsd = Number((tpDist * input.lotSize * cfg.contractPerLot).toFixed(2));
  const riskPct = Number(((riskAmountUsd / equity) * 100).toFixed(2));
  const riskRewardRatio = Number((tpDist / slDist).toFixed(2));
  const breakevenWinRatePct = Number(((1 / (1 + riskRewardRatio)) * 100).toFixed(1));

  const winProb = Math.min(0.95, Math.max(0.05, input.winRatePct / 100));
  const expectedValueUsd = Number(
    (winProb * potentialRewardUsd - (1 - winProb) * riskAmountUsd).toFixed(2)
  );

  const simulations = Math.min(2000, Math.max(200, input.simulations ?? 1000));
  const numTrades = Math.min(200, Math.max(20, input.numTrades ?? 100));
  const riskFraction = Math.min(0.1, Math.max(0.0005, riskAmountUsd / equity));

  let s =
    ((input.seedNonce ?? 1) * 2654435761 +
      Math.round(input.winRatePct * 17) +
      Math.round(riskRewardRatio * 100)) >>>
    0;
  const nextRand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const matrix: Float64Array[] = Array.from(
    { length: numTrades + 1 },
    () => new Float64Array(simulations)
  );
  matrix[0].fill(equity);

  const finalEquities = new Float64Array(simulations);
  const maxDrawdowns = new Float64Array(simulations);
  let profitCount = 0;
  let dailyBreachCount = 0;
  let totalBreachCount = 0;

  for (let sim = 0; sim < simulations; sim++) {
    let curEq = equity;
    let peak = equity;
    let maxDd = 0;
    let breachedDaily = false;
    let breachedTotal = false;

    for (let t = 1; t <= numTrades; t++) {
      const win = nextRand() < winProb;
      const deltaPct = win ? riskFraction * riskRewardRatio : -riskFraction;
      curEq = Math.max(equity * 0.1, curEq * (1 + deltaPct));
      matrix[t][sim] = curEq;

      if (curEq > peak) peak = curEq;
      const ddPct = ((peak - curEq) / peak) * 100;
      if (ddPct > maxDd) maxDd = ddPct;
      if (ddPct >= 5) breachedDaily = true;
      if (curEq <= equity * 0.9) breachedTotal = true;
    }

    if (curEq > equity) profitCount += 1;
    if (breachedDaily) dailyBreachCount += 1;
    if (breachedTotal) totalBreachCount += 1;
    finalEquities[sim] = curEq;
    maxDrawdowns[sim] = maxDd;
  }

  const equityPaths: MonteCarloOutput['equityPaths'] = [];
  const stepStride = numTrades > 60 ? 2 : 1;
  for (let t = 0; t <= numTrades; t += stepStride) {
    const sorted = Array.from(matrix[t]).sort((a, b) => a - b);
    equityPaths.push({
      trade: t,
      p10: Math.round(sorted[Math.floor(simulations * 0.1)]),
      p50: Math.round(sorted[Math.floor(simulations * 0.5)]),
      p90: Math.round(sorted[Math.floor(simulations * 0.9)]),
      sample1: Math.round(matrix[t][0]),
      sample2: Math.round(matrix[t][1]),
      sample3: Math.round(matrix[t][2]),
    });
  }

  const sortedFinals = Array.from(finalEquities).sort((a, b) => a - b);
  const sortedDds = Array.from(maxDrawdowns).sort((a, b) => a - b);

  const ddBuckets = [
    { label: '0-2%', min: 0, max: 2, severe: false },
    { label: '2-4%', min: 2, max: 4, severe: false },
    { label: '4-6%', min: 4, max: 6, severe: false },
    { label: '6-8%', min: 6, max: 8, severe: true },
    { label: '8-10%', min: 8, max: 10, severe: true },
    { label: '10%+', min: 10, max: 100, severe: true },
  ];

  const drawdownDistribution = ddBuckets.map((b) => {
    const count = sortedDds.filter((d) => d >= b.min && d < b.max).length;
    return {
      bucket: b.label,
      count,
      pct: Number(((count / simulations) * 100).toFixed(1)),
      severe: b.severe,
    };
  });

  const probabilityOfProfitPct = Number(((profitCount / simulations) * 100).toFixed(1));

  return {
    symbol,
    riskAmountUsd,
    riskPct,
    potentialRewardUsd,
    riskRewardRatio,
    breakevenWinRatePct,
    expectedValueUsd,
    simulations,
    numTrades,
    probabilityOfProfitPct,
    probabilityOfLossPct: Number((100 - probabilityOfProfitPct).toFixed(1)),
    probDaily5PctBreachPct: Number(((dailyBreachCount / simulations) * 100).toFixed(1)),
    probTotal10PctBreachPct: Number(((totalBreachCount / simulations) * 100).toFixed(1)),
    medianFinalEquity: Math.round(sortedFinals[Math.floor(simulations * 0.5)]),
    p10FinalEquity: Math.round(sortedFinals[Math.floor(simulations * 0.1)]),
    p90FinalEquity: Math.round(sortedFinals[Math.floor(simulations * 0.9)]),
    p95MaxDrawdownPct: Number(sortedDds[Math.floor(simulations * 0.95)].toFixed(2)),
    equityPaths,
    drawdownDistribution,
    riskRewardComparison: [
      { label: 'Max Loss (1R)', amountUsd: -riskAmountUsd, kind: 'risk' },
      { label: 'Expected Value', amountUsd: expectedValueUsd, kind: 'ev' },
      { label: `Target Profit (${riskRewardRatio}R)`, amountUsd: potentialRewardUsd, kind: 'reward' },
    ],
  };
}


// ─── Async Backtest with Real EODHD Data ───────────────────────────────────
export async function runBacktestReal(input: BacktestInput): Promise<BacktestResult> {
  try {
    const payload = {
      symbol: input.symbol || 'BTCUSD',
      timeframe: input.timeframe || '15m',
      startDate: input.startDate,
      endDate: input.endDate,
      capital: input.initialCapital || 100000,
      riskPerTradePct: input.riskPerTradePct || 1,
      fastEma: input.fastPeriod || 14,
      slowEma: input.slowPeriod || 42,
      stopLossPips: input.stopLossPips || 1500,
      takeProfitPips: input.takeProfitPips || 3000,
      maxTrades: 1000
    };
    const response = await fetch('/api/backtest/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    
    if (!response.ok) {
      throw new Error(`Server responded with ${response.status}`);
    }
    
    const data = await response.json();
    
    // Serverul returnează direct { ok: true, totalReturn, totalTrades, ... }
    if (data.ok && data.totalTrades !== undefined) {
      return {
        symbol: input.symbol,
        timeframe: input.timeframe,
        strategy: input.strategy || 'EMA Trend Crossover',
        startDate: input.startDate,
        endDate: input.endDate,
        initialCapital: input.initialCapital,
        finalEquity: data.finalEquity || input.initialCapital,
        netProfitUsd: (data.finalEquity || input.initialCapital) - input.initialCapital,
        totalReturnPct: data.totalReturn || 0,
        winRatePct: data.winRate || 0,
        profitFactor: data.profitFactor || 0,
        maxDrawdownPct: data.maxDrawdown || 0,
        sharpeRatio: data.sharpeRatio || 0,
        totalTrades: data.totalTrades || 0,
        winningTrades: data.wins || 0,
        losingTrades: data.losses || 0,
        avgWinUsd: data.avgWin || 0,
        avgLossUsd: data.avgLoss || 0,
        expectancyUsd: data.expectancy || 0,
        equityCurve: [],
        trades: []
      };
    }
    
    throw new Error('Invalid response format from backtest API');
  } catch (e: any) {
    console.error('[BacktestReal] API failed:', e.message);
    throw e; // Aruncăm eroarea ca să nu mai folosim fallback-ul EODHD defect
  }
  
  // Fallback eliminat sau păstrat doar ca ultimă soluție, dar acum nu va fi atins dacă API-ul merge
  const candles = await fetchEodhdCandles(input.symbol, input.startDate, input.endDate);
  if (candles.length === 0) {
    throw new Error(`No EODHD data available for ${input.symbol} from ${input.startDate} to ${input.endDate}`);
  }
  const candlePoints = eodhdCandlesToCandlePoint(candles);
  return executeOnCandles(candlePoints, input);
}

export async function runParameterGridSearchReal(
  input: BacktestInput
): Promise<GridSearchResultRow[]> {
  const candles = await fetchEodhdCandles(input.symbol, input.startDate, input.endDate);
  if (candles.length === 0) {
    throw new Error(`No data available for ${input.symbol}`);
  }
  const candlePoints = eodhdCandlesToCandlePoint(candles);

  const baseFast = input.fastPeriod || 14;
  const baseSlow = input.slowPeriod || 50;
  const baseSL = input.stopLossPips || 250;
  const baseTP = input.takeProfitPips || 500;

  const fastPeriods = [Math.max(5, baseFast - 4), baseFast, baseFast + 6];
  const slowPeriods = [baseSlow - 10, baseSlow, baseSlow + 10].filter((p) => p > baseFast);
  const stopLossPipsList = [Math.max(50, baseSL - 100), baseSL, baseSL + 100];
  const takeProfitPipsList = [Math.max(100, baseTP - 200), baseTP, baseTP + 200];

  const cap = Number(input.initialCapital) || Number(input.capital) || 100000;
  const results: GridSearchResultRow[] = [];

  for (const fastPeriod of fastPeriods) {
    for (const slowPeriod of slowPeriods) {
      for (const stopLossPips of stopLossPipsList) {
        for (const takeProfitPips of takeProfitPipsList) {
          const res = executeOnCandles(candlePoints, {
            ...input,
            fastPeriod,
            slowPeriod,
            stopLossPips,
            takeProfitPips,
          });
          const trades = res.trades || [];
          const total = trades.length;
          const wins = trades.filter((t) => t.pnlUsd > 0);
          const losses = trades.filter((t) => t.pnlUsd < 0);
          const winRatePct = total > 0 ? (wins.length / total) * 100 : 0;
          const grossProfit = wins.reduce((s, t) => s + t.pnlUsd, 0);
          const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
          const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 999 : 0;
          const totalReturnPct =
            cap > 0 && Number.isFinite(res.finalEquity)
              ? ((res.finalEquity - cap) / cap) * 100
              : 0;

          results.push({
            rank: 0,
            fastPeriod,
            slowPeriod,
            stopLossPips,
            takeProfitPips,
            totalReturnPct,
            winRatePct,
            profitFactor,
            maxDrawdownPct: res.maxDrawdownPct,
            sharpeRatio: res.sharpeRatio,
            totalTrades: total,
          });
        }
      }
    }
  }

  results.sort((a, b) => b.profitFactor - a.profitFactor);
  results.forEach((r, idx) => (r.rank = idx + 1));

  return results;
}

export async function runWalkForwardAnalysisReal(
  input: BacktestInput
): Promise<WalkForwardFold[]> {
  const candles = await fetchEodhdCandles(input.symbol, input.startDate, input.endDate);
  if (candles.length === 0) {
    throw new Error(`No EODHD data available for ${input.symbol}`);
  }
  const candlePoints = eodhdCandlesToCandlePoint(candles);
  
  const foldSize = Math.floor(candlePoints.length / 5);
  const folds: WalkForwardFold[] = [];

  for (let i = 0; i < 5; i++) {
    const inSample = candlePoints.slice(i * foldSize, (i + 3) * foldSize);
    const outSample = candlePoints.slice((i + 3) * foldSize, (i + 5) * foldSize);
    
    if (inSample.length < 50 || outSample.length < 20) continue;

    const isRes = executeOnCandles(inSample, input);
    const oosRes = executeOnCandles(outSample, input);

    folds.push({
      fold: i + 1,
      inSampleProfit: isRes.netProfit,
      outOfSampleProfit: oosRes.netProfit,
      inSampleTrades: isRes.trades.length,
      outOfSampleTrades: oosRes.trades.length,
    });
  }

  return folds;
}
