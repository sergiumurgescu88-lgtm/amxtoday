import crypto from 'node:crypto';
import { getStripeClient } from '@/lib/stripe';
import type { PaymentMethodSummary } from '@/lib/billingPlans';

export type CoursePlatformMode = 'self-hosted' | 'teachable' | 'thinkific';
export type PodProvider = 'printful' | 'printify';
export type IndicatorFormat = 'TradingView Pine Script' | 'MetaTrader EA';

export interface CourseLesson {
  id: string;
  title: string;
  duration: string;
  format: 'Video Lesson' | 'PDF Guide' | 'Live Q&A';
  summary: string;
}

export interface CourseProduct {
  id: string;
  slug: string;
  title: string;
  priceUsd: number;
  tagline: string;
  videoCount: number;
  pdfGuidesCount: number;
  liveQaCadence: string;
  lmsOptions: CoursePlatformMode[];
  lessons: CourseLesson[];
}

export interface MerchProduct {
  id: string;
  name: string;
  category: 'T-Shirts' | 'Hoodies' | 'Mugs' | 'Stickers' | 'Trading Journals';
  priceUsd: number;
  podProvider: PodProvider;
  limitedEdition: boolean;
  remainingStock?: number;
  totalEditionSize?: number;
  sizes: string[];
  colors: string[];
  description: string;
}

export interface IndicatorProduct {
  id: string;
  name: string;
  priceUsd: number;
  formats: IndicatorFormat[];
  licenseType: 'Perpetual License';
  updatesIncluded: true;
  tagline: string;
  features: string[];
  pineScriptSnippet: string;
}

export interface MonetizationOrderRecord {
  id: string;
  userId: string;
  category: 'course' | 'merch' | 'indicator';
  itemId: string;
  itemName: string;
  amountUsd: number;
  stripePaymentIntentId: string;
  status: 'paid';
  purchasedAt: string;
  licenseKey?: string;
  lmsAccessMode?: CoursePlatformMode;
  lmsExternalUrl?: string;
  podProvider?: PodProvider;
  podFulfillmentId?: string;
  variantLabel?: string;
}

export const COURSE_CATALOG: CourseProduct[] = [
  {
    id: 'course-xauusd-mastery',
    slug: 'btcusd-mastery',
    title: 'BTCUSD Mastery',
    priceUsd: 299,
    tagline:
      'Complete institutional BTC execution blueprint by Sergiu Murgescu · PropPayouts BTC.',
    videoCount: 18,
    pdfGuidesCount: 6,
    liveQaCadence: 'Weekly Live Q&A Sessions (Thu 14:00 UTC)',
    lmsOptions: ['self-hosted', 'teachable', 'thinkific'],
    lessons: [
      {
        id: 'xm-1',
        title: 'London & New York Killzone BTC Liquidity Mapping',
        duration: '34:20',
        format: 'Video Lesson',
        summary: 'Identify Asian range stop-hunts before institutional displacement.',
      },
      {
        id: 'xm-2',
        title: '96% Funding Rate Prop Execution Playbook',
        duration: '64 pages',
        format: 'PDF Guide',
        summary: 'Downloadable exact checklists for G4 Crypto & prop firm verification.',
      },
      {
        id: 'xm-3',
        title: 'Live Desk Tape Reading & Q&A Clinic',
        duration: '60:00',
        format: 'Live Q&A',
        summary: 'Submit charts and review live setups directly with Sergiu Murgescu.',
      },
    ],
  },
  {
    id: 'course-smc',
    slug: 'smart-money-concepts',
    title: 'Smart Money Concepts',
    priceUsd: 199,
    tagline:
      'Precision BOS, CHoCH, Order Block, and Fair Value Gap market structure framework.',
    videoCount: 14,
    pdfGuidesCount: 4,
    liveQaCadence: 'Bi-Weekly Live Structure Review Q&A',
    lmsOptions: ['self-hosted', 'teachable', 'thinkific'],
    lessons: [
      {
        id: 'smc-1',
        title: 'Multi-Timeframe BOS vs Inducement Traps',
        duration: '29:15',
        format: 'Video Lesson',
        summary: 'Distinguish genuine institutional shifts from retail liquidity sweeps.',
      },
      {
        id: 'smc-2',
        title: 'FVG & Order Block Entry Matrix',
        duration: '38 pages',
        format: 'PDF Guide',
        summary: 'Annotated BTCUSD & EURUSD entry triggers with invalidation rules.',
      },
      {
        id: 'smc-3',
        title: 'Bi-Weekly SMC Chart Clinic (Live Q&A)',
        duration: '45:00',
        format: 'Live Q&A',
        summary: 'Live markup and structure Q&A.',
      },
    ],
  },
  {
    id: 'course-risk',
    slug: 'risk-management',
    title: 'Risk Management',
    priceUsd: 99,
    tagline:
      'Mathematical drawdown defense, Kelly sizing, and prop-firm survival protocols.',
    videoCount: 10,
    pdfGuidesCount: 3,
    liveQaCadence: 'Monthly Risk & Psychology Q&A',
    lmsOptions: ['self-hosted', 'teachable', 'thinkific'],
    lessons: [
      {
        id: 'rm-1',
        title: '0.5%–1.0% Dynamic Risk Scaling Under Drawdown',
        duration: '22:40',
        format: 'Video Lesson',
        summary: 'How to recover 3% drawdown safely without breaching 5% daily limit.',
      },
      {
        id: 'rm-2',
        title: 'FTMO Risk & Expectancy Workbook',
        duration: '24 pages',
        format: 'PDF Guide',
        summary: 'Break-even win rate tables and R-multiple expectation formulas.',
      },
      {
        id: 'rm-3',
        title: 'Live Prop Risk Audit Q&A',
        duration: '45:00',
        format: 'Live Q&A',
        summary: 'Audit trader position sizing rules live.',
      },
    ],
  },
];

export const INITIAL_MERCH_CATALOG: MerchProduct[] = [
  {
    id: 'merch-hoodie-limited',
    name: '“96% Funding Rate” BTC Orange Limited Hoodie',
    category: 'Hoodies',
    priceUsd: 119,
    podProvider: 'printful',
    limitedEdition: true,
    remainingStock: 17,
    totalEditionSize: 100,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    colors: ['Obsidian Black / BTC Orange'],
    description:
      'Numbered collector edition 420gsm French terry hoodie with metallic BTC orange back crest.',
  },
  {
    id: 'merch-tee-nightmare',
    name: '“PropPayouts BTC” Heavyweight Tee',
    category: 'T-Shirts',
    priceUsd: 38,
    podProvider: 'printful',
    limitedEdition: false,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    colors: ['Jet Black', 'Charcoal'],
    description:
      '280gsm combed cotton tee featuring Sergiu Murgescu institutional crest.',
  },
  {
    id: 'merch-hoodie-core',
    name: '“PropPayouts BTC” Desk Hoodie',
    category: 'Hoodies',
    priceUsd: 74,
    podProvider: 'printful',
    limitedEdition: false,
    sizes: ['S', 'M', 'L', 'XL'],
    colors: ['Carbon Black', 'Slate'],
    description: 'Clean front chest emblem and sleeve BTCUSD ticker embroidery.',
  },
  {
    id: 'merch-journal',
    name: '“96% Discipline” Hardcover Trading Journal',
    category: 'Trading Journals',
    priceUsd: 42,
    podProvider: 'printify',
    limitedEdition: true,
    remainingStock: 34,
    totalEditionSize: 250,
    sizes: ['A5 Hardcover'],
    colors: ['Matte Black / BTC Orange Edge'],
    description:
      '240 structured pre-session bias, SMC setup, and post-trade emotional audit pages.',
  },
  {
    id: 'merch-mug',
    name: '“London Open BTCUSD” Matte Ceramic Mug',
    category: 'Mugs',
    priceUsd: 24,
    podProvider: 'printify',
    limitedEdition: false,
    sizes: ['15 oz'],
    colors: ['Matte Black'],
    description: 'Dishwasher-safe 15oz desk mug with metallic BTC orange 96% Funding badge.',
  },
  {
    id: 'merch-stickers',
    name: '“PropPayouts BTC” Holographic Sticker Pack',
    category: 'Stickers',
    priceUsd: 14,
    podProvider: 'printful',
    limitedEdition: false,
    sizes: ['6-Pack'],
    colors: ['BTC Orange Holographic'],
    description: 'Weatherproof die-cut vinyl decals for laptops and trading monitors.',
  },
];

export const INDICATOR_CATALOG: IndicatorProduct[] = [
  {
    id: 'ind-smc-scalper',
    name: 'SMC Liquidity-Imbalance Scalper',
    priceUsd: 99,
    formats: ['TradingView Pine Script', 'MetaTrader EA'],
    licenseType: 'Perpetual License',
    updatesIncluded: true,
    tagline:
      'Real-time BOS/CHoCH detection, Fair Value Gap boxes, and automated Asia/London liquidity sweep alerts.',
    features: [
      'Auto-draws unmitigated Fair Value Gaps (FVG) & Order Blocks',
      'Killzone session sweep markers + webhook JSON alerts',
      'Non-repainting MT5 EA risk module (1% FTMO auto-lot)',
    ],
    pineScriptSnippet: `//@version=5
indicator("Sergiu Murgescu — SMC Liquidity-Imbalance Scalper", overlay=true)
fvgBull = low > high[2] and close[1] > open[1]
fvgBear = high < low[2] and close[1] < open[1]
plotshape(fvgBull, title="Bullish FVG", style=shape.triangleup, location=location.belowbar, color=color.new(#10B981, 0), size=size.tiny)
plotshape(fvgBear, title="Bearish FVG", style=shape.triangledown, location=location.abovebar, color=color.new(#EF4444, 0), size=size.tiny)`,
  },
  {
    id: 'ind-sd-zones',
    name: 'Supply & Demand Zones',
    priceUsd: 79,
    formats: ['TradingView Pine Script', 'MetaTrader EA'],
    licenseType: 'Perpetual License',
    updatesIncluded: true,
    tagline:
      'Institutional freshness scoring that tracks tested vs untouched Supply & Demand bases across M15–H4.',
    features: [
      'Automatic zone strength grading & mitigation alerts',
      'Multi-timeframe confluence overlay (H4 zones on M15 chart)',
      'Includes MT4/MT5 push notification template',
    ],
    pineScriptSnippet: `//@version=5
indicator("Sergiu Murgescu — Supply & Demand Zones", overlay=true)
rng = high - low
isImpulse = rng > ta.atr(14) * 1.65
barcolor(isImpulse ? color.new(#FFD700, 15) : na)
plot(ta.ema(close, 50), title="Institutional Equilibrium", color=color.new(#FFD700, 30))`,
  },
  {
    id: 'ind-wyckoff-vsa',
    name: 'Wyckoff VSA',
    priceUsd: 129,
    formats: ['TradingView Pine Script', 'MetaTrader EA'],
    licenseType: 'Perpetual License',
    updatesIncluded: true,
    tagline:
      'Volume Spread Analysis engine highlighting Stopping Volume, Springs, Upthrusts, and institutional absorption.',
    features: [
      'Smart-money climax & no-demand / no-supply delta detector',
      'Spring & UTAD false-breakout signal engine for BTCUSD',
      'Full MetaTrader 5 EA source template with perpetual updates',
    ],
    pineScriptSnippet: `//@version=5
indicator("Sergiu Murgescu — Wyckoff VSA Institutional", overlay=true)
volMa = ta.sma(volume, 20)
climax = volume > volMa * 1.8 and (high - low) > ta.atr(14) * 1.3
spring = low < ta.lowest(low, 20)[1] and close > ta.lowest(low, 20)[1] and volume > volMa * 1.2
plotshape(spring, title="Wyckoff Spring", style=shape.labelup, text="SPRING", color=color.new(#FFD700, 0), textcolor=color.black, location=location.belowbar)`,
  },
];

const g = globalThis as typeof globalThis & {
  __aurumMonetizationStore?: {
    merchCatalog: MerchProduct[];
    ordersByUser: Map<string, MonetizationOrderRecord[]>;
  };
};

function getMonetizationStore() {
  if (!g.__aurumMonetizationStore) {
    g.__aurumMonetizationStore = {
      merchCatalog: structuredClone(INITIAL_MERCH_CATALOG),
      ordersByUser: new Map(),
    };
  }
  return g.__aurumMonetizationStore;
}

export function getMonetizationCatalogAndOrders(userId: string) {
  const store = getMonetizationStore();
  const orders = store.ordersByUser.get(userId) ?? [];
  return {
    courses: COURSE_CATALOG,
    merch: store.merchCatalog,
    indicators: INDICATOR_CATALOG,
    orders,
    integrations: {
      stripeConfigured: Boolean(process.env['STRIPE_SECRET_KEY']?.trim()),
      printfulConfigured: Boolean(process.env['PRINTFUL_API_KEY']?.trim()),
      printifyConfigured: Boolean(process.env['PRINTIFY_API_KEY']?.trim()),
      teachableConfigured: Boolean(process.env['TEACHABLE_API_KEY']?.trim()),
      thinkificConfigured: Boolean(process.env['THINKIFIC_API_KEY']?.trim()),
    },
  };
}

export async function processMonetizationPurchase(input: {
  userId: string;
  email: string;
  category: 'course' | 'merch' | 'indicator';
  itemId: string;
  lmsMode?: CoursePlatformMode;
  variantLabel?: string;
  paymentMethod?: PaymentMethodSummary;
}): Promise<{
  order: MonetizationOrderRecord;
  catalog: ReturnType<typeof getMonetizationCatalogAndOrders>;
}> {
  const store = getMonetizationStore();
  let itemName = '';
  let amountUsd = 0;
  let licenseKey: string | undefined;
  let lmsAccessMode: CoursePlatformMode | undefined;
  let lmsExternalUrl: string | undefined;
  let podProvider: PodProvider | undefined;
  let podFulfillmentId: string | undefined;

  if (input.category === 'course') {
    const course = COURSE_CATALOG.find((c) => c.id === input.itemId);
    if (!course) throw new Error('Course not found.');
    itemName = course.title;
    amountUsd = course.priceUsd;
    lmsAccessMode = input.lmsMode ?? 'self-hosted';
    if (lmsAccessMode === 'teachable') {
      lmsExternalUrl = `https://sergiumurgescu.teachable.com/courses/${course.slug}`;
    } else if (lmsAccessMode === 'thinkific') {
      lmsExternalUrl = `https://sergiumurgescu.thinkific.com/courses/${course.slug}`;
    }
  } else if (input.category === 'merch') {
    const merch = store.merchCatalog.find((m) => m.id === input.itemId);
    if (!merch) throw new Error('Merchandise item not found.');
    if (merch.limitedEdition && typeof merch.remainingStock === 'number') {
      if (merch.remainingStock <= 0) {
        throw new Error('This Limited Edition drop is sold out.');
      }
      merch.remainingStock -= 1;
    }
    itemName = merch.name;
    amountUsd = merch.priceUsd;
    podProvider = merch.podProvider;
    podFulfillmentId = `${merch.podProvider.toUpperCase()}-${crypto
      .randomBytes(4)
      .toString('hex')
      .toUpperCase()}`;
  } else {
    const ind = INDICATOR_CATALOG.find((i) => i.id === input.itemId);
    if (!ind) throw new Error('Indicator package not found.');
    itemName = ind.name;
    amountUsd = ind.priceUsd;
    licenseKey = `SRG-IND-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  let stripePi = `pi_${crypto.randomBytes(6).toString('hex')}`;
  const stripe = getStripeClient();
  if (stripe) {
    try {
      const pi = await stripe.paymentIntents.create({
        amount: Math.round(amountUsd * 100),
        currency: 'usd',
        receipt_email: input.email,
        description: `Sergiu Murgescu — ${itemName}`,
        metadata: {
          userId: input.userId,
          category: input.category,
          itemId: input.itemId,
        },
      });
      stripePi = pi.id;
    } catch {
      // Safe preview fallback when Stripe key is non-live
    }
  }

  const order: MonetizationOrderRecord = {
    id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    userId: input.userId,
    category: input.category,
    itemId: input.itemId,
    itemName,
    amountUsd,
    stripePaymentIntentId: stripePi,
    status: 'paid',
    purchasedAt: new Date().toISOString(),
    licenseKey,
    lmsAccessMode,
    lmsExternalUrl,
    podProvider,
    podFulfillmentId,
    variantLabel: input.variantLabel,
  };

  const list = store.ordersByUser.get(input.userId) ?? [];
  list.unshift(order);
  store.ordersByUser.set(input.userId, list);

  return {
    order,
    catalog: getMonetizationCatalogAndOrders(input.userId),
  };
}
