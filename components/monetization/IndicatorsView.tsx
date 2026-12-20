'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import {
  StripeProductCheckoutModal,
  type ProductCheckoutTarget,
} from '@/components/monetization/StripeProductCheckoutModal';
import type {
  IndicatorProduct,
  MonetizationOrderRecord,
} from '@/lib/monetizationCatalog';

interface CatalogResponse {
  indicators: IndicatorProduct[];
  orders: MonetizationOrderRecord[];
}

export function IndicatorsView() {
  const [indicators, setIndicators] = useState<IndicatorProduct[]>([]);
  const [orders, setOrders] = useState<MonetizationOrderRecord[]>([]);
  const [expandedCodeId, setExpandedCodeId] = useState<string | null>(null);
  const [checkoutTarget, setCheckoutTarget] =
    useState<ProductCheckoutTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/monetization/catalog');
      if (res.ok) {
        const json = (await res.json()) as CatalogResponse;
        setIndicators(json.indicators);
        setOrders(json.orders);
      }
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const indicatorOrders = orders.filter((o) => o.category === 'indicator');

  const downloadIndicatorBundle = (
    ind: IndicatorProduct,
    format: 'pine' | 'mq5',
    licenseKey: string
  ) => {
    const content =
      format === 'pine'
        ? `// License Key: ${licenseKey}\n// Brand: Sergiu Murgescu · PropPayouts BTC\n${ind.pineScriptSnippet}\n`
        : `//+------------------------------------------------------------------+\n//| ${ind.name} EA\n//| License: ${licenseKey}\n//| Sergiu Murgescu · PropPayouts BTC\n//+------------------------------------------------------------------+\ninput string LicenseKey = "${licenseKey}";\ninput double RiskPercent = 1.0;\nint OnInit() { return(INIT_SUCCEEDED); }\nvoid OnTick() { /* Institutional execution hooks */ }\n`;

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${ind.id}.${format}`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-[#1E2430] pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-[#B45309] dark:text-[#F7931A]">
            Sergiu Murgescu · PropPayouts BTC
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Premium Indicators &amp; Institutional Scripts
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Perpetual one-time licenses with lifetime algorithm updates for TradingView Pine Script v5 and MetaTrader 4/5 EAs.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          Perpetual License · Lifetime Updates Included
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {indicators.map((ind) => {
          const ownedOrder = indicatorOrders.find((o) => o.itemId === ind.id);
          const isCodeOpen = expandedCodeId === ind.id;

          return (
            <Card
              key={ind.id}
              title={ind.name}
              subtitle={`${ind.licenseType} · Updates Included`}
              action={
                <span className="font-mono text-lg font-bold tabular-nums text-[#D4AF37]">
                  ${ind.priceUsd}
                </span>
              }
            >
              <div className="space-y-4 text-xs">
                <p className="leading-relaxed text-slate-600 dark:text-slate-300">
                  {ind.tagline}
                </p>

                <div className="flex flex-wrap gap-2">
                  {ind.formats.map((fmt) => (
                    <span
                      key={fmt}
                      className="rounded-md border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#131822] px-2.5 py-1 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                    >
                      {fmt}
                    </span>
                  ))}
                </div>

                <ul className="space-y-2 text-slate-600 dark:text-slate-300">
                  {ind.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  onClick={() => setExpandedCodeId(isCodeOpen ? null : ind.id)}
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#D4AF37] hover:underline"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  {isCodeOpen ? 'Hide Pine Script Preview' : 'Preview Pine Script v5 Engine'}
                </button>

                {isCodeOpen && (
                  <pre className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#242934] bg-[#0B0E14] p-3 font-mono text-[11px] text-emerald-300">
                    {ind.pineScriptSnippet}
                  </pre>
                )}

                {ownedOrder ? (
                  <div className="space-y-2 pt-1">
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        <KeyRound className="h-3.5 w-3.5" />
                        Perpetual License Key Active
                      </div>
                      <div className="font-mono text-xs font-bold text-slate-900 dark:text-white select-all">
                        {ownedOrder.licenseKey}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        leftIcon={<Download className="h-3.5 w-3.5" />}
                        onClick={() =>
                          downloadIndicatorBundle(
                            ind,
                            'pine',
                            ownedOrder.licenseKey ?? 'SRG-IND-DEMO'
                          )
                        }
                      >
                        .pine Script
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        leftIcon={<Download className="h-3.5 w-3.5" />}
                        onClick={() =>
                          downloadIndicatorBundle(
                            ind,
                            'mq5',
                            ownedOrder.licenseKey ?? 'SRG-IND-DEMO'
                          )
                        }
                      >
                        MT5 .mq5 EA
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="primary"
                    className="w-full"
                    leftIcon={<Cpu className="h-3.5 w-3.5" />}
                    onClick={() =>
                      setCheckoutTarget({
                        category: 'indicator',
                        itemId: ind.id,
                        itemName: ind.name,
                        priceUsd: ind.priceUsd,
                        subtitle:
                          'Perpetual License · Pine Script v5 + MetaTrader EA · Updates Included',
                      })
                    }
                  >
                    Buy Perpetual License · ${ind.priceUsd}
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <StripeProductCheckoutModal
        target={checkoutTarget}
        onClose={() => setCheckoutTarget(null)}
        onPurchased={(result) => {
          const cat = result.catalog as CatalogResponse;
          if (cat?.indicators) setIndicators(cat.indicators);
          if (cat?.orders) setOrders(cat.orders);
          setNotice(
            `Activated ${result.order.itemName} · License Key: ${result.order.licenseKey}.`
          );
        }}
      />
    </div>
  );
}
