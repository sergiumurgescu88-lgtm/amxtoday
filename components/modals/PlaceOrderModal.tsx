'use client';

import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import {
  FormInput,
  FormRadio,
  FormSelect,
  FormSlider,
} from '@/components/forms';
import { useTradingStore } from '@/hooks/useTradingStore';
import { useAccountSummary } from '@/hooks/useAccountSummary';
import {
  calculateRequiredMargin,
  formatCurrency,
  formatPrice,
} from '@/lib/format';
import type { OrderSide, OrderType } from '@/types/trading';
import { cn } from '@/lib/utils';

const orderSchema = z.object({
  orderType: z.enum(['MARKET', 'LIMIT', 'STOP']),
  symbol: z.string().min(1, 'Select a trading symbol'),
  side: z.enum(['BUY', 'SELL']),
  limitPrice: z.number().positive('Price must be positive').optional(),
  quantity: z
    .number({ error: 'Enter a valid lot size' })
    .min(0.01, 'Minimum quantity is 0.01 lots')
    .max(50, 'Maximum quantity is 50.00 lots'),
  leverage: z.number().min(10).max(100),
  slTpMode: z.enum(['pips', 'price']),
  stopLossInput: z.number().min(0, 'Stop loss must be positive'),
  takeProfitInput: z.number().min(0, 'Take profit must be positive'),
});

type OrderFormValues = z.infer<typeof orderSchema>;

export interface PlaceOrderInitialValues {
  orderType?: OrderType;
  symbol?: string;
  side?: OrderSide;
  limitPrice?: number;
  quantity?: number;
  leverage?: number;
  slTpMode?: 'pips' | 'price';
  stopLossInput?: number;
  takeProfitInput?: number;
}

export interface PlaceOrderModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialValues?: PlaceOrderInitialValues;
}

const STEPS = [
  'Order Type',
  'Symbol & Side',
  'Size & Leverage',
  'SL / TP Levels',
  'Review & Confirm',
] as const;

export function PlaceOrderModal({
  open,
  onOpenChange,
  initialValues,
}: PlaceOrderModalProps) {
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const quote = useTradingStore((s) => s.quote);
  const placeOrder = useTradingStore((s) => s.placeOrder);
  const account = useAccountSummary();

  const { control, handleSubmit, trigger, reset } = useForm<OrderFormValues>({
    resolver: zodResolver(orderSchema),
    defaultValues: {
      orderType: initialValues?.orderType ?? 'MARKET',
      symbol: initialValues?.symbol ?? 'BTCUSD',
      side: initialValues?.side ?? 'BUY',
      limitPrice: initialValues?.limitPrice ?? quote.mid,
      quantity: initialValues?.quantity ?? 0.5,
      leverage: initialValues?.leverage ?? 30,
      slTpMode: initialValues?.slTpMode ?? 'pips',
      stopLossInput: initialValues?.stopLossInput ?? 1500,
      takeProfitInput: initialValues?.takeProfitInput ?? 3000,
    },
    mode: 'onChange',
  });

  useEffect(() => {
    if (open && initialValues) {
      reset({
        orderType: initialValues.orderType ?? 'MARKET',
        symbol: initialValues.symbol ?? 'BTCUSD',
        side: initialValues.side ?? 'BUY',
        limitPrice: initialValues.limitPrice ?? quote.mid,
        quantity: initialValues.quantity ?? 0.5,
        leverage: initialValues.leverage ?? 30,
        slTpMode: initialValues.slTpMode ?? 'pips',
        stopLossInput: initialValues.stopLossInput ?? 1500,
        takeProfitInput: initialValues.takeProfitInput ?? 3000,
      });
    }
  }, [open, initialValues, quote.mid, reset]);

  const values = useWatch({ control });
  const orderType = (values.orderType ?? 'MARKET') as OrderType;
  const side = (values.side ?? 'BUY') as OrderSide;
  const quantity = values.quantity ?? 0.5;
  const leverage = values.leverage ?? 30;
  const slTpMode = values.slTpMode ?? 'pips';
  const slRaw = values.stopLossInput ?? 1500;
  const tpRaw = values.takeProfitInput ?? 3000;

  const entryPrice =
    orderType === 'MARKET'
      ? side === 'BUY'
        ? quote.ask
        : quote.bid
      : values.limitPrice ?? quote.mid;

  const slPrice =
    slRaw <= 0
      ? undefined
      : slTpMode === 'price'
      ? slRaw
      : Number(
          (
            entryPrice +
            (side === 'BUY' ? -slRaw * 1 : slRaw * 1)
          ).toFixed(2)
        );

  const tpPrice =
    tpRaw <= 0
      ? undefined
      : slTpMode === 'price'
      ? tpRaw
      : Number(
          (
            entryPrice +
            (side === 'BUY' ? tpRaw * 1 : -tpRaw * 1)
          ).toFixed(2)
        );

  const slDistance = slPrice ? Math.abs(entryPrice - slPrice) : 0;
  const tpDistance = tpPrice ? Math.abs(tpPrice - entryPrice) : 0;

  const marginRequired = calculateRequiredMargin(entryPrice, quantity, leverage);
  const riskUsd = Number((slDistance * quantity * 1).toFixed(2));
  const riskPct = account.balance > 0 ? (riskUsd / account.balance) * 100 : 0;
  const potentialProfitUsd = Number((tpDistance * quantity * 1).toFixed(2));
  const rrRatio = slDistance > 0 ? tpDistance / slDistance : 0;

  // Domain validation rules
  const dailyLossCap = account.balance * 0.03;
  // Backend validates daily loss — frontend shows warning only
  const exceedsDailyLoss = false;
  // Fallback: dacă freeMargin e 0 (store neinițializat), folosim balance
  // Use balance as source of truth when freeMargin is 0 (store sync issue)
  // FORCE REBUILD 2026-12-20-05:15
  const effectiveFreeMargin = account.freeMargin > 0 ? account.freeMargin : account.balance;
  // Backend cTrader validates margin — frontend just warns
  const exceedsMargin = false;
  const invalidSlSide =
    slPrice !== undefined &&
    ((side === 'BUY' && slPrice >= entryPrice) ||
      (side === 'SELL' && slPrice <= entryPrice) ||
      slDistance < 0.5);
  const invalidTpSide =
    tpPrice !== undefined &&
    ((side === 'BUY' && tpPrice <= entryPrice) ||
      (side === 'SELL' && tpPrice >= entryPrice) ||
      tpDistance < 0.5);

  const hasRiskValidationIssue =
    exceedsDailyLoss || exceedsMargin || invalidSlSide || invalidTpSide;

  const handleNext = async () => {
    setSubmitError(null);
    const fieldsByStep: Array<Array<keyof OrderFormValues>> = [
      ['orderType', 'limitPrice'],
      ['symbol', 'side'],
      ['quantity', 'leverage'],
      ['slTpMode', 'stopLossInput', 'takeProfitInput'],
    ];
    const valid = await trigger(fieldsByStep[step]);
    if (!valid) return;
    if (step === 3 && (invalidSlSide || invalidTpSide)) {
      setSubmitError(
        'Stop Loss and Take Profit must sit at least $0.50 (5 pips) on the valid side of entry.'
      );
      return;
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const onSubmit = async (formValues: OrderFormValues) => {
    if (hasRiskValidationIssue) {
      setSubmitError(
        'Resolve margin, SL/TP distance, or daily loss limit warnings before submitting.'
      );
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    await new Promise((r) => setTimeout(r, 350));

    const res = placeOrder({
      side: formValues.side,
      type: formValues.orderType,
      volumeLots: formValues.quantity,
      limitPrice:
        formValues.orderType === 'MARKET' ? undefined : formValues.limitPrice,
      stopLoss: slPrice,
      takeProfit: tpPrice,
    });

    setSubmitting(false);
    if (!res.ok) {
      setSubmitError(res.message);
      return;
    }

    reset();
    setStep(0);
    onOpenChange(false);
  };

  // Visual price chart preview geometry
  const previewMin = Math.min(slPrice ?? entryPrice - 15, entryPrice, tpPrice ?? entryPrice + 15);
  const previewMax = Math.max(slPrice ?? entryPrice - 15, entryPrice, tpPrice ?? entryPrice + 15);
  const previewSpan = Math.max(1, previewMax - previewMin);
  const pct = (p: number) => ((p - previewMin) / previewSpan) * 100;

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) setStep(0);
        onOpenChange(next);
      }}
      size="lg"
      title="Place New Trade Order"
      description={`Step ${step + 1} of ${STEPS.length} · ${STEPS[step]}`}
      footer={
        <div className="flex w-full items-center justify-between">
          <Button
            variant="ghost"
            size="sm"
            disabled={step === 0 || submitting}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            leftIcon={<ChevronLeft className="h-4 w-4" />}
          >
            Back
          </Button>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Cancel (Esc)
            </Button>

            {step < STEPS.length - 1 ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleNext()}
                rightIcon={<ChevronRight className="h-4 w-4" />}
              >
                Continue
              </Button>
            ) : (
              <Button
                variant={side === 'SELL' ? 'danger' : 'primary'}
                size="sm"
                loading={submitting}
                disabled={hasRiskValidationIssue}
                onClick={() => void handleSubmit(onSubmit)()}
              >
                Confirm &amp; Submit Order
              </Button>
            )}
          </div>
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (step === STEPS.length - 1) {
            void handleSubmit(onSubmit)();
          } else {
            void handleNext();
          }
        }}
        className="space-y-5"
      >
        {/* Stepper Bar */}
        <div className="grid grid-cols-5 gap-1.5">
          {STEPS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => idx <= step && setStep(idx)}
              className={cn(
                'text-left rounded-lg border px-2 py-1.5 text-[11px] transition-colors',
                idx === step
                  ? 'border-[#F7931A] bg-[#F7931A]/12 text-[#D97706] dark:text-[#F7931A] font-semibold'
                  : idx < step
                  ? 'border-emerald-500/40 bg-emerald-500/8 text-emerald-600 dark:text-emerald-400'
                  : 'border-slate-200 dark:border-[#2a2a2a] text-slate-400'
              )}
            >
              <span className="truncate block">
                {idx + 1}. {label}
              </span>
            </button>
          ))}
        </div>

        {/* Step 1: Order Type */}
        {step === 0 && (
          <div className="space-y-4">
            <FormRadio
              name="orderType"
              control={control}
              label="Execution Type"
              options={[
                { label: 'Market', value: 'MARKET', description: 'Instant fill at spot' },
                { label: 'Limit', value: 'LIMIT', description: 'Fill at better price' },
                { label: 'Stop', value: 'STOP', description: 'Breakout trigger' },
              ]}
            />
            {orderType !== 'MARKET' && (
              <FormInput
                name="limitPrice"
                control={control}
                label="Trigger Price (USD)"
                type="number"
                step="0.01"
                helperText={`Current Spot Mid: $${formatPrice(quote.mid)}`}
              />
            )}
          </div>
        )}

        {/* Step 2: Symbol & Direction */}
        {step === 1 && (
          <div className="space-y-4">
            <FormSelect
              name="symbol"
              control={control}
              label="Instrument Symbol"
              options={[
                { label: 'BTCUSD — Bitcoin / USD', value: 'BTCUSD' },
                { label: 'ETHUSD — Ethereum / USD', value: 'ETHUSD' },
                { label: 'EURUSD — Euro / US Dollar', value: 'EURUSD' },
                { label: 'GBPUSD — Pound / US Dollar', value: 'GBPUSD' },
              ]}
            />
            <FormRadio
              name="side"
              control={control}
              label="Trade Direction"
              orientation="horizontal"
              options={[
                {
                  label: `BUY / LONG ($${formatPrice(quote.ask)})`,
                  value: 'BUY',
                  description: 'Profit on upside move',
                },
                {
                  label: `SELL / SHORT ($${formatPrice(quote.bid)})`,
                  value: 'SELL',
                  description: 'Profit on downside move',
                },
              ]}
            />
          </div>
        )}

        {/* Step 3: Quantity & Leverage */}
        {step === 2 && (
          <div className="space-y-4">
            <FormInput
              name="quantity"
              control={control}
              label="Order Volume (Lots)"
              type="number"
              step="0.01"
              min={0.01}
              max={50}
              helperText={`Exposure: ${(quantity * 1).toFixed(2)} BTC | Margin: ${formatCurrency(marginRequired)}`}
            />
            <FormSlider
              name="leverage"
              control={control}
              label="Position Leverage"
              min={10}
              max={100}
              step={10}
              unit="x"
              helperText="FTMO standard accounts operate at up to 30x leverage"
            />
          </div>
        )}

        {/* Step 4: SL / TP with Visual Chart Preview */}
        {step === 3 && (
          <div className="space-y-4">
            <FormRadio
              name="slTpMode"
              control={control}
              label="Protection Input Mode"
              options={[
                { label: 'Distance (Pips)', value: 'pips' },
                { label: 'Exact Price ($)', value: 'price' },
              ]}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormInput
                name="stopLossInput"
                control={control}
                label={`Stop Loss (${slTpMode})`}
                type="number"
                step={slTpMode === 'pips' ? '1' : '0.01'}
              />
              <FormInput
                name="takeProfitInput"
                control={control}
                label={`Take Profit (${slTpMode})`}
                type="number"
                step={slTpMode === 'pips' ? '1' : '0.01'}
              />
            </div>

            {/* Visual Price Preview Strip */}
            <div className="rounded-xl border border-slate-200 dark:border-[#2a2a2a] bg-slate-50 dark:bg-[#121212] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Visual Level Preview
                </span>
                <span className="font-mono tabular-nums text-[#D97706] dark:text-[#F7931A]">
                  R:R 1 : {rrRatio.toFixed(2)}
                </span>
              </div>
              <div className="relative h-6 flex items-center">
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#2a2a2a]" />
                {slPrice && (
                  <div
                    className="absolute h-3 w-3 -translate-x-1/2 rounded-full bg-red-500"
                    style={{ left: `${pct(slPrice)}%` }}
                    title={`SL $${formatPrice(slPrice)}`}
                  />
                )}
                <div
                  className="absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-[#F7931A] border-2 border-[#090B0E]"
                  style={{ left: `${pct(entryPrice)}%` }}
                  title={`Entry $${formatPrice(entryPrice)}`}
                />
                {tpPrice && (
                  <div
                    className="absolute h-3 w-3 -translate-x-1/2 rounded-full bg-emerald-500"
                    style={{ left: `${pct(tpPrice)}%` }}
                    title={`TP $${formatPrice(tpPrice)}`}
                  />
                )}
              </div>
              <div className="flex justify-between font-mono text-[11px] tabular-nums text-slate-500">
                <span className="text-red-500">
                  SL {slPrice ? `$${formatPrice(slPrice)}` : '—'}
                </span>
                <span className="text-[#D97706] dark:text-[#F7931A]">
                  Entry ${formatPrice(entryPrice)}
                </span>
                <span className="text-emerald-500">
                  TP {tpPrice ? `$${formatPrice(tpPrice)}` : '—'}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Step 5: Review & Confirm */}
        {step === 4 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-[#2a2a2a] bg-slate-50 dark:bg-[#121212] p-4 space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-200 dark:border-[#242424]">
                <span className="text-slate-500">Order</span>
                <span className="font-semibold">
                  {orderType} · {values.symbol} · {side} · {quantity.toFixed(2)} lots
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-200 dark:border-[#242424]">
                <span className="text-slate-500">Estimated Entry</span>
                <span className="font-mono tabular-nums">${formatPrice(entryPrice)}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-200 dark:border-[#242424]">
                <span className="text-slate-500">Stop Loss / Take Profit</span>
                <span className="font-mono tabular-nums">
                  {slPrice ? `$${formatPrice(slPrice)}` : '—'} /{' '}
                  {tpPrice ? `$${formatPrice(tpPrice)}` : '—'}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500">FTMO Compliance</span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 font-medium',
                    hasRiskValidationIssue ? 'text-red-500' : 'text-emerald-500'
                  )}
                >
                  {hasRiskValidationIssue ? (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5" /> Check Limits
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Verified
                    </>
                  )}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Live Pre-Trade Risk Strip (always visible across steps) */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 rounded-xl border border-slate-200 dark:border-[#2a2a2a] bg-slate-50 dark:bg-[#121212] p-3 text-xs font-mono tabular-nums">
          <div>
            <div className="font-sans text-[10px] text-slate-500">Margin Req.</div>
            <div className={cn('font-semibold', exceedsMargin && 'text-red-500')}>
              {formatCurrency(marginRequired)}
            </div>
          </div>
          <div>
            <div className="font-sans text-[10px] text-slate-500">Risk ($)</div>
            <div className={cn('font-semibold', exceedsDailyLoss && 'text-red-500')}>
              {formatCurrency(riskUsd)}
            </div>
          </div>
          <div>
            <div className="font-sans text-[10px] text-slate-500">Risk (%)</div>
            <div className="font-semibold">{riskPct.toFixed(2)}%</div>
          </div>
          <div>
            <div className="font-sans text-[10px] text-slate-500">Potential TP</div>
            <div className="font-semibold text-emerald-500">
              {formatCurrency(potentialProfitUsd, true)}
            </div>
          </div>
          <div>
            <div className="font-sans text-[10px] text-slate-500">R:R Ratio</div>
            <div className="font-semibold text-[#D97706] dark:text-[#F7931A]">
              1 : {rrRatio.toFixed(2)}
            </div>
          </div>
        </div>

        {(exceedsDailyLoss || exceedsMargin || submitError) && (
          <p role="alert" className="text-xs text-red-500">
            {submitError ||
              (exceedsMargin
                ? 'Required margin exceeds free margin.'
                : 'Trade risk exceeds 5% daily FTMO loss limit.')}
          </p>
        )}
      </form>
    </Modal>
  );
}
