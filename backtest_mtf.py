#!/usr/bin/env python3
"""
MTF Backtesting Strategy
- Timeframes: 15m, 1H, 4H
- Alignment: 2/3 or 3/3 timeframes confirm trend
- Entry: at close of 15m candle when alignment confirmed
- SL: entry ± ATR(14) * 1.5
- TP1: entry ± ATR(14) * 1.5 (1:1 R:R)
- TP2: entry ± ATR(14) * 3.0 (1:2 R:R)
"""

import requests
import pandas as pd
import numpy as np
from datetime import datetime, timedelta
import json

# ═══════════════════════════════════════════════════════════
# 1. DOWNLOAD DATA FROM BINANCE
# ═══════════════════════════════════════════════════════════

def download_klines(symbol, interval, start_date, end_date):
    """Download klines from Binance with pagination"""
    base_url = "https://api.binance.com/api/v3/klines"
    all_data = []
    
    start_ms = int(start_date.timestamp() * 1000)
    end_ms = int(end_date.timestamp() * 1000)
    
    while start_ms < end_ms:
        params = {
            'symbol': symbol,
            'interval': interval,
            'startTime': start_ms,
            'endTime': end_ms,
            'limit': 1000
        }
        
        try:
            response = requests.get(base_url, params=params, timeout=10)
            response.raise_for_status()
            data = response.json()
            
            if not data:
                break
            
            all_data.extend(data)
            start_ms = data[-1][0] + 1  # Move to next candle
            
            print(f"  Downloaded {len(all_data)} candles for {interval}")
            
        except Exception as e:
            print(f"  Error downloading {interval}: {e}")
            break
    
    return all_data

def klines_to_df(klines):
    """Convert klines to DataFrame"""
    df = pd.DataFrame(klines, columns=[
        'timestamp', 'open', 'high', 'low', 'close', 'volume',
        'close_time', 'quote_volume', 'trades', 'taker_buy_base',
        'taker_buy_quote', 'ignore'
    ])
    
    df['timestamp'] = pd.to_datetime(df['timestamp'], unit='ms')
    for col in ['open', 'high', 'low', 'close', 'volume']:
        df[col] = df[col].astype(float)
    
    return df.set_index('timestamp')

# ═══════════════════════════════════════════════════════════
# 2. CALCULATE INDICATORS
# ═══════════════════════════════════════════════════════════

def calculate_indicators(df):
    """Calculate SMA20, EMA50, ATR14"""
    # SMA20
    df['sma20'] = df['close'].rolling(window=20).mean()
    
    # EMA50
    df['ema50'] = df['close'].ewm(span=50, adjust=False).mean()
    
    # ATR14
    high_low = df['high'] - df['low']
    high_close = (df['high'] - df['close'].shift()).abs()
    low_close = (df['low'] - df['close'].shift()).abs()
    tr = pd.concat([high_low, high_close, low_close], axis=1).max(axis=1)
    df['atr14'] = tr.rolling(window=14).mean()
    
    # Trend detection
    df['trend'] = 'mixed'
    df.loc[(df['close'] > df['sma20']) & (df['close'] > df['ema50']), 'trend'] = 'bullish'
    df.loc[(df['close'] < df['sma20']) & (df['close'] < df['ema50']), 'trend'] = 'bearish'
    
    return df

# ═══════════════════════════════════════════════════════════
# 3. BACKTESTING ENGINE
# ═══════════════════════════════════════════════════════════

def backtest_mtf(df_15m, df_1h, df_4h):
    """Run MTF backtest"""
    trades = []
    in_position = False
    entry_price = 0
    entry_time = None
    sl_price = 0
    tp1_price = 0
    tp2_price = 0
    direction = ''
    entry_atr = 0
    
    # Align dataframes on 15m timestamps
    df_15m = df_15m.dropna(subset=['sma20', 'ema50', 'atr14'])
    
    for i in range(100, len(df_15m)):  # Start after warmup
        current_time = df_15m.index[i]
        current_15m = df_15m.iloc[i]
        
        # Find corresponding 1H and 4H candles
        # Use the most recent candle that closed before current_time
        h1_candles = df_1h[df_1h.index <= current_time]
        h4_candles = df_4h[df_4h.index <= current_time]
        
        if len(h1_candles) == 0 or len(h4_candles) == 0:
            continue
        
        current_1h = h1_candles.iloc[-1]
        current_4h = h4_candles.iloc[-1]
        
        # Check if we have valid indicators
        if pd.isna(current_1h.get('trend')) or pd.isna(current_4h.get('trend')):
            continue
        
        # If in position, check for exit
        if in_position:
            exit_price = None
            exit_reason = ''
            
            if direction == 'long':
                if current_15m['low'] <= sl_price:
                    exit_price = sl_price
                    exit_reason = 'SL'
                elif current_15m['high'] >= tp2_price:
                    exit_price = tp2_price
                    exit_reason = 'TP2'
                elif current_15m['high'] >= tp1_price:
                    exit_price = tp1_price
                    exit_reason = 'TP1'
            else:  # short
                if current_15m['high'] >= sl_price:
                    exit_price = sl_price
                    exit_reason = 'SL'
                elif current_15m['low'] <= tp2_price:
                    exit_price = tp2_price
                    exit_reason = 'TP2'
                elif current_15m['low'] <= tp1_price:
                    exit_price = tp1_price
                    exit_reason = 'TP1'
            
            if exit_price:
                pnl = (exit_price - entry_price) if direction == 'long' else (entry_price - exit_price)
                pnl_pct = (pnl / entry_price) * 100
                
                trades.append({
                    'entry_time': entry_time,
                    'exit_time': current_time,
                    'direction': direction,
                    'entry_price': entry_price,
                    'exit_price': exit_price,
                    'pnl': pnl,
                    'pnl_pct': pnl_pct,
                    'exit_reason': exit_reason,
                    'alignment': 3 if (current_15m['trend'] == current_1h['trend'] == current_4h['trend']) else 2
                })
                
                in_position = False
        
        # If not in position, check for entry signal
        if not in_position:
            trend_15m = current_15m['trend']
            trend_1h = current_1h['trend']
            trend_4h = current_4h['trend']
            
            # Count aligned timeframes
            aligned = sum([
                trend_15m == trend_1h and trend_15m != 'mixed',
                trend_15m == trend_4h and trend_15m != 'mixed',
                trend_1h == trend_4h and trend_1h != 'mixed'
            ])
            
            # Entry condition: 2/3 or 3/3 aligned, and trend is clear
            if aligned >= 2 and trend_15m != 'mixed':
                # Calculate SL/TP
                atr = current_15m['atr14']
                entry_price = current_15m['close']
                entry_atr = atr
                
                if trend_15m == 'bullish':
                    direction = 'long'
                    sl_price = entry_price - (atr * 1.5)
                    tp1_price = entry_price + (atr * 1.5)
                    tp2_price = entry_price + (atr * 3.0)
                else:
                    direction = 'short'
                    sl_price = entry_price + (atr * 1.5)
                    tp1_price = entry_price - (atr * 1.5)
                    tp2_price = entry_price - (atr * 3.0)
                
                in_position = True
                entry_time = current_time
    
    return trades

# ═══════════════════════════════════════════════════════════
# 4. ANALYZE RESULTS
# ═══════════════════════════════════════════════════════════

def analyze_trades(trades):
    """Calculate performance metrics"""
    if not trades:
        return None
    
    df = pd.DataFrame(trades)
    
    total_trades = len(df)
    winning_trades = df[df['pnl'] > 0]
    losing_trades = df[df['pnl'] <= 0]
    
    win_rate = len(winning_trades) / total_trades * 100
    
    avg_win = winning_trades['pnl_pct'].mean() if len(winning_trades) > 0 else 0
    avg_loss = losing_trades['pnl_pct'].mean() if len(losing_trades) > 0 else 0
    
    profit_factor = abs(winning_trades['pnl'].sum() / losing_trades['pnl'].sum()) if len(losing_trades) > 0 and losing_trades['pnl'].sum() != 0 else 0
    
    total_pnl = df['pnl'].sum()
    total_pnl_pct = df['pnl_pct'].sum()
    
    # Max drawdown
    cumulative = df['pnl_pct'].cumsum()
    running_max = cumulative.cummax()
    drawdown = cumulative - running_max
    max_drawdown = drawdown.min()
    
    # Sharpe ratio (annualized, assuming 252 trading days, ~96 15m candles per day)
    returns = df['pnl_pct']
    sharpe = (returns.mean() / returns.std()) * np.sqrt(96 * 252) if returns.std() > 0 else 0
    
    # TP1 vs TP2 vs SL breakdown
    tp1_hits = len(df[df['exit_reason'] == 'TP1'])
    tp2_hits = len(df[df['exit_reason'] == 'TP2'])
    sl_hits = len(df[df['exit_reason'] == 'SL'])
    
    return {
        'total_trades': total_trades,
        'winning_trades': len(winning_trades),
        'losing_trades': len(losing_trades),
        'win_rate': win_rate,
        'avg_win_pct': avg_win,
        'avg_loss_pct': avg_loss,
        'profit_factor': profit_factor,
        'total_pnl_pct': total_pnl_pct,
        'max_drawdown_pct': max_drawdown,
        'sharpe_ratio': sharpe,
        'tp1_hits': tp1_hits,
        'tp2_hits': tp2_hits,
        'sl_hits': sl_hits,
    }

# ═══════════════════════════════════════════════════════════
# MAIN
# ═══════════════════════════════════════════════════════════

if __name__ == '__main__':
    print("\n" + "="*70)
    print("MTF BACKTESTING STRATEGY · BTC/USDT · 6 MONTHS")
    print("="*70)
    
    # Date range: 6 months ago to now
    end_date = datetime.utcnow()
    start_date = end_date - timedelta(days=180)
    
    print(f"\nPeriod: {start_date.strftime('%Y-%m-%d')} to {end_date.strftime('%Y-%m-%d')}")
    print(f"Symbol: BTCUSDT (Binance)")
    
    # Download data
    print("\n[1/4] Downloading historical data...")
    klines_15m = download_klines('BTCUSDT', '15m', start_date, end_date)
    klines_1h = download_klines('BTCUSDT', '1h', start_date, end_date)
    klines_4h = download_klines('BTCUSDT', '4h', start_date, end_date)
    
    # Convert to DataFrames
    print("\n[2/4] Processing data...")
    df_15m = klines_to_df(klines_15m)
    df_1h = klines_to_df(klines_1h)
    df_4h = klines_to_df(klines_4h)
    
    print(f"  15m candles: {len(df_15m)}")
    print(f"  1H candles: {len(df_1h)}")
    print(f"  4H candles: {len(df_4h)}")
    
    # Calculate indicators
    print("\n[3/4] Calculating indicators...")
    df_15m = calculate_indicators(df_15m)
    df_1h = calculate_indicators(df_1h)
    df_4h = calculate_indicators(df_4h)
    
    # Run backtest
    print("\n[4/4] Running backtest...")
    trades = backtest_mtf(df_15m, df_1h, df_4h)
    
    # Analyze results
    print("\n" + "="*70)
    print("BACKTEST RESULTS")
    print("="*70)
    
    metrics = analyze_trades(trades)
    
    if metrics:
        print(f"\n📊 PERFORMANCE METRICS:")
        print(f"  Total Trades:      {metrics['total_trades']}")
        print(f"  Winning Trades:    {metrics['winning_trades']}")
        print(f"  Losing Trades:     {metrics['losing_trades']}")
        print(f"  Win Rate:          {metrics['win_rate']:.2f}%")
        print(f"  Avg Win:           {metrics['avg_win_pct']:.2f}%")
        print(f"  Avg Loss:          {metrics['avg_loss_pct']:.2f}%")
        print(f"  Profit Factor:     {metrics['profit_factor']:.2f}")
        print(f"  Total P&L:         {metrics['total_pnl_pct']:.2f}%")
        print(f"  Max Drawdown:      {metrics['max_drawdown_pct']:.2f}%")
        print(f"  Sharpe Ratio:      {metrics['sharpe_ratio']:.2f}")
        
        print(f"\n🎯 EXIT BREAKDOWN:")
        print(f"  TP1 Hits (1:1):    {metrics['tp1_hits']} ({metrics['tp1_hits']/metrics['total_trades']*100:.1f}%)")
        print(f"  TP2 Hits (1:2):    {metrics['tp2_hits']} ({metrics['tp2_hits']/metrics['total_trades']*100:.1f}%)")
        print(f"  SL Hits:           {metrics['sl_hits']} ({metrics['sl_hits']/metrics['total_trades']*100:.1f}%)")
        
        # Save detailed trades to JSON
        with open('/tmp/backtest_trades.json', 'w') as f:
            json.dump(trades, f, indent=2, default=str)
        print(f"\n💾 Detailed trades saved to /tmp/backtest_trades.json")
    else:
        print("\n❌ No trades generated")
    
    print("\n" + "="*70)
