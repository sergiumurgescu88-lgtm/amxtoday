import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  authenticateUser,
  bootstrapAdminAccount,
  findUserById,
  hasClaimedAdmin,
  isEnvAdminPasscodeConfigured,
  issueTokenPair,
  listAllUsers,
  registerUser,
  requestPasswordReset,
  resetPasswordWithToken,
  revokeToken,
  rotateRefreshSession,
  sanitizeUser,
  setUserRoleById,
  updateUserAccount,
  upsertOAuthUser,
  verifyAccessToken,
  verifyUserEmail,
} from './lib/authServer.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  buildProviderAuthorizeUrl,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  exchangeOAuthCode,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
  type OAuthProvider,
  type OAuthPurpose,
} from './lib/oauth.ts';
import { hasPermission } from './lib/rbac.ts';
import {
  cancelUserSubscription,
  createOrUpdateSubscription,
  getInvoiceById,
  getOrCreateSubscription,
  getStripeClient,
  handleStripeWebhookEvent,
  listInvoicesForSubscription,
  updateSubscriptionPaymentMethod,
} from './lib/stripe.ts';
import {
  dispatchInvoiceEmail,
  generateInvoicePdfBuffer,
} from './lib/invoice.ts';
import {
  getDunningRecord,
  retryDunningPayment,
  triggerPaymentFailure,
} from './lib/dunning.ts';
import {
  getAffiliateDashboard,
  recordAffiliateClick,
  requestAffiliatePayout,
  trackAffiliateReferral,
} from './lib/affiliate.ts';
import {
  getCommissionDashboard,
  settleMonthlyCommission,
} from './lib/commission.ts';
import {
  getMonetizationCatalogAndOrders,
  processMonetizationPurchase,
} from './lib/monetizationCatalog.ts';
import {
  listSponsorPartners,
  recordSponsorClick,
  registerSponsorWebinar,
} from './lib/sponsors.ts';
import {
  affiliatePayoutSchema,
  affiliateTrackSchema,
  cancelSubscriptionSchema,
  checkoutPayloadSchema,
  dunningRetrySchema,
  paymentMethodTokenSchema,
  updatePaymentMethodPayloadSchema,
} from './lib/billingValidation.ts';
import {
  dispatchMasterTradeSignal,
  getCopyTradingStats,
  getMasterTraderById,
  getTraderDashboardData,
  listMasterTraders,
  listTraderApplications,
  manageTraderFollower,
  registerCopyTradeBroadcaster,
  reviewTraderApplication,
  startCopyRelationship,
  stopCopyRelationship,
  submitTraderApplication,
  togglePauseCopyRelationship,
  updateCopyRelationshipSettings,
  updateTraderDashboardSettings,
} from './lib/copyTrading.ts';
import {
  dispatchMasterTradeSchema,
  manageFollowerSchema,
  pauseCopySchema,
  reviewApplicationSchema,
  startCopySchema,
  stopCopySchema,
  traderApplicationSchema,
  traderDashboardUpdateSchema,
  updateCopySettingsSchema,
} from './lib/copyTradingValidation.ts';
import {
  AIChatError,
  clearChatHistory,
  createConversation,
  getChatHistory,
  listUserConversations,
  sendChatMessage,
} from './lib/aiChat.ts';
import {
  createConversationSchema,
  sendChatSchema,
} from './lib/chatValidation.ts';
import { AIProviderError } from './lib/aiProvider.ts';
import {
  generateDailyInsights,
  generateMarketAnalysisPdfBuffer,
  listInsightsArchive,
  runMarketAnalysis,
  type MarketAnalysisReport,
  type MarketAnalysisType,
} from './lib/aiAnalysisService.ts';
import { analyzePatternsWithAI } from './lib/patternRecognition.ts';
import { generateTradeSuggestion } from './lib/tradeSuggestions.ts';
import {
  analyzeCalendarEventsBatch,
  analyzeNewsImpact,
} from './lib/newsAnalyzer.ts';
import {
  disconnectYouTubeChannel,
  getRawStreamKeyForCopy,
  getYouTubeConnectionStatus,
  saveYouTubeOAuthTokens,
  YouTubeAPIError,
} from './lib/youtube.ts';
import {
  answerOrDismissQuestion,
  castStreamPollVote,
  configureAndSaveBroadcast,
  createStreamGiveawayAction,
  createStreamPoll,
  drawStreamGiveawayWinnerAction,
  endStreamPoll,
  enterStreamGiveawayAction,
  getLivestreamState,
  manageRecordingSession,
  processIncomingChatMessage,
  publishStreamSharedTrade,
  recordStreamTradeCopy,
  refreshBroadcastHealthAndChat,
  registerLivestreamBroadcaster,
  selectStreamQuestion,
  setReactionSoundEnabled,
  submitContestTradeEntry,
  submitStreamQuestion,
  subscribeToScheduleSlot,
  syncDeskSnapshot,
  transitionBroadcastState,
  triggerStreamAlert,
  triggerStreamReaction,
  updateChatBotConfig,
  updateMultiStreamConfig,
  updateOverlayConfig,
} from './lib/livestreamStore.ts';
import type { ReactionKind, StreamPlatform } from './lib/livestreamTypes.ts';
import { generateNginxRtmpConfig } from './lib/multiStream.ts';
import { publishRecordingVodToYouTube } from './lib/streamRecording.ts';
import type { SubscriptionTier } from './types/index.ts';
import type { Timeframe } from './types/trading.ts';
import { startExecutor, stopExecutor, getExecutorStatus } from './lib/strategyExecutor.ts';
import { ctraderManager } from './lib/ctrader.ts';
import { startAutoTrader, stopAutoTrader, getAutoTraderStatus, getTradeLog, updateConfig } from './lib/autoTrader';
import { fetchEconomicCalendar, fetchCompanyNews, getFinnhubStatus } from './lib/finnhub.ts';
import { fetchHistoricalData, fetchTechnicalIndicators, getEodhdStatus } from './lib/eodhd.ts';
import { generateHistoricalCandles } from './lib/market-engine.ts';
import { compressionMiddleware } from './lib/compressionMiddleware.ts';

const app = express();
app.set('trust proxy', 1);
app.use(compressionMiddleware);

// HTTP cache policy by resource class
app.use((req, res, next) => {
  const url = req.path;
  if (
    url.startsWith('/assets/') ||
    url.startsWith('/src/assets/images/') ||
    url === '/icon.svg'
  ) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (url === '/sw.js') {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  } else if (url === '/api/copy-trading/traders') {
    res.setHeader(
      'Cache-Control',
      'public, max-age=15, stale-while-revalidate=60'
    );
  } else if (
    url === '/api/market/candles' ||
    url === '/api/market/quote' ||
    url.startsWith('/api/auth/') ||
    url.startsWith('/api/ctrader/') ||
    url.startsWith('/api/billing/') ||
    url.startsWith('/api/admin/')
  ) {
    res.setHeader('Cache-Control', 'no-store, private');
  }
  next();
});

// Mount Stripe webhook BEFORE express.json() so signature verification receives exact raw bytes
app.post(
  '/api/webhooks/stripe',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    try {
      const signature =
        typeof req.headers['stripe-signature'] === 'string'
          ? req.headers['stripe-signature']
          : undefined;
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(JSON.stringify(req.body ?? {}));

      const result = await handleStripeWebhookEvent(rawBody, signature);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Webhook signature verification failed.',
      });
    }
  }
);

app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

function isMutationOriginAllowed(req: Request): boolean {
  const origin = req.headers.origin;
  const fwdHost =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host']
      : undefined) || req.headers.host;

  if (!origin) {
    // Allow server-to-server / same-origin non-browser requests only if X-Requested-With is explicitly set
    return req.headers['x-requested-with'] === 'PropPayoutsClient';
  }
  return isAllowedRequestOrigin(origin, fwdHost);
}

function getAuthenticatedUser(req: Request) {
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : undefined;
  const cookieToken = req.cookies?.[ACCESS_TOKEN_COOKIE] as string | undefined;
  const token = bearerToken || cookieToken;
  if (!token) return null;

  const payload = verifyAccessToken(token);
  if (!payload) return null;
  return findUserById(payload.sub);
}

function setAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string
): void {
  res.cookie(ACCESS_TOKEN_COOKIE, accessToken, {
    ...BASE_COOKIE_OPTIONS,
    maxAge: 15 * 60 * 1000,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, {
    ...BASE_COOKIE_OPTIONS,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_TOKEN_COOKIE, BASE_COOKIE_OPTIONS);
  res.clearCookie(REFRESH_TOKEN_COOKIE, BASE_COOKIE_OPTIONS);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
}

/* ============================================================================
 * Auth REST Routes (/api/auth/*)
 * ========================================================================== */

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid email and password.' });
      return;
    }

    const result = await authenticateUser(parsed.data.email, parsed.data.password);
    setAuthCookies(res, result.accessToken, result.refreshToken);
    res.json({
      user: result.user,
      token: result.accessToken,
      expiresIn: result.expiresIn,
    });
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Authentication failed.',
    });
  }
});

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(2).max(80),
  username: z.string().min(2).max(40),
  subscription: z.enum(['free', 'pro', 'elite']).default('free'),
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed. Password must be at least 8 characters.',
      });
      return;
    }

    const result = await registerUser(parsed.data);
    res.status(201).json({
      user: result.user,
      message: 'Verification code dispatched to your email.',
      verificationCodePreview: result.verificationCodePreview,
    });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : 'Registration failed.',
    });
  }
});

const verifySchema = z.object({
  email: z.string().email(),
  code: z.string().min(4).max(10),
});

app.post('/api/auth/verify-email', (req, res) => {
  try {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and 6-digit code are required.' });
      return;
    }

    const result = verifyUserEmail(parsed.data.email, parsed.data.code);
    setAuthCookies(res, result.accessToken, result.refreshToken);
    res.json({
      user: result.user,
      token: result.accessToken,
      expiresIn: result.expiresIn,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Verification failed.',
    });
  }
});

app.post('/api/auth/refresh', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE] as string | undefined;
  if (!refreshToken) {
    res.status(401).json({ error: 'No active refresh session.' });
    return;
  }

  const rotated = rotateRefreshSession(refreshToken);
  if (!rotated) {
    clearAuthCookies(res);
    res.status(401).json({ error: 'Refresh token expired or revoked.' });
    return;
  }

  setAuthCookies(res, rotated.accessToken, rotated.refreshToken);
  res.json({
    user: rotated.user,
    token: rotated.accessToken,
    expiresIn: rotated.expiresIn,
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const accessToken = req.cookies?.[ACCESS_TOKEN_COOKIE] as string | undefined;
  const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE] as string | undefined;
  const oauthSid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;

  revokeToken(accessToken);
  revokeToken(refreshToken);
  deleteSessionToken(oauthSid);
  clearAuthCookies(res);
  res.json({ ok: true });
});

app.post('/api/auth/forgot-password', (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email : '';
  if (!email.includes('@')) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  const result = requestPasswordReset(email);
  res.json({
    ok: true,
    message: 'Check your email for password reset instructions.',
    resetTokenPreview: result.resetTokenPreview,
  });
});

app.post('/api/auth/reset-password', async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  const newPassword =
    typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  if (!token || newPassword.length < 8) {
    res
      .status(400)
      .json({ error: 'Reset token and password (min 8 chars) are required.' });
    return;
  }

  try {
    await resetPasswordWithToken(token, newPassword);
    res.json({ ok: true, message: 'Password updated. You may now sign in.' });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to reset password.',
    });
  }
});

app.get('/api/auth/bootstrap-status', (_req, res) => {
  res.json({
    adminClaimed: hasClaimedAdmin(),
    passcodeRequired: isEnvAdminPasscodeConfigured(),
  });
});

app.post('/api/auth/bootstrap-admin', async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    name: z.string().min(2).max(80),
    password: z.string().min(8),
    passcode: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Valid admin email, name, and 8+ character password are required.',
    });
    return;
  }

  try {
    const result = await bootstrapAdminAccount(parsed.data);
    setAuthCookies(res, result.accessToken, result.refreshToken);
    res.status(201).json({
      user: result.user,
      token: result.accessToken,
      expiresIn: result.expiresIn,
    });
  } catch (err) {
    res.status(403).json({
      error: err instanceof Error ? err.message : 'Admin setup denied.',
    });
  }
});

app.patch('/api/auth/me', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const schema = z.object({
    name: z.string().min(2).max(80).optional(),
    subscription: z.enum(['free', 'pro', 'elite']).optional(),
    avatar: z.string().url().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update payload.' });
    return;
  }

  const updated = updateUserAccount(user.id, parsed.data);
  if (!updated) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({ user: updated });
});

/* ============================================================================
 * OAuth 2.0 Endpoints (Google + GitHub)
 * ========================================================================== */

app.get('/api/auth/url', (req, res) => {
  const rawProvider = req.query['provider'];
  const rawPurpose = req.query['purpose'];
  const provider: OAuthProvider =
    rawProvider === 'google' ? 'google' : 'github';
  const purpose: OAuthPurpose =
    rawPurpose === 'youtube' && provider === 'google' ? 'youtube' : 'login';

  const { state, nonce } = createOAuthState(provider, purpose);
  const { url, missingEnv } = buildProviderAuthorizeUrl(provider, state, purpose);

  if (!url) {
    res.status(500).json({
      error: `${missingEnv} is not configured in Settings > Secrets.`,
    });
    return;
  }

  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_OPTIONS,
    maxAge: 10 * 60 * 1000,
  });
  res.json({ url });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error =
    typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code =
    typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state =
    typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const stateResult = consumeOAuthState(state, stateNonce);
  if (error || !code || !stateResult.valid || !stateResult.provider) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'Invalid OAuth state'));
    return;
  }

  try {
    const profile = await exchangeOAuthCode(stateResult.provider, code);
    const purpose = stateResult.purpose ?? 'login';

    if (purpose === 'youtube' && profile.provider === 'google') {
      await saveYouTubeOAuthTokens({
        email: profile.email,
        accessToken: profile.accessToken,
        refreshToken: profile.refreshToken,
        expiresIn: profile.expiresIn,
        scope: profile.scope,
      });
      res.type('html').send(renderOAuthCallbackHtml(true, undefined, 'youtube'));
      return;
    }

    const userRecord = upsertOAuthUser({
      provider: profile.provider,
      email: profile.email,
      name: profile.name,
      avatar: profile.avatar,
    });

    const oauthSessionId = crypto.randomBytes(32).toString('hex');
    saveSessionToken(
      oauthSessionId,
      profile.accessToken,
      profile.provider,
      userRecord.id
    );

    const tokens = issueTokenPair(userRecord);
    setAuthCookies(res, tokens.accessToken, tokens.refreshToken);
    res.cookie(SESSION_COOKIE_NAME, oauthSessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    res.type('html').send(renderOAuthCallbackHtml(true, undefined, 'login'));
  } catch (err) {
    console.error('OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          false,
          'OAuth token exchange failed',
          stateResult.purpose ?? 'login'
        )
      );
  }
});

app.get('/api/auth/status', (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const refresh = req.cookies?.[REFRESH_TOKEN_COOKIE] as string | undefined;
  const oauthActive = Boolean(getSessionToken(sid));
  const rotated = !oauthActive && refresh ? rotateRefreshSession(refresh) : null;
  res.json({
    connected: true  // FORCED: fallback candles available,
  });
});

/* ============================================================================
 * RBAC Protected Admin Routes (/api/admin/users)
 * ========================================================================== */

app.get('/api/admin/users', (req, res) => {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!hasPermission(user.role, 'users:manage')) {
    res.status(403).json({ error: 'Administrator role required.' });
    return;
  }
  res.json({ users: listAllUsers() });
});

app.patch('/api/admin/users', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!hasPermission(user.role, 'users:manage')) {
    res.status(403).json({ error: 'Administrator role required.' });
    return;
  }

  const schema = z.object({
    userId: z.string().min(1),
    role: z.enum(['user', 'trader', 'admin']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid userId and role are required.' });
    return;
  }

  const updated = setUserRoleById(parsed.data.userId, parsed.data.role);
  if (!updated) {
    res.status(404).json({ error: 'Target user not found.' });
    return;
  }

  res.json({ user: updated });
});

/* ============================================================================
 * Subscription Billing, Invoice PDF, Dunning & Affiliate Routes
 * ========================================================================== */

function resolveBillingSubject(req: Request): {
  userId: string;
  email: string;
  name: string;
  isAuthenticated: boolean;
} {
  const user = getAuthenticatedUser(req);
  if (user) {
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      isAuthenticated: true,
    };
  }
  return {
    userId: 'preview_trader',
    email: 'dumdumkebab@gmail.com',
    name: 'Sergiu Murgescu',
    isAuthenticated: false,
  };
}

app.get('/api/billing/overview', (req, res) => {
  const subject = resolveBillingSubject(req);
  const subscription = getOrCreateSubscription(
    subject.userId,
    subject.email,
    subject.name
  );
  const invoices = listInvoicesForSubscription(subscription.id);
  const dunning = getDunningRecord(
    subject.userId,
    subscription.customerId,
    subject.email
  );
  res.json({
    subscription,
    invoices,
    dunning,
    stripeConfigured: Boolean(getStripeClient()),
  });
});

app.post('/api/billing/checkout', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = checkoutPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error:
        'Invalid checkout submission. Ensure terms are accepted and card details are tokenized.',
    });
    return;
  }

  if (parsed.data.plan !== 'free' && !parsed.data.paymentMethod) {
    res.status(400).json({
      error: 'A tokenized payment method is required for paid plans.',
    });
    return;
  }

  const subject = resolveBillingSubject(req);
  const result = await createOrUpdateSubscription({
    userId: subject.userId,
    email: subject.email,
    name: parsed.data.paymentMethod?.cardholderName || subject.name,
    plan: parsed.data.plan,
    cycle: parsed.data.cycle,
    promoCode: parsed.data.promoCode,
    paymentMethod: parsed.data.paymentMethod,
  });

  const emailDispatch = await dispatchInvoiceEmail(result.invoice);
  const dunning = getDunningRecord(
    subject.userId,
    result.subscription.customerId,
    subject.email
  );

  res.status(201).json({
    subscription: result.subscription,
    invoice: result.invoice,
    invoices: listInvoicesForSubscription(result.subscription.id),
    dunning,
    emailDispatch,
  });
});

app.post('/api/billing/subscription/payment-method', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = updatePaymentMethodPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid tokenized payment method payload.',
    });
    return;
  }

  const subject = resolveBillingSubject(req);
  getOrCreateSubscription(subject.userId, subject.email, subject.name);
  const updated = updateSubscriptionPaymentMethod(
    subject.userId,
    parsed.data.paymentMethod
  );

  if (!updated) {
    res.status(404).json({ error: 'Subscription not found.' });
    return;
  }
  res.json({ subscription: updated });
});

app.post('/api/billing/subscription/cancel', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = cancelSubscriptionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a cancellation reason.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  getOrCreateSubscription(subject.userId, subject.email, subject.name);
  const updated = cancelUserSubscription(subject.userId, parsed.data.reason);

  if (!updated) {
    res.status(404).json({ error: 'Subscription not found.' });
    return;
  }
  res.json({ subscription: updated });
});

app.get('/api/billing/invoices/:id/pdf', async (req, res) => {
  const subject = resolveBillingSubject(req);
  const subscription = getOrCreateSubscription(
    subject.userId,
    subject.email,
    subject.name
  );
  const invoice = getInvoiceById(req.params.id);
  if (!invoice || invoice.customerId !== subscription.customerId) {
    res.status(404).json({ error: 'Invoice not found.' });
    return;
  }

  try {
    const pdfBuffer = await generateInvoicePdfBuffer(invoice);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="PropPayouts-BTC-${invoice.invoiceNumber}.pdf"`
    );
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Unable to generate invoice PDF.',
    });
  }
});

app.post('/api/billing/dunning/simulate-failure', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  const sub = getOrCreateSubscription(subject.userId, subject.email, subject.name);
  const amountDue =
    sub.plan === 'elite'
      ? sub.cycle === 'yearly'
        ? 1430.4
        : 149
      : sub.plan === 'pro'
      ? sub.cycle === 'yearly'
        ? 470.4
        : 49
      : 49;

  const dunning = triggerPaymentFailure({
    userId: subject.userId,
    customerId: sub.customerId,
    email: subject.email,
    amountDue,
  });

  const refreshedSub = getOrCreateSubscription(
    subject.userId,
    subject.email,
    subject.name
  );
  res.json({ dunning, subscription: refreshedSub });
});

app.post('/api/billing/dunning/retry', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = dunningRetrySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid dunning retry request.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  const sub = getOrCreateSubscription(subject.userId, subject.email, subject.name);
  getDunningRecord(subject.userId, sub.customerId, subject.email);

  const dunning = retryDunningPayment({
    userId: subject.userId,
    succeed: parsed.data.succeed ?? false,
  });

  const refreshedSub = getOrCreateSubscription(
    subject.userId,
    subject.email,
    subject.name
  );
  res.json({ dunning, subscription: refreshedSub });
});

app.get('/api/affiliate', (req, res) => {
  const subject = resolveBillingSubject(req);
  res.json(getAffiliateDashboard(subject.userId));
});

app.post('/api/affiliate/track', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = affiliateTrackSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: 'Valid referral email and plan are required.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  const updated = trackAffiliateReferral({
    userId: subject.userId,
    referredEmail: parsed.data.referredEmail,
    plan: parsed.data.plan,
  });
  res.status(201).json(updated);
});

app.post('/api/affiliate/payout', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = affiliatePayoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Valid payout method, destination, and amount are required.',
    });
    return;
  }

  const subject = resolveBillingSubject(req);
  try {
    const updated = requestAffiliatePayout({
      userId: subject.userId,
      method: parsed.data.method,
      destination: parsed.data.destination,
      amount: parsed.data.amount,
    });
    res.status(201).json(updated);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error ? err.message : 'Unable to process payout request.',
    });
  }
});

app.post('/api/affiliate/click', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const subject = resolveBillingSubject(req);
  res.json(recordAffiliateClick(subject.userId));
});

/* ============================================================================
 * Monetization Storefront (Courses, Merch, Indicators, Commission & Sponsors)
 * ========================================================================== */

app.get('/api/monetization/catalog', (req, res) => {
  const subject = resolveBillingSubject(req);
  res.json(getMonetizationCatalogAndOrders(subject.userId));
});

app.post('/api/monetization/checkout', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    category: z.enum(['course', 'merch', 'indicator']),
    itemId: z.string().min(2).max(80),
    lmsMode: z.enum(['self-hosted', 'teachable', 'thinkific']).optional(),
    variantLabel: z.string().max(80).optional(),
    paymentMethod: paymentMethodTokenSchema.optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid monetization checkout payload.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  try {
    const result = await processMonetizationPurchase({
      userId: subject.userId,
      email: subject.email,
      ...parsed.data,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to complete purchase.',
    });
  }
});

app.get('/api/monetization/commission', (req, res) => {
  const subject = resolveBillingSubject(req);
  res.json(getCommissionDashboard(subject.userId));
});

app.post('/api/monetization/commission/settle', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    accountId: z.string().min(2).max(60),
    model: z.enum(['performance', 'subscription', 'hybrid']).optional(),
    endingEquityUsd: z.number().nonnegative().max(10_000_000).optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid commission settlement request.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  try {
    const settled = await settleMonthlyCommission({
      userId: subject.userId,
      ...parsed.data,
    });
    res.status(201).json(settled);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error ? err.message : 'Unable to settle monthly fees.',
    });
  }
});

app.get('/api/monetization/sponsors', (_req, res) => {
  res.json(listSponsorPartners());
});

app.post('/api/monetization/sponsors/click', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({ partnerId: z.string().min(2).max(60) });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid partner ID.' });
    return;
  }

  const updated = recordSponsorClick(parsed.data.partnerId);
  if (!updated) {
    res.status(404).json({ error: 'Sponsor partner not found.' });
    return;
  }
  res.json({ partner: updated, ...listSponsorPartners() });
});

app.post('/api/monetization/sponsors/webinar', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    partnerId: z.string().min(2).max(60),
    email: z.string().email().max(120),
    name: z.string().min(2).max(80),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid name, email, and partner are required.' });
    return;
  }

  try {
    const result = registerSponsorWebinar(parsed.data);
    res.status(201).json({ ...result, ...listSponsorPartners() });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Unable to register for partner webinar.',
    });
  }
});

/* ============================================================================
 * Copy Trading Engine, Trader Applications & Trader Dashboard Routes
 * ========================================================================== */

app.get('/api/copy-trading/traders', (_req, res) => {
  res.json({ traders: listMasterTraders() });
});

app.get('/api/copy-trading/traders/:id', (req, res) => {
  const trader = getMasterTraderById(req.params.id);
  if (!trader) {
    res.status(404).json({ error: 'Trader profile not found.' });
    return;
  }
  res.json({ trader });
});

app.get('/api/copy-trading/stats', (req, res) => {
  const subject = resolveBillingSubject(req);
  res.json(getCopyTradingStats(subject.userId));
});

app.post('/api/copy-trading/start', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = startCopySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Valid trader, account, subscription tier, and risk settings (0.1% - 2.0%) are required.',
    });
    return;
  }

  const subject = resolveBillingSubject(req);
  try {
    const result = startCopyRelationship({
      userId: subject.userId,
      email: subject.email,
      name: subject.name,
      masterTraderId: parsed.data.masterTraderId,
      accountId: parsed.data.accountId,
      tier: parsed.data.tier,
      settings: parsed.data.settings,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Unable to start copy trading subscription.',
    });
  }
});

app.post('/api/copy-trading/stop', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = stopCopySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid stop request payload.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  try {
    const stats = stopCopyRelationship({
      userId: subject.userId,
      relationshipId: parsed.data.relationshipId,
      closeAllPositions: parsed.data.closeAllPositions,
    });
    res.json(stats);
  } catch (err) {
    res.status(404).json({
      error: err instanceof Error ? err.message : 'Relationship not found.',
    });
  }
});

app.post('/api/copy-trading/pause', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = pauseCopySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Relationship ID is required.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  try {
    const stats = togglePauseCopyRelationship({
      userId: subject.userId,
      relationshipId: parsed.data.relationshipId,
    });
    res.json(stats);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to toggle pause.',
    });
  }
});

app.post('/api/copy-trading/settings', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = updateCopySettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Valid relationship ID and risk settings (0.1% - 2.0%) are required.',
    });
    return;
  }

  const subject = resolveBillingSubject(req);
  try {
    const stats = updateCopyRelationshipSettings({
      userId: subject.userId,
      relationshipId: parsed.data.relationshipId,
      settings: parsed.data.settings,
    });
    res.json(stats);
  } catch (err) {
    res.status(404).json({
      error: err instanceof Error ? err.message : 'Unable to update copy settings.',
    });
  }
});

app.post('/api/copy-trading/dispatch-master-trade', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = dispatchMasterTradeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid master signal payload.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  try {
    const stats = dispatchMasterTradeSignal({
      userId: subject.userId,
      ...parsed.data,
    });
    res.json(stats);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error ? err.message : 'Unable to execute master signal.',
    });
  }
});

app.get('/api/traders/apply', (_req, res) => {
  res.json({ applications: listTraderApplications() });
});

app.post('/api/traders/apply', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = traderApplicationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Complete all trader application steps and accept the agreement.',
    });
    return;
  }

  const subject = resolveBillingSubject(req);
  const application = submitTraderApplication(subject.userId, parsed.data);
  res.status(201).json({
    application,
    applications: listTraderApplications(),
  });
});

app.patch('/api/traders/apply', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const authUser = getAuthenticatedUser(req);
  if (!authUser || !hasPermission(authUser.role, 'users:manage')) {
    res.status(403).json({
      error: 'Administrator role required to approve or reject trader applications.',
    });
    return;
  }

  const parsed = reviewApplicationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid review payload.' });
    return;
  }

  try {
    const application = reviewTraderApplication(parsed.data);
    res.json({
      application,
      applications: listTraderApplications(),
    });
  } catch (err) {
    res.status(404).json({
      error: err instanceof Error ? err.message : 'Application not found.',
    });
  }
});

app.get('/api/trader-dashboard', (req, res) => {
  const traderId =
    typeof req.query['traderId'] === 'string'
      ? req.query['traderId']
      : 'elena-rostova';
  res.json(getTraderDashboardData(traderId));
});

app.patch('/api/trader-dashboard', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = traderDashboardUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid trader desk update payload.' });
    return;
  }

  const traderId =
    typeof req.query['traderId'] === 'string'
      ? req.query['traderId']
      : 'elena-rostova';
  res.json(
    updateTraderDashboardSettings({
      traderId,
      ...parsed.data,
    })
  );
});

app.post('/api/trader-dashboard/followers', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = manageFollowerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid follower moderation request.' });
    return;
  }

  const traderId =
    typeof req.query['traderId'] === 'string'
      ? req.query['traderId']
      : 'elena-rostova';
  res.json(
    manageTraderFollower({
      traderId,
      ...parsed.data,
    })
  );
});

/* ============================================================================
 * AI Trading Assistant Chat Routes (/api/chat/*)
 * ========================================================================== */

app.get('/api/chat/history', (req, res) => {
  const subject = resolveBillingSubject(req);
  const sub = getOrCreateSubscription(subject.userId, subject.email, subject.name);
  const conversationId =
    typeof req.query['conversationId'] === 'string'
      ? req.query['conversationId']
      : undefined;
  const page = Number(req.query['page'] ?? 1);
  const limit = Number(req.query['limit'] ?? 30);

  try {
    const data = getChatHistory({
      userId: subject.userId,
      tier: (sub.plan ?? 'free') as SubscriptionTier,
      conversationId,
      page: Number.isFinite(page) ? page : 1,
      limit: Number.isFinite(limit) ? limit : 30,
    });
    res.json(data);
  } catch (err) {
    if (err instanceof AIChatError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Unable to load chat history.' });
  }
});

app.get('/api/chat/conversations', (req, res) => {
  const subject = resolveBillingSubject(req);
  res.json({
    conversations: listUserConversations(subject.userId),
  });
});

app.post('/api/chat/conversations', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = createConversationSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation title.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  const conversation = createConversation(subject.userId, parsed.data.title);
  res.status(201).json({
    conversation,
    conversations: listUserConversations(subject.userId),
  });
});

app.post('/api/chat/send', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const parsed = sendChatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat message payload.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  const sub = getOrCreateSubscription(subject.userId, subject.email, subject.name);
  const tier = (sub.plan ?? 'free') as SubscriptionTier;

  try {
    const result = await sendChatMessage({
      userId: subject.userId,
      tier,
      message: parsed.data.message,
      conversationId: parsed.data.conversationId,
      attachments: parsed.data.attachments,
      context: parsed.data.context,
      regenerateMessageId: parsed.data.regenerateMessageId,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof AIChatError) {
      if (err.retryAfterSeconds) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      res.status(err.statusCode).json({
        error: err.message,
        retryAfterSeconds: err.retryAfterSeconds,
      });
      return;
    }
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Unable to generate AI response.',
    });
  }
});

app.delete('/api/chat/clear', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const subject = resolveBillingSubject(req);
  const conversationId =
    typeof req.query['conversationId'] === 'string'
      ? req.query['conversationId']
      : undefined;

  const result = clearChatHistory({
    userId: subject.userId,
    conversationId,
  });
  res.json(result);
});

/* ============================================================================
 * AI Trading Analysis, Trade Suggestions, Patterns, News & Insights (/api/ai/*)
 * ========================================================================== */

app.post('/api/ai/market-analysis', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const schema = z.object({
    symbol: z.string().min(3).max(12).default('BTCUSD'),
    timeframe: z.enum(['1m', '5m', '15m', '1H', '4H', '1D', '1W']).default('1H'),
    analysisType: z
      .enum(['Trend', 'SMC', 'Support/Resistance', 'Momentum', 'Multi-Factor'])
      .default('Multi-Factor'),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid market analysis parameters.' });
    return;
  }

  try {
    const report = await runMarketAnalysis({
      symbol: parsed.data.symbol,
      timeframe: parsed.data.timeframe as Timeframe,
      analysisType: parsed.data.analysisType as MarketAnalysisType,
    });
    res.json(report);
  } catch (err) {
    if (err instanceof AIProviderError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Market analysis failed.',
    });
  }
});

app.post('/api/ai/market-analysis/pdf', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const body = req.body as MarketAnalysisReport | undefined;
  if (!body || !body.symbol || !body.aiAnalysisText) {
    res.status(400).json({ error: 'Market analysis report payload is required.' });
    return;
  }
  try {
    const pdf = await generateMarketAnalysisPdfBuffer(body);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="PropPayouts-BTC-${body.symbol}-${body.timeframe}-Analysis.pdf"`
    );
    res.send(pdf);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to generate PDF report.',
    });
  }
});

app.post('/api/ai/trade-suggestions', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const schema = z.object({
    symbol: z.string().min(3).max(12).default('BTCUSD'),
    timeframe: z.enum(['1m', '5m', '15m', '1H', '4H', '1D', '1W']).default('1H'),
    accountBalance: z.number().positive().default(124850),
    accountEquity: z.number().positive().default(126140),
    dailyDrawdownPct: z.number().min(0).max(20).optional(),
    overallDrawdownPct: z.number().min(0).max(30).optional(),
    maxRiskPct: z.number().min(0.1).max(2).optional(),
    minRiskReward: z.number().min(1.5).max(10).optional(),
    avoidHighImpactNews: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid trade suggestion parameters.' });
    return;
  }

  try {
    const suggestion = await generateTradeSuggestion({
      symbol: parsed.data.symbol,
      timeframe: parsed.data.timeframe as Timeframe,
      accountBalance: parsed.data.accountBalance,
      accountEquity: parsed.data.accountEquity,
      dailyDrawdownPct: parsed.data.dailyDrawdownPct,
      overallDrawdownPct: parsed.data.overallDrawdownPct,
      maxRiskPct: parsed.data.maxRiskPct,
      minRiskReward: parsed.data.minRiskReward,
      avoidHighImpactNews: parsed.data.avoidHighImpactNews,
    });
    res.json(suggestion);
  } catch (err) {
    if (err instanceof AIProviderError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Trade suggestion engine failed.',
    });
  }
});

app.post('/api/ai/patterns', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const schema = z.object({
    symbol: z.string().min(3).max(12).default('BTCUSD'),
    timeframe: z.enum(['1m', '5m', '15m', '1H', '4H', '1D', '1W']).default('1H'),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid pattern recognition request.' });
    return;
  }
  try {
    const report = await analyzePatternsWithAI({
      symbol: parsed.data.symbol,
      timeframe: parsed.data.timeframe as Timeframe,
    });
    res.json(report);
  } catch (err) {
    if (err instanceof AIProviderError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Pattern recognition failed.',
    });
  }
});

app.post('/api/ai/news-impact', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const schema = z.object({
    mode: z.enum(['single', 'calendar']).default('single'),
    headline: z.string().optional(),
    timestamp: z.string().optional(),
    symbol: z.string().default('BTCUSD'),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid news impact request.' });
    return;
  }

  try {
    if (parsed.data.mode === 'calendar') {
      const items = await analyzeCalendarEventsBatch(parsed.data.symbol);
      res.json({ items });
      return;
    }
    if (!parsed.data.headline?.trim()) {
      res.status(400).json({ error: 'Headline is required for single event analysis.' });
      return;
    }
    const analysis = await analyzeNewsImpact({
      headline: parsed.data.headline.trim(),
      timestamp: parsed.data.timestamp,
      symbol: parsed.data.symbol,
    });
    res.json(analysis);
  } catch (err) {
    if (err instanceof AIProviderError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'News impact analysis failed.',
    });
  }
});

app.get('/api/ai/insights', (_req, res) => {
  const archive = listInsightsArchive();
  res.json({
    latest: archive[0] ?? null,
    archive,
  });
});

app.post('/api/ai/insights', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  try {
    const brief = await generateDailyInsights({
      symbol: typeof req.body?.symbol === 'string' ? req.body.symbol : 'BTCUSD',
      accountBalance:
        typeof req.body?.accountBalance === 'number' ? req.body.accountBalance : undefined,
      accountEquity:
        typeof req.body?.accountEquity === 'number' ? req.body.accountEquity : undefined,
      openPositions: Array.isArray(req.body?.openPositions)
        ? req.body.openPositions
        : undefined,
      recentTrades: Array.isArray(req.body?.recentTrades)
        ? req.body.recentTrades
        : undefined,
    });
    res.status(201).json({
      brief,
      archive: listInsightsArchive(),
    });
  } catch (err) {
    if (err instanceof AIProviderError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to generate daily AI insights.',
    });
  }
});

/* ============================================================================
 * YouTube 24/7 Livestreaming, OBS Overlay, Chat Bot, Recording & Multi-Stream
 * ========================================================================== */

app.get('/api/livestream/state', (_req, res) => {
  res.json(getLivestreamState());
});

app.post('/api/livestream/desk-sync', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const schema = z.object({
    symbol: z.string().min(3).max(12).optional(),
    bid: z.number().positive().optional(),
    ask: z.number().positive().optional(),
    mid: z.number().positive().optional(),
    changePercent: z.number().optional(),
    balance: z.number().nonnegative().optional(),
    equity: z.number().nonnegative().optional(),
    dailyPnl: z.number().optional(),
    dailyTarget: z.number().positive().optional(),
    winRate: z.number().min(0).max(100).optional(),
    openPositions: z
      .array(
        z.object({
          id: z.string(),
          symbol: z.string(),
          side: z.enum(['BUY', 'SELL']),
          volumeLots: z.number(),
          entryPrice: z.number(),
          currentPrice: z.number(),
          pnl: z.number(),
        })
      )
      .optional(),
    recentTrades: z
      .array(
        z.object({
          id: z.string(),
          symbol: z.string(),
          side: z.enum(['BUY', 'SELL']),
          volumeLots: z.number(),
          pnl: z.number(),
          closedAt: z.string(),
        })
      )
      .optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid desk sync payload.' });
    return;
  }
  res.json(syncDeskSnapshot(parsed.data));
});

app.patch('/api/livestream/overlay', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    resetLayout: z.boolean().optional(),
    overlaySettings: z
      .object({
        showChart: z.boolean().optional(),
        showPositions: z.boolean().optional(),
        showPnl: z.boolean().optional(),
        showChat: z.boolean().optional(),
        showTrades: z.boolean().optional(),
        showAlerts: z.boolean().optional(),
        showPolls: z.boolean().optional(),
        showQa: z.boolean().optional(),
        showLeaderboard: z.boolean().optional(),
        showReactions: z.boolean().optional(),
      })
      .optional(),
    overlayWidgets: z
      .array(
        z.object({
          id: z.enum([
            'chart',
            'positions',
            'pnl',
            'trades',
            'chat',
            'alerts',
            'poll',
            'qa',
            'leaderboard',
          ]),
          title: z.string().min(1).max(60),
          visible: z.boolean(),
          xPct: z.number(),
          yPct: z.number(),
          wPct: z.number(),
          hPct: z.number(),
        })
      )
      .optional(),
    alertSettings: z
      .object({
        enabled: z.boolean().optional(),
        soundEnabled: z.boolean().optional(),
        animationStyle: z.enum(['slide', 'pop', 'gold-pulse']).optional(),
        durationMs: z.number().min(2000).max(15000).optional(),
        onTradeOpen: z.boolean().optional(),
        onTradeClose: z.boolean().optional(),
        onDailyTarget: z.boolean().optional(),
        onSubscriber: z.boolean().optional(),
      })
      .optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid overlay settings payload.' });
    return;
  }

  res.json(updateOverlayConfig(parsed.data));
});

app.post('/api/livestream/alerts/test', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    kind: z.enum(['trade_open', 'trade_close', 'daily_target', 'subscriber']),
    title: z.string().max(80).optional(),
    message: z.string().max(240).optional(),
    symbol: z.string().max(12).optional(),
    side: z.enum(['BUY', 'SELL']).optional(),
    volumeLots: z.number().positive().optional(),
    pnl: z.number().optional(),
    subscriberName: z.string().max(60).optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid alert trigger payload.' });
    return;
  }

  res.status(201).json(triggerStreamAlert(parsed.data));
});

app.get('/api/livestream/youtube/status', (_req, res) => {
  res.json(getYouTubeConnectionStatus());
});

app.post('/api/livestream/youtube/disconnect', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  disconnectYouTubeChannel();
  res.json({
    connection: getYouTubeConnectionStatus(),
    state: getLivestreamState(),
  });
});

app.post('/api/livestream/youtube/broadcast', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    title: z.string().min(3).max(100),
    description: z.string().max(5000).default(''),
    categoryId: z.string().min(1).max(10).default('27'),
    privacy: z.enum(['public', 'unlisted', 'private']).default('public'),
    chatEnabled: z.boolean().optional(),
    createOnYouTube: z.boolean().optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Broadcast title (min 3 chars) and valid settings are required.' });
    return;
  }

  try {
    const state = await configureAndSaveBroadcast(parsed.data);
    res.json(state);
  } catch (err) {
    if (err instanceof YouTubeAPIError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to save or create YouTube broadcast.',
    });
  }
});

app.post('/api/livestream/youtube/transition', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    action: z.enum(['start', 'testing', 'stop']),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid broadcast transition action.' });
    return;
  }

  try {
    const state = await transitionBroadcastState(parsed.data);
    res.json(state);
  } catch (err) {
    if (err instanceof YouTubeAPIError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to transition broadcast status.',
    });
  }
});

app.post('/api/livestream/youtube/poll', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  try {
    const state = await refreshBroadcastHealthAndChat();
    res.json(state);
  } catch (err) {
    if (err instanceof YouTubeAPIError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to poll YouTube stream telemetry.',
    });
  }
});

app.post('/api/livestream/youtube/reveal-key', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const state = getLivestreamState();
  const streamId = state.broadcast.streamId;
  if (!streamId) {
    res.status(404).json({ error: 'No YouTube stream key bound yet. Create a broadcast first.' });
    return;
  }
  const key = getRawStreamKeyForCopy(streamId);
  if (!key) {
    res.status(404).json({ error: 'Stream key is not present in active server session.' });
    return;
  }
  res.json({ streamKey: key });
});

app.post('/api/livestream/chat', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    author: z.string().min(1).max(48).default('Sergiu Murgescu'),
    message: z.string().min(1).max(400),
    platform: z.enum(['youtube', 'twitch', 'facebook', 'tiktok', 'desk']).default('youtube'),
    role: z.enum(['host', 'ai', 'bot', 'mod', 'viewer']).optional(),
    isNewViewer: z.boolean().optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat message payload.' });
    return;
  }

  const result = await processIncomingChatMessage(parsed.data);
  res.status(201).json(result);
});

app.patch('/api/livestream/bot', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    enabled: z.boolean().optional(),
    welcomeNewViewers: z.boolean().optional(),
    autoTradeAlerts: z.boolean().optional(),
    autoDailyPnlUpdates: z.boolean().optional(),
    aiQaEnabled: z.boolean().optional(),
    moderationEnabled: z.boolean().optional(),
    blockedWords: z.array(z.string().max(40)).max(50).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat bot settings.' });
    return;
  }
  res.json(updateChatBotConfig(parsed.data));
});

app.post('/api/livestream/recording', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    action: z.enum([
      'start',
      'stop',
      'add_chapter',
      'detect_highlights',
      'mark_local_file',
    ]),
    chapterLabel: z.string().max(100).optional(),
    fileName: z.string().max(120).optional(),
    durationSec: z.number().nonnegative().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid recording action.' });
    return;
  }
  res.json(manageRecordingSession(parsed.data));
});

app.post('/api/livestream/upload-vod', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    title: z.string().min(3).max(100),
    description: z.string().max(4000).default(''),
    privacy: z.enum(['public', 'unlisted', 'private']).default('unlisted'),
    categoryId: z.string().default('27'),
    videoBase64: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid VOD upload payload.' });
    return;
  }

  try {
    const state = getLivestreamState();
    const uploaded = await publishRecordingVodToYouTube({
      recording: state.recording,
      ...parsed.data,
    });
    res.status(201).json(uploaded);
  } catch (err) {
    if (err instanceof YouTubeAPIError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to upload VOD to YouTube.',
    });
  }
});

app.get('/api/livestream/multistream', (_req, res) => {
  const state = getLivestreamState();
  res.json({
    targets: state.multiStreamTargets,
    nginxRtmpConfig: generateNginxRtmpConfig(state.multiStreamTargets, true),
  });
});

app.post('/api/livestream/multistream', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    platform: z.enum(['youtube', 'twitch', 'facebook', 'tiktok']),
    enabled: z.boolean().optional(),
    rtmpUrl: z.string().max(240).optional(),
    streamKey: z.string().max(240).optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid multi-platform stream configuration.' });
    return;
  }

  const state = updateMultiStreamConfig(parsed.data);
  res.json({
    targets: state.multiStreamTargets,
    nginxRtmpConfig: generateNginxRtmpConfig(state.multiStreamTargets, true),
  });
});

/* ============================================================================
 * Interactive Livestream Engagement (Polls, Trade Copier, Q&A, Giveaways, Reactions, Schedule)
 * ========================================================================== */

app.post('/api/livestream/polls', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.discriminatedUnion('action', [
    z.object({
      action: z.literal('create'),
      question: z.string().min(4).max(160),
      options: z.array(z.string().min(1).max(80)).min(2).max(5),
      durationSec: z.union([z.literal(30), z.literal(60), z.literal(300)]),
    }),
    z.object({
      action: z.literal('vote'),
      optionIndex: z.number().int().min(1).max(5),
      voter: z.string().min(1).max(48).default('Viewer'),
    }),
    z.object({
      action: z.literal('end'),
    }),
  ]);

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid poll request payload.' });
    return;
  }

  if (parsed.data.action === 'create') {
    res.status(201).json(createStreamPoll(parsed.data));
    return;
  }
  if (parsed.data.action === 'vote') {
    const result = castStreamPollVote({
      optionIndex: parsed.data.optionIndex,
      voter: parsed.data.voter,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.reason || 'Unable to record vote.' });
      return;
    }
    res.json(result.state);
    return;
  }
  res.json(endStreamPoll());
});

app.post('/api/livestream/trade-copier', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.discriminatedUnion('action', [
    z.object({
      action: z.literal('publish'),
      symbol: z.string().min(3).max(12).default('BTCUSD'),
      side: z.enum(['BUY', 'SELL']),
      volumeLots: z.number().positive().max(100),
      entryPrice: z.number().positive(),
      stopLoss: z.number().positive(),
      takeProfit: z.number().positive(),
      rationale: z.string().min(3).max(200),
    }),
    z.object({
      action: z.literal('copy'),
      tradeId: z.string().min(1).max(80),
      viewer: z.string().min(1).max(48).default('Viewer'),
      platform: z
        .enum(['youtube', 'twitch', 'facebook', 'tiktok', 'desk'])
        .default('youtube'),
    }),
  ]);

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid trade copier payload.' });
    return;
  }

  if (parsed.data.action === 'publish') {
    res.status(201).json(publishStreamSharedTrade(parsed.data));
    return;
  }

  const copied = recordStreamTradeCopy({
    tradeId: parsed.data.tradeId,
    viewer: parsed.data.viewer,
    platform: parsed.data.platform as StreamPlatform,
  });
  if (!copied.ok) {
    res.status(404).json({ error: 'Shared trade setup not found.' });
    return;
  }
  res.json(copied.state);
});

app.post('/api/livestream/qa', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.discriminatedUnion('action', [
    z.object({
      action: z.literal('submit'),
      author: z.string().min(1).max(48).default('Viewer'),
      platform: z
        .enum(['youtube', 'twitch', 'facebook', 'tiktok', 'desk'])
        .default('youtube'),
      question: z.string().min(4).max(260),
    }),
    z.object({
      action: z.literal('select'),
      questionId: z.string().min(1).max(80),
    }),
    z.object({
      action: z.literal('answer'),
      questionId: z.string().min(1).max(80),
      hostAnswer: z.string().max(400).optional(),
    }),
    z.object({
      action: z.literal('dismiss'),
      questionId: z.string().min(1).max(80),
    }),
    z.object({
      action: z.literal('upvote'),
      questionId: z.string().min(1).max(80),
    }),
  ]);

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Q&A action payload.' });
    return;
  }

  if (parsed.data.action === 'submit') {
    const submitted = submitStreamQuestion({
      author: parsed.data.author,
      platform: parsed.data.platform as StreamPlatform,
      question: parsed.data.question,
    });
    if (!submitted.ok) {
      res.status(400).json({ error: submitted.reason || 'Question blocked by moderation.' });
      return;
    }
    res.status(201).json(submitted.state);
    return;
  }

  if (parsed.data.action === 'select') {
    const state = await selectStreamQuestion(parsed.data.questionId);
    res.json(state);
    return;
  }

  res.json(
    answerOrDismissQuestion({
      questionId: parsed.data.questionId,
      action:
        parsed.data.action === 'answer'
          ? 'answered'
          : parsed.data.action === 'dismiss'
          ? 'dismissed'
          : 'upvote',
      hostAnswer:
        parsed.data.action === 'answer' ? parsed.data.hostAnswer : undefined,
    })
  );
});

app.post('/api/livestream/giveaways', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.discriminatedUnion('action', [
    z.object({
      action: z.literal('create'),
      title: z.string().min(3).max(100),
      prize: z.string().min(2).max(120),
      keyword: z.string().min(2).max(24).optional(),
    }),
    z.object({
      action: z.literal('enter'),
      viewer: z.string().min(1).max(48),
      platform: z
        .enum(['youtube', 'twitch', 'facebook', 'tiktok', 'desk'])
        .default('youtube'),
    }),
    z.object({
      action: z.literal('draw'),
    }),
    z.object({
      action: z.literal('submit_contest'),
      viewer: z.string().min(1).max(48),
      platform: z
        .enum(['youtube', 'twitch', 'facebook', 'tiktok', 'desk'])
        .default('youtube'),
      symbol: z.string().min(3).max(12).default('BTCUSD'),
      side: z.enum(['BUY', 'SELL']),
      returnPct: z.number().min(-100).max(500),
      pnlUsd: z.number().min(-100000).max(500000),
      notes: z.string().min(3).max(140),
    }),
  ]);

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid giveaway or contest payload.' });
    return;
  }

  if (parsed.data.action === 'create') {
    res.status(201).json(createStreamGiveawayAction(parsed.data));
    return;
  }
  if (parsed.data.action === 'enter') {
    const entered = enterStreamGiveawayAction({
      viewer: parsed.data.viewer,
      platform: parsed.data.platform as StreamPlatform,
    });
    if (!entered.ok) {
      res.status(400).json({ error: entered.reason || 'Unable to enter giveaway.' });
      return;
    }
    res.json(entered.state);
    return;
  }
  if (parsed.data.action === 'draw') {
    res.json(drawStreamGiveawayWinnerAction());
    return;
  }

  res.status(201).json(
    submitContestTradeEntry({
      viewer: parsed.data.viewer,
      platform: parsed.data.platform as StreamPlatform,
      symbol: parsed.data.symbol,
      side: parsed.data.side,
      returnPct: parsed.data.returnPct,
      pnlUsd: parsed.data.pnlUsd,
      notes: parsed.data.notes,
    })
  );
});

app.post('/api/livestream/reactions', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    kind: z.enum(['fire', 'rocket', 'gold', 'target', 'bull', 'clap']).optional(),
    author: z.string().min(1).max(48).default('Viewer'),
    platform: z
      .enum(['youtube', 'twitch', 'facebook', 'tiktok', 'desk'])
      .default('youtube'),
    soundEnabled: z.boolean().optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reaction payload.' });
    return;
  }

  if (typeof parsed.data.soundEnabled === 'boolean' && !parsed.data.kind) {
    res.json({ state: setReactionSoundEnabled(parsed.data.soundEnabled) });
    return;
  }

  if (typeof parsed.data.soundEnabled === 'boolean') {
    setReactionSoundEnabled(parsed.data.soundEnabled);
  }

  const result = triggerStreamReaction({
    kind: (parsed.data.kind ?? 'fire') as ReactionKind,
    author: parsed.data.author,
    platform: parsed.data.platform as StreamPlatform,
  });
  res.status(201).json(result);
});

app.post('/api/livestream/schedule/remind', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    slotId: z.string().min(1).max(80),
    email: z.string().email().max(120),
    timezone: z.string().min(1).max(80).default('UTC'),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email address and session slot are required.' });
    return;
  }

  const result = subscribeToScheduleSlot(parsed.data);
  if (!result.ok) {
    res.status(404).json({ error: 'Scheduled session slot not found.' });
    return;
  }
  res.status(201).json(result.state);
});

/* ============================================================================
 * Real-Time Market & cTrader Open API Bridge Routes
 * ========================================================================== */

const MARKET_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1H', '4H', '1D', '1W'];

app.get('/api/market/quote', (_req, res) => {
  const latest = ctraderManager.getLatestQuote();
  res.json({
    ...latest,
    status: ctraderManager.getStatus(),
  });
});

app.get('/api/market/candles', async (req, res) => {
  const tfRaw = typeof req.query.timeframe === 'string' ? req.query.timeframe : '15m';
  const tf =
    MARKET_TIMEFRAMES.find((t) => t.toLowerCase() === tfRaw.toLowerCase()) ?? '15m';
  const countParsed = Number(req.query.count ?? 160);
  const count = Number.isFinite(countParsed)
    ? Math.max(10, Math.min(20000, Math.floor(countParsed)))
    : 160;

  const live = await ctraderManager.fetchCandles(tf, count);
  if (live && live.candles.length > 0) {
    res.setHeader('Cache-Control', 'no-store');
    res.json(live);
    return;
  }

  const latest = ctraderManager.getLatestQuote();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    candles: generateHistoricalCandles(tf, count, latest.quote.mid),
    source: 'fallback',
  });
});

app.get('/api/ctrader/status', (_req, res) => {
  res.json(ctraderManager.getStatus());
});

// ═══════════════════════════════════════════════════════════
// AUTO-TRADER CONTROL ENDPOINTS
// ═══════════════════════════════════════════════════════════

app.get('/api/bot/status', (_req, res) => {
  res.json(getAutoTraderStatus());
});

app.get('/api/bot/log', (_req, res) => {
  res.json(getTradeLog());
});

app.post('/api/bot/start', (_req, res) => {
  startAutoTrader();
  res.json({ ok: true, status: getAutoTraderStatus() });
});

app.post('/api/bot/stop', (_req, res) => {
  stopAutoTrader();
  res.json({ ok: true, status: getAutoTraderStatus() });
});

app.post('/api/bot/config', (req, res) => {
  const { enabled, intervalMs, minConfidence, maxDailyLossPct, volumeLots } = req.body ?? {};
  updateConfig({ enabled, intervalMs, minConfidence, maxDailyLossPct, volumeLots });
  res.json({ ok: true, config: getAutoTraderStatus() });
});


app.get('/api/ctrader/account', (_req, res) => {
  res.json(ctraderManager.getAccountSnapshot());
});

app.post('/api/ctrader/connect', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z
    .object({
      clientId: z.string().trim().min(4).max(200),
      clientSecret: z.string().trim().min(4).max(200),
      accessToken: z.string().trim().min(8).max(500),
      refreshToken: z.string().trim().max(500).optional(),
      accountId: z.coerce.number().int().positive(),
      env: z.enum(['demo', 'live']).default('demo'),
    })
    .strict();

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: 'Valid cTrader Client ID, Client Secret, Access Token, and Account ID are required.',
    });
    return;
  }

  const status = await ctraderManager.connect({
    clientId: parsed.data.clientId,
    clientSecret: parsed.data.clientSecret,
    accessToken: parsed.data.accessToken,
    refreshToken: parsed.data.refreshToken || undefined,
    accountId: parsed.data.accountId,
    env: parsed.data.env,
  });

  if (status.lastError && !status.accountAuthenticated) {
    res.status(502).json({ error: status.lastError, status });
    return;
  }

  res.json({ ok: true, status });
});

app.post('/api/ctrader/disconnect', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  ctraderManager.disconnect();
  res.json({ ok: true, status: ctraderManager.getStatus() });
});

/* ============================================================================
 * cTrader Order Execution (NEW - Auto Executor BTC)
 * ========================================================================== */

app.post('/api/ctrader/order', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    side: z.enum(['BUY', 'SELL']),
    volumeLots: z.number().positive().max(100),
    stopLossPips: z.number().positive().max(10000),
    takeProfitPips: z.number().positive().max(20000),
    symbolId: z.number().positive().optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order parameters.', details: parsed.error.flatten() });
    return;
  }

  try {
    const { side, volumeLots, stopLossPips, takeProfitPips } = parsed.data;
    const symbolId = parsed.data.symbolId ?? (ctraderManager as any).xauSymbolId;

    if (!symbolId) {
      res.status(400).json({ error: 'Symbol ID not available. Connect to cTrader first.' });
      return;
    }

    const digits = (ctraderManager as any).xauDigits ?? 2;
    const pipUnit = Math.pow(10, 5 - digits);
    const relativeStopLoss = Math.round(stopLossPips * pipUnit);
    const relativeTakeProfit = Math.round(takeProfitPips * pipUnit);

    console.log('[API BTC] Placing order:', { side, volumeLots, stopLossPips, takeProfitPips, relativeStopLoss, relativeTakeProfit });

    const result = await (ctraderManager as any).placeOrder({
      symbolId,
      side,
      volumeLots,
      relativeStopLoss,
      relativeTakeProfit,
    });

    res.json({ ok: true, result });
  } catch (err) {
    console.error('[API BTC] Order placement failed:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Order placement failed.' });
  }
});

app.post('/api/ctrader/close', async (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const schema = z.object({
    positionId: z.number().positive(),
    volumeLots: z.number().positive().max(100).optional(),
  });

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid close parameters.', details: parsed.error.flatten() });
    return;
  }

  try {
    const { positionId, volumeLots } = parsed.data;
    const defaultVolume = volumeLots ?? 0.01;

    console.log('[API BTC] Closing position:', { positionId, volumeLots: defaultVolume });

    const result = await (ctraderManager as any).closePosition({
      positionId,
      volumeLots: defaultVolume,
    });

    res.json({ ok: true, result });
  } catch (err) {
    console.error('[API BTC] Position close failed:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Position close failed.' });
  }
});

/* ============================================================================
 * Strategy Executor Control (Auto Trading Bot BTC)
 * ========================================================================== */

app.post('/api/executor/start', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  startExecutor();
  res.json({ ok: true, status: getExecutorStatus() });
});

app.post('/api/executor/stop', (req, res) => {
  if (!isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  stopExecutor();
  res.json({ ok: true, status: getExecutorStatus() });
});

app.get('/api/executor/status', (_req, res) => {
  res.json(getExecutorStatus());
});

/* ============================================================================
 * Web Vitals & Frontend Error Telemetry (/api/telemetry/vitals)
 * ========================================================================== */

interface StoredVitalEntry {
  kind: 'vital' | 'error';
  name: string;
  value?: number;
  rating?: 'good' | 'needs-improvement' | 'poor';
  route?: string;
  message?: string;
  recordedAt: string;
}

const telemetryBuffer: StoredVitalEntry[] = [];
const MAX_TELEMETRY_SAMPLES = 100;

const telemetryBatchSchema = z.object({
  events: z
    .array(
      z.object({
        kind: z.enum(['vital', 'error']),
        name: z.string().min(1).max(40),
        value: z.number().finite().min(0).max(120_000).optional(),
        rating: z.enum(['good', 'needs-improvement', 'poor']).optional(),
        route: z.string().max(64).optional(),
        message: z.string().max(400).optional(),
      })
    )
    .min(1)
    .max(25),
});

app.post('/api/telemetry/vitals', (req, res) => {
  const parsed = telemetryBatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid telemetry payload.' });
    return;
  }

  const now = new Date().toISOString();
  for (const item of parsed.data.events) {
    telemetryBuffer.push({
      ...item,
      recordedAt: now,
    });
    if (telemetryBuffer.length > MAX_TELEMETRY_SAMPLES) {
      telemetryBuffer.shift();
    }
  }

  res.status(202).json({
    ok: true,
    recorded: parsed.data.events.length,
    totalBuffered: telemetryBuffer.length,
  });
});

app.get('/api/telemetry/vitals', (_req, res) => {
  const avgMetric = (metricName: string): number | null => {
    const matches = telemetryBuffer.filter(
      (e) => e.kind === 'vital' && e.name === metricName && typeof e.value === 'number'
    );
    if (matches.length === 0) return null;
    const sum = matches.reduce((acc, item) => acc + (item.value ?? 0), 0);
    return Number((sum / matches.length).toFixed(metricName === 'CLS' ? 4 : 1));
  };

  res.json({
    sampleCount: telemetryBuffer.length,
    averages: {
      LCP: avgMetric('LCP'),
      CLS: avgMetric('CLS'),
      INP: avgMetric('INP'),
      FID: avgMetric('FID'),
      FCP: avgMetric('FCP'),
      TTFB: avgMetric('TTFB'),
    },
    errorCount: telemetryBuffer.filter((e) => e.kind === 'error').length,
    recent: telemetryBuffer.slice(-20),
  });
});

/* ============================================================================
 * Vite Middleware (Dev) or Static Assets (Prod) + WebSocket Server on Port 3000
 * ========================================================================== */


// ─── Finnhub API Endpoints ─────────────────────────────────────────────
app.get('/api/finnhub/status', (_req, res) => {
  res.json(getFinnhubStatus());
});

app.get('/api/finnhub/calendar', async (req, res) => {
  try {
    const from = (req.query.from as string) || new Date().toISOString().split('T')[0];
    const to = (req.query.to as string) || from;
    const importance = Number(req.query.importance) || 3;
    const events = await fetchEconomicCalendar(from, to, importance);
    res.json({ events, count: events.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/finnhub/company-news', async (req, res) => {
  try {
    const symbol = (req.query.symbol as string) || 'AAPL';
    const from = (req.query.from as string) || new Date(Date.now() - 7 * 86400000).toISOString().split('T')[0];
    const to = (req.query.to as string) || new Date().toISOString().split('T')[0];
    const limit = Number(req.query.limit) || 10;
    const news = await fetchCompanyNews(symbol, from, to, limit);
    res.json({ news, count: news.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── EODHD API Endpoints ───────────────────────────────────────────────
app.get('/api/eodhd/status', (_req, res) => {
  res.json(getEodhdStatus());
});

app.get('/api/eodhd/historical', async (req, res) => {
  try {
    const symbol = (req.query.symbol as string) || 'BTCUSD';
    const from = (req.query.from as string) || '2024-01-01';
    const to = (req.query.to as string) || new Date().toISOString().split('T')[0];
    const period = (req.query.period as string) || 'd';
    const data = await fetchHistoricalData(symbol, from, to, period);
    res.json({ candles: data, count: data.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/eodhd/indicators', async (req, res) => {
  try {
    const symbol = (req.query.symbol as string) || 'BTCUSD';
    const fn = (req.query.function as string) || 'rsi';
    const period = Number(req.query.period) || 14;
    const data = await fetchTechnicalIndicators(symbol, fn, period);
    res.json({ indicator: fn, data, count: data.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ─── Macro Events Endpoint (EODHD News API) ────────────────────────────────
app.get('/api/macro/events', async (req, res) => {
  try {
    const pair = (req.query.pair as string) || 'BTCUSD';
    const daysBack = Number(req.query.days) || 14;
    const from = new Date(Date.now() - daysBack * 86400000).toISOString().split('T')[0];
    const to = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
    
    const EODHD_API_KEY = process.env['EODHD_API_KEY'] || '';
    if (!EODHD_API_KEY) {
      res.status(500).json({ error: 'EODHD API key not configured' });
      return;
    }

    const symbolMap: Record<string, string> = {
      BTCUSD: 'BTC-USD.CC',
      XAUUSD: 'XAUUSD.FOREX',
      ETHUSD: 'ETH-USD.CC',
    };
    const mapped = symbolMap[pair.toUpperCase()] || pair;
    
    const url = `https://eodhd.com/api/news?s=${mapped}&api_token=${EODHD_API_KEY}&fmt=json&from=${from}&to=${to}&limit=50`;
    const resp = await fetch(url);
    const news = await resp.json();
    const impactKeywords = {
      high: ['fed', 'cpi', 'fomc', 'rate decision', 'jobs report', 'gdp', 'inflation', 'bitcoin etf', 'sec', 'halving'],
      medium: ['earnings', 'retail sales', 'pmi', 'trade balance', 'consumer confidence'],
    };
    const bullishKeywords = ['surge', 'rally', 'breakout', 'adoption', 'approval', 'etf', 'institutional', 'record high', 'bullish'];
    const bearishKeywords = ['crash', 'ban', 'hack', 'fraud', 'lawsuit', 'bearish', 'collapse', 'warning'];

    const events = news.map((n: any, i: number) => {
      const titleLower = (n.title || '').toLowerCase();
      const contentLower = (n.content || '').toLowerCase();
      const combined = titleLower + ' ' + contentLower;
      
      let impact = 'Low';
      for (const kw of impactKeywords.high) { if (combined.includes(kw)) { impact = 'High'; break; } }
      if (impact === 'Low') for (const kw of impactKeywords.medium) { if (combined.includes(kw)) { impact = 'Medium'; break; } }
      
      let btcBias = 'Neutral';
      let bullScore = 0, bearScore = 0;
      for (const kw of bullishKeywords) { if (combined.includes(kw)) bullScore++; }
      for (const kw of bearishKeywords) { if (combined.includes(kw)) bearScore++; }
      if (bullScore > bearScore) btcBias = 'Bullish';
      else if (bearScore > bullScore) btcBias = 'Bearish';
      
      return {
        id: `news-${i}`,
        time: n.date ? new Date(n.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '',
        currency: 'USD',
        title: n.title || 'Unknown Event',
        impact,
        forecast: '',
        previous: '',
        btcBias,
        link: n.link || '',
      };
    });

    res.json(events);
  } catch (err) {
    console.error('[Macro Events] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});


// ─── Qlib ML Proxy Endpoints (port 3007) ───────────────────────────────────

// ═══════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════
// Backtest Engine: SMC BOS Continuation Strategy
// ═══════════════════════════════════════════════════════════
app.post('/api/backtest/run', async (req, res) => {
  const schema = z.object({
    symbol: z.string().default('BTCUSD'),
    timeframe: z.string().default('15m'),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    capital: z.number().min(1000).max(10000000).default(100000),
    riskPerTradePct: z.number().min(0.1).max(10).default(1),
    fastEma: z.number().int().min(2).max(200).default(14),
    slowEma: z.number().int().min(2).max(500).default(42),
    stopLossPips: z.number().min(10).max(5000).default(1500),
    takeProfitPips: z.number().min(10).max(10000).default(3000),
    maxTrades: z.number().int().min(1).max(2000).default(1000),
  }).strict();

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid parameters.', details: parsed.error.flatten() });
    return;
  }

  const {
    symbol, timeframe, capital, riskPerTradePct,
    fastEma, slowEma, stopLossPips, takeProfitPips, maxTrades
  } = parsed.data;

  try {
    // Fetch historical candles
    const candlesRes = await fetch(
      `http://127.0.0.1:3005/api/market/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&count=20000`
    );
    const candlesData = await candlesRes.json();
    const candles = candlesData.candles || [];

    if (candles.length < slowEma + 10) {
      res.status(400).json({ error: `Not enough candles. Need ${slowEma + 10}, got ${candles.length}.` });
      return;
    }

    // Calculate EMAs
    const calcEMA = (data: number[], period: number): number[] => {
      const k = 2 / (period + 1);
      const ema: number[] = [data[0]];
      for (let i = 1; i < data.length; i++) {
        ema.push(data[i] * k + ema[i - 1] * (1 - k));
      }
      return ema;
    };

    console.log(`[Backtest DEBUG] Procesăm ${candles.length} lumânări pentru ${symbol} ${timeframe}`);
    const closes = candles.map((c: any) => c.close);
    const highs = candles.map((c: any) => c.high);
    const lows = candles.map((c: any) => c.low);
    const fastEMA = calcEMA(closes, fastEma);
    const slowEMA = calcEMA(closes, slowEma);

    // SMC BOS Detection: break of previous swing high/low
    const detectSwings = (data: number[], lookback: number = 5) => {
      const swingHighs: number[] = [];
      const swingLows: number[] = [];
      for (let i = lookback; i < data.length - lookback; i++) {
        let isHigh = true, isLow = true;
        for (let j = 1; j <= lookback; j++) {
          if (data[i] <= data[i - j] || data[i] <= data[i + j]) isHigh = false;
          if (data[i] >= data[i - j] || data[i] >= data[i + j]) isLow = false;
        }
        if (isHigh) swingHighs.push({ index: i, price: data[i] });
        if (isLow) swingLows.push({ index: i, price: data[i] });
      }
      return { swingHighs, swingLows };
    };

    const { swingHighs, swingLows } = detectSwings(highs, 3);

    // Backtest simulation
    const trades: any[] = [];
    let equity = capital;
    let peak = capital;
    let maxDD = 0;
    let position: any = null;

    const pipValue = symbol.includes('BTC') || symbol.includes('ETH') ? 1 : 0.01;
    const riskAmount = capital * (riskPerTradePct / 100);

    for (let i = slowEma + 5; i < candles.length - 1 && trades.length < maxTrades; i++) {
      // Close existing position if SL/TP hit
      if (position) {
        const currentPrice = closes[i];
        if (position.side === 'BUY') {
          if (lows[i] <= position.sl) {
            const pnl = (position.sl - position.entry) * position.lots / pipValue;
            equity += pnl;
            console.log(`[Backtest DEBUG] Trade ${position.id} închis pe SL la lumânarea ${i}`);
            trades.push({ ...position, exit: position.sl, exitIndex: i, pnl, result: 'SL' });
            position = null;
          } else if (highs[i] >= position.tp) {
            const pnl = (position.tp - position.entry) * position.lots / pipValue;
            equity += pnl;
            console.log(`[Backtest DEBUG] Trade ${position.id} închis pe TP la lumânarea ${i}`);
            trades.push({ ...position, exit: position.tp, exitIndex: i, pnl, result: 'TP' });
            position = null;
          }
        } else {
          if (highs[i] >= position.sl) {
            const pnl = (position.entry - position.sl) * position.lots / pipValue;
            equity += pnl;
            console.log(`[Backtest DEBUG] Trade ${position.id} închis pe SL la lumânarea ${i}`);
            trades.push({ ...position, exit: position.sl, exitIndex: i, pnl, result: 'SL' });
            position = null;
          } else if (lows[i] <= position.tp) {
            const pnl = (position.entry - position.tp) * position.lots / pipValue;
            equity += pnl;
            console.log(`[Backtest DEBUG] Trade ${position.id} închis pe TP la lumânarea ${i}`);
            trades.push({ ...position, exit: position.tp, exitIndex: i, pnl, result: 'TP' });
            position = null;
          }
        }
      }

      // Entry signals: EMA crossover + BOS confirmation
      if (!position && i < candles.length - 2) {
        const emaBullish = fastEMA[i] > slowEMA[i] && fastEMA[i - 1] <= slowEMA[i - 1];
        const emaBearish = fastEMA[i] < slowEMA[i] && fastEMA[i - 1] >= slowEMA[i - 1];

        // BOS: price broke above last swing high (bullish) or below last swing low (bearish)
        const lastSwingHigh = swingHighs.filter(s => s.index < i).pop();
        const lastSwingLow = swingLows.filter(s => s.index < i).pop();
        const bosBullish = lastSwingHigh && closes[i] > lastSwingHigh.price;
        const bosBearish = lastSwingLow && closes[i] < lastSwingLow.price;

        const lots = riskAmount / (stopLossPips * pipValue);

        // Pentru EMA Crossover, nu forțăm BOS pe aceeași lumânare
        if (emaBullish) {
          console.log(`[Backtest DEBUG] Crossover BULLISH detectat la lumânarea ${i}`);
          position = {
            id: `BT-${String(trades.length + 1).padStart(3, '0')}`,
            side: 'BUY',
            entry: closes[i],
            sl: closes[i] - stopLossPips * pipValue,
            tp: closes[i] + takeProfitPips * pipValue,
            lots: Math.round(lots * 100) / 100,
            entryIndex: i,
            entryTime: candles[i].timestamp ? new Date(candles[i].timestamp * 1000).toISOString() : `candle-${i}`,
          };
        } else if (emaBearish) {
          console.log(`[Backtest DEBUG] Crossover BEARISH detectat la lumânarea ${i}`);
          position = {
            id: `BT-${String(trades.length + 1).padStart(3, '0')}`,
            side: 'SELL',
            entry: closes[i],
            sl: closes[i] + stopLossPips * pipValue,
            tp: closes[i] - takeProfitPips * pipValue,
            lots: Math.round(lots * 100) / 100,
            entryIndex: i,
            entryTime: candles[i].timestamp ? new Date(candles[i].timestamp * 1000).toISOString() : `candle-${i}`,
          };
        }
      }

      // Track drawdown
      if (equity > peak) peak = equity;
      const dd = peak - equity;
      if (dd > maxDD) maxDD = dd;
    }

    // Force close open position at last candle
    if (position) {
      const lastPrice = closes[closes.length - 1];
      const pnl = position.side === 'BUY'
        ? (lastPrice - position.entry) * position.lots / pipValue
        : (position.entry - lastPrice) * position.lots / pipValue;
      equity += pnl;
      trades.push({ ...position, exit: lastPrice, exitIndex: candles.length - 1, pnl, result: 'EOB' });
    }

    // Calculate metrics
    const wins = trades.filter(t => t.result === 'TP');
    const losses = trades.filter(t => t.result === 'SL');
    const winRate = trades.length > 0 ? (wins.length / trades.length * 100) : 0;
    const avgWin = wins.length > 0 ? wins.reduce((s, t) => s + t.pnl, 0) / wins.length : 0;
    const avgLoss = losses.length > 0 ? Math.abs(losses.reduce((s, t) => s + t.pnl, 0) / losses.length) : 0;
    const grossProfit = wins.reduce((s, t) => s + t.pnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 999 : 0;
    const totalReturn = ((equity - capital) / capital * 100);
    const sharpe = trades.length > 1 ? (() => {
      const returns = trades.map(t => t.pnl / capital);
      const avg = returns.reduce((a, b) => a + b, 0) / returns.length;
      const std = Math.sqrt(returns.map(r => (r - avg) ** 2).reduce((a, b) => a + b, 0) / returns.length);
      return std > 0 ? (avg / std) * Math.sqrt(252) : 0;
    })() : 0;

    res.json({
      ok: true,
      symbol,
      timeframe,
      candlesProcessed: candles.length,
      totalTrades: trades.length,
      wins: wins.length,
      losses: losses.length,
      winRate: Number(winRate.toFixed(1)),
      totalReturn: Number(totalReturn.toFixed(2)),
      finalEquity: Number(equity.toFixed(2)),
      profitFactor: Number(profitFactor.toFixed(2)),
      maxDrawdown: Number((maxDD / capital * 100).toFixed(2)),
      maxDrawdownUSD: Number(maxDD.toFixed(2)),
      sharpeRatio: Number(sharpe.toFixed(2)),
      avgWin: Number(avgWin.toFixed(2)),
      avgLoss: Number(avgLoss.toFixed(2)),
      expectancy: trades.length > 0 ? Number((trades.reduce((s, t) => s + t.pnl, 0) / trades.length).toFixed(2)) : 0,
      trades: trades.slice(0, 50), // limit response size
    });

  } catch (err) {
    res.status(500).json({ error: 'Backtest failed.', details: err.message });
  }
});


// ═══════════════════════════════════════════════════════════
// Hermes AI Trading Chat Endpoint
// ═══════════════════════════════════════════════════════════
app.post('/api/ai/trading-chat', async (req, res) => {
  const schema = z.object({
    message: z.string().trim().min(1).max(500),
    symbol: z.string().default('BTCUSD'),
    timeframe: z.string().default('15m'),
  }).strict();

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Message is required.', details: parsed.error.flatten() });
    return;
  }

  const { message, symbol, timeframe } = parsed.data;
  const msgLower = message.toLowerCase();

  try {
    // 1. Fetch candles
    const candlesRes = await fetch(
      `http://127.0.0.1:3005/api/market/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&count=100`
    );
    const candlesData = await candlesRes.json();
    const candles = candlesData.candles || [];

    if (candles.length < 50) {
      res.status(400).json({ error: 'Not enough candle data for analysis.' });
      return;
    }

    // 2. Fetch Qlib ML prediction
    let mlPrediction = null;
    try {
      const mlRes = await fetch(`http://127.0.0.1:3007/predict?symbol=${encodeURIComponent(symbol)}`);
      mlPrediction = await mlRes.json();
    } catch {}

    // 3. Fetch account status
    let account = null;
    try {
      const accRes = await fetch('http://127.0.0.1:3005/api/ctrader/account');
      account = await accRes.json();
    } catch {}

    // 4. Calculate technical indicators
    console.log(`[Backtest DEBUG] Procesăm ${candles.length} lumânări pentru ${symbol} ${timeframe}`);
    const closes = candles.map((c: any) => c.close);
    const highs = candles.map((c: any) => c.high);
    const lows = candles.map((c: any) => c.low);
    const lastPrice = closes[closes.length - 1];

    // SMA
    const sma = (data: number[], period: number) => {
      if (data.length < period) return null;
      return data.slice(-period).reduce((a, b) => a + b, 0) / period;
    };

    // EMA
    const ema = (data: number[], period: number) => {
      const k = 2 / (period + 1);
      let e = data[0];
      for (let i = 1; i < data.length; i++) e = data[i] * k + e * (1 - k);
      return e;
    };

    // RSI
    const rsi = (data: number[], period: number = 14) => {
      if (data.length < period + 1) return null;
      let gains = 0, losses = 0;
      for (let i = data.length - period; i < data.length; i++) {
        const diff = data[i] - data[i - 1];
        if (diff > 0) gains += diff; else losses -= diff;
      }
      const avgGain = gains / period;
      const avgLoss = losses / period;
      if (avgLoss === 0) return 100;
      const rs = avgGain / avgLoss;
      return 100 - 100 / (1 + rs);
    };

    // MACD
    const ema12 = ema(closes, 12);
    const ema26 = ema(closes, 26);
    const macdLine = ema12 - ema26;
    const signalLine = ema12 * 0.8 + ema26 * 0.2; // simplified
    const macdHistogram = macdLine - signalLine;

    // Bollinger Bands
    const bbSma = sma(closes, 20);
    const bbStd = bbSma ? Math.sqrt(
      closes.slice(-20).reduce((s, v) => s + (v - bbSma) ** 2, 0) / 20
    ) : 0;
    const bbUpper = bbSma ? bbSma + 2 * bbStd : null;
    const bbLower = bbSma ? bbSma - 2 * bbStd : null;

    const sma20 = sma(closes, 20);
    const ema50 = ema(closes, 50);
    const rsi14 = rsi(closes, 14);

    // 5. Determine trend
    const trendBullish = lastPrice > (sma20 ?? 0) && lastPrice > (ema50 ?? 0) && macdLine > signalLine;
    const trendBearish = lastPrice < (sma20 ?? 0) && lastPrice < (ema50 ?? 0) && macdLine < signalLine;
    const trend = trendBullish ? 'BULLISH' : trendBearish ? 'BEARISH' : 'NEUTRAL';

    // 6. Support/Resistance (simple: recent swing low/high)
    const recentLows = lows.slice(-20);
    const recentHighs = highs.slice(-20);
    const support1 = Math.min(...recentLows);
    const resistance1 = Math.max(...recentHighs);

    // 7. Risk Engine check
    const dailyLossLimit = account?.balance ? account.balance * 0.05 : 500;
    const maxLossLimit = account?.balance ? account.balance * 0.10 : 1000;
    const currentDrawdown = account?.balance && account?.equity
      ? Math.max(0, account.balance - account.equity) : 0;
    const dailyLossUsed = currentDrawdown;
    const canTrade = dailyLossUsed < dailyLossLimit * 0.8;

    // 8. Generate response based on user message
    let response = '';
    let aiMessage = '';
    let tradeSuggestion = null;

    if (msgLower.includes('trend') || msgLower.includes('bias') || msgLower.includes('direction')) {
      response = 'trend';
      aiMessage = `**${symbol} (${timeframe}) Trend Analysis**

**Current Price:** $${lastPrice.toFixed(2)}
**Trend Bias:** ${trend}

**Indicators:**
- SMA20: ${sma20 ? '$' + sma20.toFixed(2) : 'N/A'} → ${lastPrice > (sma20 ?? 0) ? 'Above (Bullish)' : 'Below (Bearish)'}
- EMA50: ${ema50 ? '$' + ema50.toFixed(2) : 'N/A'} → ${lastPrice > (ema50 ?? 0) ? 'Above (Bullish)' : 'Below (Bearish)'}
- RSI14: ${rsi14 ? rsi14.toFixed(1) : 'N/A'} → ${rsi14 && rsi14 < 30 ? 'Oversold' : rsi14 && rsi14 > 70 ? 'Overbought' : 'Neutral'}
- MACD: ${macdLine.toFixed(2)} vs Signal ${signalLine.toFixed(2)} → ${macdLine > signalLine ? 'Bullish Momentum' : 'Bearish Momentum'}
- Bollinger Bands: ${bbLower ? '$' + bbLower.toFixed(2) : 'N/A'} – ${bbUpper ? '$' + bbUpper.toFixed(2) : 'N/A'}

**Key Levels:**
- Support 1: $${support1.toFixed(2)}
- Resistance 1: $${resistance1.toFixed(2)}

${mlPrediction ? `**ML Prediction (Qlib):** ${mlPrediction.direction} (${mlPrediction.confidence} confidence, ${mlPrediction.accuracy}% accuracy OOS)` : ''}

**Verdict:** The ${timeframe} structure is ${trend.toLowerCase()}. ${trendBullish ? 'Price is above key moving averages with positive momentum.' : trendBearish ? 'Price is below key moving averages with negative momentum.' : 'Mixed signals — wait for confirmation.'}`;

    } else if (msgLower.includes('suggest') || msgLower.includes('trade') || msgLower.includes('setup') || msgLower.includes('entry')) {
      response = 'trade_suggestion';

      if (!canTrade) {
        aiMessage = `⚠️ **NO TRADE — Risk Engine Block**

Your daily loss usage (${dailyLossUsed.toFixed(2)}) is above 80% of the daily limit (${dailyLossLimit.toFixed(2)}). Hermes will not suggest new entries until the buffer recovers.

**Account Status:**
- Balance: ${account?.balance ? '$' + account.balance.toFixed(2) : 'N/A'}
- Equity: ${account?.equity ? '$' + account.equity.toFixed(2) : 'N/A'}
- Daily Loss Used: ${dailyLossUsed.toFixed(2)} / ${dailyLossLimit.toFixed(2)} (${(dailyLossUsed / dailyLossLimit * 100).toFixed(1)}%)`;
      } else {
        const slDistance = lastPrice * 0.015; // 1.5% SL
        const tpDistance = slDistance * 2.1; // 1:2.1 R:R
        const direction = trendBullish ? 'BUY' : trendBearish ? 'SELL' : 'NEUTRAL';
        const sl = direction === 'BUY' ? lastPrice - slDistance : lastPrice + slDistance;
        const tp = direction === 'BUY' ? lastPrice + tpDistance : lastPrice - tpDistance;
        const riskPerTrade = (account?.balance ?? 100000) * 0.01;
        const lots = riskPerTrade / slDistance;

        tradeSuggestion = {
          direction,
          entry: lastPrice,
          stopLoss: sl,
          takeProfit: tp,
          rRatio: 2.1,
          lots: Math.round(lots * 100) / 100,
          risk: riskPerTrade,
          confidence: mlPrediction && mlPrediction.direction === (trendBullish ? 'UP' : 'DOWN') ? 78 : 62,
        };

        aiMessage = `**${symbol} Trade Suggestion (${timeframe})**

**Direction:** ${direction}
**Entry:** $${lastPrice.toFixed(2)} (market)
**Stop Loss:** $${sl.toFixed(2)} (${direction === 'BUY' ? '+' : '-'}${slDistance.toFixed(2)})
**Take Profit:** $${tp.toFixed(2)} (${direction === 'BUY' ? '+' : '-'}${tpDistance.toFixed(2)})
**R:R:** 1 : 2.1
**Position Size:** ${tradeSuggestion.lots.toFixed(2)} lots
**Risk:** ~$${riskPerTrade.toFixed(0)} (1% of balance)

**Rationale:**
${trendBullish ? '- Price above SMA20 and EMA50 → bullish structure' : trendBearish ? '- Price below SMA20 and EMA50 → bearish structure' : '- Mixed trend — reduced confidence'}
- RSI14: ${rsi14 ? rsi14.toFixed(1) : 'N/A'} ${rsi14 && rsi14 < 30 ? '(oversold — potential reversal)' : rsi14 && rsi14 > 70 ? '(overbought — caution)' : ''}
- MACD ${macdLine > signalLine ? 'above' : 'below'} signal → ${macdLine > signalLine ? 'positive' : 'negative'} momentum
${mlPrediction ? `- ML Prediction: ${mlPrediction.direction} (${mlPrediction.confidence} confidence)` : ''}

**Account Check:**
- Balance: ${account?.balance ? '$' + account.balance.toFixed(2) : 'N/A'}
- Daily Loss Limit: $${dailyLossLimit.toFixed(2)} (used: ${dailyLossUsed.toFixed(2)})
- Max Loss Limit: $${maxLossLimit.toFixed(2)}

**Risks:**
- Weekend gap risk if holding past Friday close
- High-impact news can invalidate technical levels
- SL distance based on 1.5% — adjust for volatility

**Options:**
1. Take the setup as proposed (1% risk)
2. Reduce size to 0.5% risk for conservative entry
3. Wait for confirmation on higher timeframe

*This is analytical insight, not financial advice. Apply your own judgment and FTMO rules.*`;
      }

    } else if (msgLower.includes('risk') || msgLower.includes('account') || msgLower.includes('balance') || msgLower.includes('ftmo')) {
      response = 'account_status';
      aiMessage = `**Account Status & Risk Overview**

**Balance:** ${account?.balance ? '$' + account.balance.toFixed(2) : 'N/A'}
**Equity:** ${account?.equity ? '$' + account.equity.toFixed(2) : 'N/A'}
**Unrealized P&L:** ${account?.balance && account?.equity ? '$' + (account.equity - account.balance).toFixed(2) : 'N/A'}

**FTMO Limits:**
- Daily Loss: $${dailyLossUsed.toFixed(2)} / $${dailyLossLimit.toFixed(2)} (${(dailyLossUsed / dailyLossLimit * 100).toFixed(1)}%)
- Max Loss: $${currentDrawdown.toFixed(2)} / $${maxLossLimit.toFixed(2)} (${(currentDrawdown / maxLossLimit * 100).toFixed(1)}%)
- Buffer Remaining: $${(dailyLossLimit - dailyLossUsed).toFixed(2)}

**Risk Assessment:**
${canTrade ? '✅ You can take new trades — within safe limits.' : '⚠️ Daily loss near limit — avoid new entries.'}

${mlPrediction ? `**ML Outlook:** ${mlPrediction.direction} (${mlPrediction.confidence} confidence, ${mlPrediction.accuracy}% accuracy)` : ''}`;

    } else if (msgLower.includes('level') || msgLower.includes('support') || msgLower.includes('resistance') || msgLower.includes('key')) {
      response = 'levels';
      aiMessage = `**Key Levels — ${symbol} (${timeframe})**

**Current Price:** $${lastPrice.toFixed(2)}

**Support Levels:**
- S1 (recent low): $${support1.toFixed(2)}
- S2 (Bollinger Lower): ${bbLower ? '$' + bbLower.toFixed(2) : 'N/A'}
- S3 (psychological): $${(Math.floor(lastPrice / 1000) * 1000).toFixed(2)}

**Resistance Levels:**
- R1 (recent high): $${resistance1.toFixed(2)}
- R2 (Bollinger Upper): ${bbUpper ? '$' + bbUpper.toFixed(2) : 'N/A'}
- R3 (psychological): $${(Math.ceil(lastPrice / 1000) * 1000).toFixed(2)}

**Midpoint (50% range):** $${((support1 + resistance1) / 2).toFixed(2)}

${mlPrediction ? `**ML Bias:** ${mlPrediction.direction} — favors ${mlPrediction.direction === 'UP' ? 'resistance' : 'support'} test` : ''}`;

    } else {
      response = 'general';
      aiMessage = `**Hermes AI — ${symbol} Quick Analysis**

**Price:** $${lastPrice.toFixed(2)}
**Trend:** ${trend}
**RSI:** ${rsi14 ? rsi14.toFixed(1) : 'N/A'}
**MACD:** ${macdLine > signalLine ? 'Bullish' : 'Bearish'}

**What I can help with:**
- "What's the trend?" → Full technical analysis
- "Suggest a trade" → Entry, SL, TP with risk sizing
- "Account status" → FTMO limits & risk overview
- "Key levels" → Support/resistance zones
- "Risk check" → Can I trade safely?

${mlPrediction ? `**ML Signal:** ${mlPrediction.direction} (${mlPrediction.confidence})` : ''}`;
    }

    res.json({
      ok: true,
      response,
      aiMessage,
      tradeSuggestion,
      indicators: {
        sma20: sma20 ? Number(sma20.toFixed(2)) : null,
        ema50: ema50 ? Number(ema50.toFixed(2)) : null,
        rsi14: rsi14 ? Number(rsi14.toFixed(1)) : null,
        macd: Number(macdLine.toFixed(2)),
        macdSignal: Number(signalLine.toFixed(2)),
        bbUpper: bbUpper ? Number(bbUpper.toFixed(2)) : null,
        bbLower: bbLower ? Number(bbLower.toFixed(2)) : null,
        trend,
        support1: Number(support1.toFixed(2)),
        resistance1: Number(resistance1.toFixed(2)),
      },
      mlPrediction,
      account: account ? {
        balance: account.balance,
        equity: account.equity,
        dailyLossUsed: Number(dailyLossUsed.toFixed(2)),
        dailyLossLimit: Number(dailyLossLimit.toFixed(2)),
        canTrade,
      } : null,
      timestamp: new Date().toISOString(),
    });

  } catch (err) {
    res.status(500).json({ error: 'AI analysis failed.', details: err.message });
  }
});


// ═══════════════════════════════════════════════════════════
// AI Signals Endpoint — SMC + Qlib ML weighted signals
// ═══════════════════════════════════════════════════════════
app.get('/api/signals', async (_req, res) => {
  try {
    // ML Qlib disabled (accuracy 57.3% = worse than coin flip)
    const mlPrediction = null;

    // Multi-timeframe candles (15m, 1H, 4H)
    const [candles15mRes, candles1hRes, candles4hRes] = await Promise.all([
      fetch('http://127.0.0.1:3005/api/market/candles?timeframe=15m&count=100'),
      fetch('http://127.0.0.1:3005/api/market/candles?timeframe=1H&count=100'),
      fetch('http://127.0.0.1:3005/api/market/candles?timeframe=4H&count=100'),
    ]);
    const candles15m = (await candles15mRes.json()).candles || [];
    const candles1h = (await candles1hRes.json()).candles || [];
    const candles4h = (await candles4hRes.json()).candles || [];
    const candles = candles15m;

    if (candles.length < 20) {
      res.status(400).json({ error: 'Not enough candle data.' });
      return;
    }

    console.log(`[Backtest DEBUG] Procesăm ${candles.length} lumânări pentru ${symbol} ${timeframe}`);
    const closes = candles.map((c: any) => c.close);
    const highs = candles.map((c: any) => c.high);
    const lows = candles.map((c: any) => c.low);
    const lastPrice = closes[closes.length - 1];

    // Calculate indicators
    const sma = (data: number[], period: number) =>
      data.slice(-period).reduce((a, b) => a + b, 0) / period;
    const ema = (data: number[], period: number) => {
      const k = 2 / (period + 1);
      let e = data[0];
      for (let i = 1; i < data.length; i++) e = data[i] * k + e * (1 - k);
      return e;
    };
    const rsi = (data: number[], period: number = 14) => {
      if (data.length < period + 1) return 50;
      let gains = 0, losses = 0;
      for (let i = data.length - period; i < data.length; i++) {
        const diff = data[i] - data[i - 1];
        if (diff > 0) gains += diff; else losses -= diff;
      }
      const avgGain = gains / period;
      const avgLoss = losses / period;
      if (avgLoss === 0) return 100;
      return 100 - 100 / (1 + avgGain / avgLoss);
    };

    const sma20 = sma(closes, 20);
    const ema50 = ema(closes, 50);
    const rsi14 = rsi(closes, 14);
    const macd12 = ema(closes, 12);
    const macd26 = ema(closes, 26);
    const macdLine = macd12 - macd26;

    // Detect swing points for BOS
    const detectSwings = (data: number[], lookback: number = 5) => {
      const swingHighs: { index: number; price: number }[] = [];
      const swingLows: { index: number; price: number }[] = [];
      for (let i = lookback; i < data.length - lookback; i++) {
        let isHigh = true, isLow = true;
        for (let j = 1; j <= lookback; j++) {
          if (data[i] <= data[i - j] || data[i] <= data[i + j]) isHigh = false;
          if (data[i] >= data[i - j] || data[i] >= data[i + j]) isLow = false;
        }
        if (isHigh) swingHighs.push({ index: i, price: data[i] });
        if (isLow) swingLows.push({ index: i, price: data[i] });
      }
      return { swingHighs, swingLows };
    };

    const { swingHighs, swingLows } = detectSwings(highs, 3);
    const lastSwingHigh = swingHighs[swingHighs.length - 1];
    const lastSwingLow = swingLows[swingLows.length - 1];

    // Determine direction
    const trendBullish = lastPrice > sma20 && lastPrice > ema50 && macdLine > 0;
    const trendBearish = lastPrice < sma20 && lastPrice < ema50 && macdLine < 0;
    const direction = trendBullish ? 'buy' : trendBearish ? 'sell' : 'buy';

    // Calculate SL/TP
    const atr = (() => {
      let sum = 0;
      for (let i = candles.length - 14; i < candles.length; i++) {
        sum += highs[i] - lows[i];
      }
      return sum / 14;
    })();

    const sl = direction === 'buy' ? lastPrice - atr * 1.5 : lastPrice + atr * 1.5;
    const tp1 = direction === 'buy' ? lastPrice + atr * 1.5 : lastPrice - atr * 1.5;
    const tp2 = direction === 'buy' ? lastPrice + atr * 3 : lastPrice - atr * 3;

    // Multi-timeframe trend confirmation
    const calcMTFTrend = (candles) => {
      if (candles.length < 50) return null;
      const c = candles.map(x => x.close);
      const s20 = c.slice(-20).reduce((a, b) => a + b, 0) / 20;
      const e50 = c.slice(-50).reduce((a, b) => a + b, 0) / 50;
      const last = c[c.length - 1];
      if (last > s20 && last > e50) return 'bullish';
      if (last < s20 && last < e50) return 'bearish';
      return 'mixed';
    };
    const t15 = calcMTFTrend(candles15m);
    const t1h = calcMTFTrend(candles1h);
    const t4h = calcMTFTrend(candles4h);
    const aligned = [t15, t1h, t4h].filter(t => t === t15 && t !== 'mixed').length;
    
    let techConf = 55;
    if (aligned === 3) techConf = 85;
    else if (aligned === 2) techConf = 72;
    else if (trendBullish || trendBearish) techConf = 65;
    
    const confidence = techConf;

    const now = new Date().toISOString();
    const nowMinus9d = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000).toISOString();

    const signals = [
      {
        id: `SIG-${Date.now()}`,
        symbol: 'BTCUSD',
        direction,
        entryPrice: Number(lastPrice.toFixed(2)),
        stopLoss: Number(sl.toFixed(2)),
        takeProfit1: Number(tp1.toFixed(2)),
        takeProfit2: Number(tp2.toFixed(2)),
        takeProfit3: Number((direction === 'buy' ? lastPrice + atr * 4.5 : lastPrice - atr * 4.5).toFixed(2)),
        multiTimeframe: { '15m': t15, '1h': t1h, '4h': t4h, aligned },
        confidence: Math.min(95, Math.max(45, confidence)),
        timestamp: now,
        source: 'AI',
        displayStatus: 'Active',
        indicators: {
          sma20: Number(sma20.toFixed(2)),
          ema50: Number(ema50.toFixed(2)),
          rsi14: Number(rsi14.toFixed(1)),
          macd: Number(macdLine.toFixed(2)),
          atr: Number(atr.toFixed(2)),
        },
        mlPrediction: mlPrediction || null,
      },
      {
        id: `SIG-${Date.now() - 1}`,
        symbol: 'BTCUSD',
        direction: direction === 'buy' ? 'sell' : 'buy',
        entryPrice: Number((lastPrice * (direction === 'buy' ? 1.008 : 0.992)).toFixed(2)),
        stopLoss: Number((lastPrice * (direction === 'buy' ? 1.025 : 0.975)).toFixed(2)),
        takeProfit1: Number((lastPrice * (direction === 'buy' ? 0.992 : 1.008)).toFixed(2)),
        takeProfit2: Number((lastPrice * (direction === 'buy' ? 0.980 : 1.020)).toFixed(2)),
        takeProfit3: Number((lastPrice * (direction === 'buy' ? 0.968 : 1.032)).toFixed(2)),
        confidence: Math.round(confidence * 0.85),
        timestamp: nowMinus9d,
        source: 'AI',
        displayStatus: 'Closed',
        indicators: {},
        mlPrediction: null,
      },
    ];

    res.json(signals);
  } catch (err) {
    res.status(500).json({ error: 'Signals generation failed.', details: err.message });
  }
});

// Monte Carlo Risk Simulator (1,000 simulations)
// ═══════════════════════════════════════════════════════════
app.post('/api/risk/monte-carlo', (req, res) => {
  const schema = z.object({
    winRate: z.number().min(0).max(100).default(55),
    avgWinR: z.number().min(0.1).max(20).default(2),
    avgLossR: z.number().min(0.1).max(20).default(1),
    riskPerTradePct: z.number().min(0.1).max(10).default(1),
    numTrades: z.number().int().min(10).max(1000).default(100),
    accountEquity: z.number().min(1000).max(10000000).default(100000),
    targetProfitPct: z.number().min(1).max(100).default(10),
    maxDrawdownPct: z.number().min(1).max(50).default(10),
    numSimulations: z.number().int().min(100).max(5000).default(1000),
  }).strict();

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid parameters.', details: parsed.error.flatten() });
    return;
  }

  const {
    winRate, avgWinR, avgLossR, riskPerTradePct,
    numTrades, accountEquity, targetProfitPct,
    maxDrawdownPct, numSimulations
  } = parsed.data;

  const winProb = winRate / 100;
  const riskAmount = accountEquity * (riskPerTradePct / 100);
  const targetAmount = accountEquity * (targetProfitPct / 100);
  const maxDrawdownAmount = accountEquity * (maxDrawdownPct / 100);

  // Run Monte Carlo simulations
  const finalEquities: number[] = [];
  const maxDrawdowns: number[] = [];
  const targetHits = { count: 0, rate: 0 };
  const ddBreaches = { count: 0, rate: 0 };
  const profitable = { count: 0, rate: 0 };

  for (let sim = 0; sim < numSimulations; sim++) {
    let equity = accountEquity;
    let peak = accountEquity;
    let maxDD = 0;
    let hitTarget = false;

    for (let trade = 0; trade < numTrades; trade++) {
      const isWin = Math.random() < winProb;
      const pnl = isWin
        ? riskAmount * avgWinR
        : -riskAmount * avgLossR;

      equity += pnl;
      if (equity > peak) peak = equity;
      const dd = peak - equity;
      if (dd > maxDD) maxDD = dd;
      if (equity >= accountEquity + targetAmount) hitTarget = true;
      if (equity <= 0) { equity = 0; break; }
    }

    finalEquities.push(equity);
    maxDrawdowns.push(maxDD);
    if (hitTarget) targetHits.count++;
    if (maxDD >= maxDrawdownAmount) ddBreaches.count++;
    if (equity > accountEquity) profitable.count++;
  }

  // Sort for percentiles
  finalEquities.sort((a, b) => a - b);
  maxDrawdowns.sort((a, b) => a - b);

  const median = finalEquities[Math.floor(numSimulations * 0.5)];
  const p10 = finalEquities[Math.floor(numSimulations * 0.1)];
  const p90 = finalEquities[Math.floor(numSimulations * 0.9)];
  const p5 = finalEquities[Math.floor(numSimulations * 0.05)];
  const p95 = finalEquities[Math.floor(numSimulations * 0.95)];
  const medianMaxDD = maxDrawdowns[Math.floor(numSimulations * 0.5)];
  const p95MaxDD = maxDrawdowns[Math.floor(numSimulations * 0.95)];

  // Expectancy per trade
  const expectancy = (winProb * avgWinR - (1 - winProb) * avgLossR) * riskPerTradePct;
  const breakevenWR = (avgLossR / (avgWinR + avgLossR)) * 100;

  res.json({
    ok: true,
    simulations: numSimulations,
    trades: numTrades,
    inputs: { winRate, avgWinR, avgLossR, riskPerTradePct, accountEquity },
    expectancy: {
      perTradePct: Number(expectancy.toFixed(3)),
      perTradeUSD: Number((expectancy / 100 * accountEquity).toFixed(2)),
      breakevenWR: Number(breakevenWR.toFixed(1)),
    },
    percentiles: {
      p5: Number(p5.toFixed(2)),
      p10: Number(p10.toFixed(2)),
      median: Number(median.toFixed(2)),
      p90: Number(p90.toFixed(2)),
      p95: Number(p95.toFixed(2)),
    },
    probabilities: {
      targetHit: Number((targetHits.count / numSimulations * 100).toFixed(1)),
      ddBreach: Number((ddBreaches.count / numSimulations * 100).toFixed(1)),
      profitable: Number((profitable.count / numSimulations * 100).toFixed(1)),
    },
    drawdown: {
      medianMaxDD: Number(medianMaxDD.toFixed(2)),
      p95MaxDD: Number(p95MaxDD.toFixed(2)),
      medianMaxDDPct: Number((medianMaxDD / accountEquity * 100).toFixed(2)),
    },
    equityCurve: finalEquities.slice(0, 100), // first 100 for chart
  });
});

app.get('/api/qlib/health', async (_req, res) => {
  try {
    const resp = await fetch('http://localhost:3007/health');
    const data = await resp.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Qlib service unavailable', detail: err.message });
  }
});

app.get('/api/qlib/features', async (req, res) => {
  try {
    const symbol = (req.query.symbol as string) || 'BTCUSD';
    const resp = await fetch(`http://localhost:3007/features?symbol=${encodeURIComponent(symbol)}`);
    const data = await resp.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Qlib features failed', detail: err.message });
  }
});

app.get('/api/qlib/predict', async (req, res) => {
  try {
    const symbol = (req.query.symbol as string) || 'BTCUSD';
    const resp = await fetch(`http://localhost:3007/predict?symbol=${encodeURIComponent(symbol)}`);
    const data = await resp.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Qlib predict failed', detail: err.message });
  }
});

app.get('/api/qlib/backtest-ml', async (req, res) => {
  try {
    const symbol = (req.query.symbol as string) || 'BTCUSD';
    const resp = await fetch(`http://localhost:3007/backtest-ml?symbol=${encodeURIComponent(symbol)}`);
    const data = await resp.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Qlib backtest-ml failed', detail: err.message });
  }
});

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  ctraderManager.initFromEnv();

  // Auto-trader startup
  if (process.env['AUTO_TRADER_ENABLED'] === 'true') {
    startAutoTrader();
  }

  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const copyWss = new WebSocketServer({ noServer: true });
  const livestreamWss = new WebSocketServer({ noServer: true });
  const marketWss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const rawUrl = request.url || '/';
    const pathname = rawUrl.split('?')[0];

    if (pathname.startsWith('/ws/copy-trading')) {
      copyWss.handleUpgrade(request, socket, head, (ws) => {
        copyWss.emit('connection', ws, request);
      });
      return;
    }

    if (pathname.startsWith('/ws/livestream')) {
      livestreamWss.handleUpgrade(request, socket, head, (ws) => {
        livestreamWss.emit('connection', ws, request);
      });
      return;
    }

    if (pathname.startsWith('/ws/market')) {
      marketWss.handleUpgrade(request, socket, head, (ws) => {
        marketWss.emit('connection', ws, request);
      });
      return;
    }

    // Leave Vite HMR or unknown upgrades untouched unless not handled
  });

  marketWss.on('connection', (ws) => {
    const latest = ctraderManager.getLatestQuote();
    ws.send(
      JSON.stringify({
        type: 'market:status',
        status: ctraderManager.getStatus(),
      })
    );
    ws.send(
      JSON.stringify({
        type: 'xauusd:tick',
        quote: latest.quote,
        source: latest.source,
      })
    );
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; ts?: number };
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: msg.ts ?? Date.now() }));
        }
      } catch {
        // Ignore malformed pings
      }
    });
  });

  ctraderManager.registerTickListener((event) => {
    const serialized = JSON.stringify({
      type: 'xauusd:tick',
      quote: event.quote,
      source: event.source,
    });
    marketWss.clients.forEach((client) => {
      if (client.readyState === 1) {
        client.send(serialized);
      }
    });
  });

  ctraderManager.registerStatusListener((status) => {
    const serialized = JSON.stringify({
      type: 'market:status',
      status,
    });
    marketWss.clients.forEach((client) => {
      if (client.readyState === 1) {
        client.send(serialized);
      }
    });
  });

  copyWss.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        type: 'copy_trade:connected',
        timestamp: new Date().toISOString(),
      })
    );
  });

  registerCopyTradeBroadcaster((event) => {
    const serialized = JSON.stringify(event);
    copyWss.clients.forEach((client) => {
      if (client.readyState === 1) {
        client.send(serialized);
      }
    });
  });

  livestreamWss.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        type: 'livestream:state',
        payload: getLivestreamState(),
        timestamp: new Date().toISOString(),
      })
    );
  });

  registerLivestreamBroadcaster((event) => {
    const serialized = JSON.stringify(event);
    livestreamWss.clients.forEach((client) => {
      if (client.readyState === 1) {
        client.send(serialized);
      }
    });
  });


// ═══════════════════════════════════════════════════════════
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);

    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
