'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type {
  AccountTier,
  NavRoute,
  NotificationItem,
  OrderSubmitPayload,
  PendingOrder,
  Position,
  QuoteTick,
  Timeframe,
  TraderSettings,
} from '@/types/trading';
import {
  createInitialQuote,
  INITIAL_NOTIFICATIONS,
  INITIAL_TRADE_HISTORY,
} from '@/lib/market-engine';
import { calculatePositionPnl } from '@/lib/format';

interface TradingState {
  activeRoute: NavRoute;
  theme: 'dark' | 'light';
  timeframe: Timeframe;
  isStreaming: boolean;
  quote: QuoteTick;
  positions: Position[];
  pendingOrders: PendingOrder[];
  tradeHistory: Position[];
  notifications: NotificationItem[];
  accountBaseBalance: number;
  accountTier: AccountTier;
  leverage: number;
  settings: TraderSettings;

  setActiveRoute: (route: NavRoute) => void;
  setTheme: (theme: 'dark' | 'light') => void;
  toggleTheme: () => void;
  setTimeframe: (tf: Timeframe) => void;
  toggleStreaming: () => void;
  applyQuoteTick: (tick: QuoteTick) => void;
  placeOrder: (payload: OrderSubmitPayload) => { ok: boolean; message: string };
  updatePositionLevels: (positionId: string, stopLoss?: number, takeProfit?: number) => void;
  closePosition: (positionId: string) => void;
  cancelPendingOrder: (orderId: string) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  clearNotifications: () => void;
  setAccountTier: (tier: AccountTier) => void;
  updateSettings: (partial: Partial<TraderSettings>) => void;
  syncBrokerSnapshot: (snapshot: {
    balance?: number | null;
    leverage?: number | null;
    positions?: Position[];
    pendingOrders?: PendingOrder[];
  }) => void;
}

export const useTradingStore = create<TradingState>()(
  persist(
    (set, get) => ({

  activeRoute: 'overview',
  theme: 'dark',
  timeframe: '15m',
  isStreaming: true,
  quote: createInitialQuote(),
  positions: [],
  pendingOrders: [],
  tradeHistory: [], // MOCK ELIMINAT — istoric real gol
  notifications: INITIAL_NOTIFICATIONS,
  accountBaseBalance: 123685.4,
  accountTier: 'Institutional',
  leverage: 100,
  settings: {
    defaultLots: 0.5,
    maxRiskPercent: 2.0,
    confirmOrders: false,
    soundAlerts: true,
    wsUrl: 'wss://stream.example-crypto-feed.com/ws/btcusd',
    apiUrl: 'https://api.example-crypto-feed.com/v1',
  },

  setActiveRoute: (route) => set({ activeRoute: route }),

  setTheme: (theme) => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
    set({ theme });
  },

  toggleTheme: () => {
    const next = get().theme === 'dark' ? 'light' : 'dark';
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', next === 'dark');
    }
    set({ theme: next });
  },

  setTimeframe: (timeframe) => set({ timeframe }),

  toggleStreaming: () => set((state) => ({ isStreaming: !state.isStreaming })),

  applyQuoteTick: (tick) =>
    set((state) => {
      const updatedPositions = state.positions.map((pos) => ({
        ...pos,
        currentPrice: pos.side === 'BUY' ? tick.bid : tick.ask,
      }));
      return {
        quote: tick,
        positions: updatedPositions,
      };
    }),

  placeOrder: (payload) => {
    const { quote, leverage, accountBaseBalance } = get();
    if (payload.volumeLots <= 0 || payload.volumeLots > 50) {
      return { ok: false, message: 'Lot size must be between 0.01 and 50.00.' };
    }

    const execPrice =
      payload.type === 'MARKET'
        ? payload.side === 'BUY'
          ? quote.ask
          : quote.bid
        : payload.limitPrice ?? quote.mid;

    const requiredMargin = (execPrice * payload.volumeLots * 100) / leverage;
    if (requiredMargin > accountBaseBalance * 0.85) {
      return { ok: false, message: 'Insufficient free margin for this lot size.' };
    }

    const nowIso = new Date().toISOString();
    const shortTime = new Date().toISOString().slice(11, 16) + ' UTC';

    if (payload.type === 'MARKET') {
      const newPos: Position = {
        id: `POS-${Math.floor(10000 + Math.random() * 89999)}`,
        symbol: 'BTCUSD',
        side: payload.side,
        volumeLots: Number(payload.volumeLots.toFixed(2)),
        entryPrice: execPrice,
        currentPrice: payload.side === 'BUY' ? quote.bid : quote.ask,
        stopLoss: payload.stopLoss,
        takeProfit: payload.takeProfit,
        swap: 0,
        commission: Number((-payload.volumeLots * 7).toFixed(2)),
        openedAt: nowIso,
        status: 'OPEN',
      };

      const notif: NotificationItem = {
        id: `notif-${Date.now()}`,
        title: `${payload.side === 'BUY' ? 'Long' : 'Short'} Executed`,
        detail: `${payload.side} ${newPos.volumeLots.toFixed(2)} lots BTCUSD @ $${execPrice.toFixed(2)}`,
        category: 'execution',
        timestamp: shortTime,
        read: false,
      };

      set((state) => ({
        positions: [newPos, ...state.positions],
        notifications: [notif, ...state.notifications],
      }));

      return {
        ok: true,
        message: `Market ${payload.side} ${newPos.volumeLots.toFixed(2)} lots filled at $${execPrice.toFixed(2)}.`,
      };
    }

    const newPending: PendingOrder = {
      id: `ORD-${Math.floor(10000 + Math.random() * 89999)}`,
      symbol: 'BTCUSD',
      side: payload.side,
      type: payload.type,
      volumeLots: Number(payload.volumeLots.toFixed(2)),
      triggerPrice: execPrice,
      stopLoss: payload.stopLoss,
      takeProfit: payload.takeProfit,
      createdAt: nowIso,
    };

    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      title: `${payload.type} Order Placed`,
      detail: `${payload.side} ${newPending.volumeLots.toFixed(2)} lots @ $${execPrice.toFixed(2)}`,
      category: 'execution',
      timestamp: shortTime,
      read: false,
    };

    set((state) => ({
      pendingOrders: [newPending, ...state.pendingOrders],
      notifications: [notif, ...state.notifications],
    }));

    return {
      ok: true,
      message: `${payload.type} ${payload.side} order queued at $${execPrice.toFixed(2)}.`,
    };
  },

  closePosition: (positionId) =>
    set((state) => {
      const target = state.positions.find((p) => p.id === positionId);
      if (!target) return state;

      const grossPnl = calculatePositionPnl(
        target.side,
        target.entryPrice,
        target.currentPrice,
        target.volumeLots
      );
      const netRealized = Number((grossPnl + target.swap + target.commission).toFixed(2));
      const closedRecord: Position = {
        ...target,
        status: 'CLOSED',
        realizedPnl: netRealized,
        closedAt: new Date().toISOString(),
      };

      const notif: NotificationItem = {
        id: `notif-${Date.now()}`,
        title: `Position ${target.id} Closed`,
        detail: `Realized ${netRealized >= 0 ? '+' : '-'}$${Math.abs(netRealized).toFixed(2)} at $${target.currentPrice.toFixed(2)}`,
        category: 'execution',
        timestamp: new Date().toISOString().slice(11, 16) + ' UTC',
        read: false,
      };

      return {
        positions: state.positions.filter((p) => p.id !== positionId),
        tradeHistory: [closedRecord, ...state.tradeHistory],
        accountBaseBalance: Number((state.accountBaseBalance + netRealized).toFixed(2)),
        notifications: [notif, ...state.notifications],
      };
    }),

  updatePositionLevels: (positionId, stopLoss, takeProfit) =>
    set((state) => ({
      positions: state.positions.map((pos) =>
        pos.id === positionId ? { ...pos, stopLoss, takeProfit } : pos
      ),
    })),

  cancelPendingOrder: (orderId) =>
    set((state) => ({
      pendingOrders: state.pendingOrders.filter((o) => o.id !== orderId),
    })),

  markNotificationRead: (id) =>
    set((state) => ({
      notifications: state.notifications.map((n) =>
        n.id === id ? { ...n, read: true } : n
      ),
    })),

  markAllNotificationsRead: () =>
    set((state) => ({
      notifications: state.notifications.map((n) => ({ ...n, read: true })),
    })),

  clearNotifications: () => set({ notifications: [] }),

  setAccountTier: (tier) =>
    set({
      accountTier: tier,
      leverage: tier === 'Institutional' ? 100 : 50,
    }),

  updateSettings: (partial) =>
    set((state) => ({
      settings: { ...state.settings, ...partial },
    })),

  syncBrokerSnapshot: (snapshot) =>
    set((state) => ({
      accountBaseBalance:
        typeof snapshot.balance === 'number' && Number.isFinite(snapshot.balance)
          ? snapshot.balance
          : state.accountBaseBalance,
      leverage:
        typeof snapshot.leverage === 'number' && Number.isFinite(snapshot.leverage)
          ? snapshot.leverage
          : state.leverage,
      // positions și pendingOrders sunt simulate local — NU le suprascriem din snapshot
    })),
    }),
    {
      name: 'prop-payouts-btc-v2',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        positions: state.positions,
        pendingOrders: state.pendingOrders,
        tradeHistory: state.tradeHistory,
        notifications: state.notifications,
        accountBaseBalance: state.accountBaseBalance,
        leverage: state.leverage,
        accountTier: state.accountTier,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const cleanPositions = (state.positions || []).filter(
          (p) => p.symbol === 'BTCUSD' && p.entryPrice >= 10000
        );
        const cleanPending = (state.pendingOrders || []).filter(
          (o) => o.symbol === 'BTCUSD' && o.triggerPrice >= 10000
        );
        const cleanHistory = (state.tradeHistory || []).filter(
          (t) => t.symbol === 'BTCUSD' && t.entryPrice >= 10000
        );
        state.positions = cleanPositions;
        state.pendingOrders = cleanPending;
        state.tradeHistory =
          cleanHistory.length > 0 ? cleanHistory : INITIAL_TRADE_HISTORY;
        if (!state.quote || state.quote.symbol !== 'BTCUSD' || state.quote.mid < 10000) {
          state.quote = createInitialQuote();
        }
      },
    }
  )
);
