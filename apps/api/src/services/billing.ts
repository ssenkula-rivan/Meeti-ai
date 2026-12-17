import Stripe from 'stripe';
import { Queryable } from '@meeti/database';
import { AppError } from '../middleware/error-handler';

export type BillingInterval = 'monthly' | 'annual';

export type LocalSubStatus = 'active' | 'cancelled' | 'past_due' | 'paused' | 'expired';

export interface BillingSettings {
  secretKey: string;
  webhookSecret: string;
  currency: string;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutUser {
  id: string;
  email: string;
  fullName?: string | null;
}

export interface SubscriptionState {
  userId: string;
  planId: string | null;
  providerSubscriptionId: string;
  providerCustomerId: string | null;
  status: LocalSubStatus;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  cancelAt: Date | null;
  cancelledAt: Date | null;
}

export interface WebhookResult {
  handled: boolean;
  type: string;
  duplicate: boolean;
  reason?: string;
}

const STRIPE_STATUS: Record<string, LocalSubStatus> = {
  incomplete: 'past_due',
  incomplete_expired: 'expired',
  past_due: 'past_due',
  unpaid: 'past_due',
  trialing: 'active',
  active: 'active',
  paused: 'paused',
  canceled: 'expired',
  cancelled: 'expired',
};

export function billingReady(settings: BillingSettings): boolean {
  return Boolean(settings.secretKey && settings.webhookSecret);
}

let cachedClient: { key: string; client: Stripe } | null = null;

export function stripeClient(settings: BillingSettings): Stripe {
  if (!settings.secretKey) {
    throw new AppError(501, 'Payment processing has not been configured on this server.');
  }
  if (!cachedClient || cachedClient.key !== settings.secretKey) {
    cachedClient = {
      key: settings.secretKey,
      client: new Stripe(settings.secretKey, {
        appInfo: { name: 'Meeti', url: 'https://meeti.org.uk' },
      }),
    };
  }
  return cachedClient.client;
}

export function parseStripePrices(raw: unknown): Record<string, string> {
  let value: any = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' && entry.startsWith('price_')) out[key] = entry;
  }
  return out;
}

export function resolvePriceId(plan: any, interval: BillingInterval): string | null {
  return parseStripePrices(plan?.stripe_prices)[interval] ?? null;
}

export function mapStripeStatus(status: unknown): LocalSubStatus {
  return STRIPE_STATUS[String(status ?? '').toLowerCase()] ?? 'past_due';
}

export function unixDate(value: unknown): Date | null {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000);
}

export function priceIdOf(subscription: any): string | null {
  const price = subscription?.items?.data?.[0]?.price;
  const id = typeof price === 'string' ? price : price?.id;
  return typeof id === 'string' && id.startsWith('price_') ? id : null;
}

export function slugFromMetadata(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const slug = (metadata as Record<string, unknown>).plan_slug;
  return typeof slug === 'string' && slug.trim() ? slug.trim().toLowerCase() : null;
}

export async function findPlan(db: Queryable, slug: string): Promise<any | null> {
  return db.queryOne<any>('SELECT id, slug FROM plans WHERE slug = $1', [slug]);
}

export async function resolvePlanForSubscription(db: Queryable, subscription: any): Promise<any | null> {
  const slug = slugFromMetadata(subscription?.metadata);
  if (slug) {
    const bySlug = await findPlan(db, slug);
    if (bySlug) return bySlug;
  }
  const priceId = priceIdOf(subscription);
  if (!priceId) return null;
  for (const interval of ['monthly', 'annual'] as BillingInterval[]) {
    const plan = await db.queryOne<any>(
      `SELECT id, slug FROM plans WHERE stripe_prices ->> $1 = $2 LIMIT 1`,
      [interval, priceId]
    );
    if (plan) return plan;
  }
  return null;
}

export async function findStoredCustomerId(db: Queryable, userId: string): Promise<string | null> {
  const row = await db.queryOne<any>(
    `SELECT provider_customer_id FROM subscriptions
     WHERE user_id = $1 AND provider = 'stripe' AND provider_customer_id IS NOT NULL
     ORDER BY created_at DESC LIMIT 1`,
    [userId]
  );
  return row?.provider_customer_id ?? null;
}

export async function rememberCustomerId(db: Queryable, userId: string, customerId: string): Promise<void> {
  await db.query(
    `UPDATE subscriptions SET provider_customer_id = $2, updated_at = NOW()
     WHERE user_id = $1 AND provider = 'stripe' AND provider_customer_id IS NULL`,
    [userId, customerId]
  );
}

export async function ensureCustomer(
  db: Queryable,
  stripe: Stripe,
  user: CheckoutUser
): Promise<string> {
  const stored = await findStoredCustomerId(db, user.id);
  if (stored) return stored;

  const known = await stripe.customers.list({ email: user.email, limit: 1 });
  const reusable = known.data.find((customer) => !customer.deleted);
  if (reusable) return reusable.id;

  const created = await stripe.customers.create({
    email: user.email,
    name: user.fullName || undefined,
    metadata: { user_id: user.id },
  });
  return created.id;
}

export async function startCheckout(
  db: Queryable,
  settings: BillingSettings,
  plan: any,
  user: CheckoutUser,
  interval: BillingInterval
): Promise<{ url: string; sessionId: string }> {
  if (!billingReady(settings)) {
    throw new AppError(
      501,
      `Checkout for ${plan?.name || 'that plan'} isn't available yet — payment processing has not been configured on this server. You can keep using Meeti's free features.`
    );
  }
  const priceId = resolvePriceId(plan, interval);
  if (!priceId) {
    throw new AppError(
      503,
      `${plan.name} has no ${interval} price set up yet, so checkout can't start. No payment was taken.`
    );
  }

  const stripe = stripeClient(settings);
  const customerId = await ensureCustomer(db, stripe, user);
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    client_reference_id: user.id,
    subscription_data: {
      metadata: { user_id: user.id, plan_slug: plan.slug, interval },
    },
    metadata: { user_id: user.id, plan_slug: plan.slug, plan_id: plan.id, interval },
    allow_promotion_codes: true,
    success_url: settings.successUrl,
    cancel_url: settings.cancelUrl,
  });

  if (!session.url) {
    throw new AppError(502, 'The payment provider did not return a checkout URL. No payment was taken.');
  }
  return { url: session.url, sessionId: session.id };
}

export async function startPortal(
  settings: BillingSettings,
  customerId: string
): Promise<{ url: string }> {
  if (!billingReady(settings)) {
    throw new AppError(501, "The billing portal isn't available yet on this server.");
  }
  if (!customerId) {
    throw new AppError(400, 'No billing account is linked to this workspace yet.');
  }
  const stripe = stripeClient(settings);
  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: settings.successUrl,
  });
  return { url: session.url };
}

export async function recordEvent(
  db: Queryable,
  event: {
    providerEventId: string;
    eventType: string;
    subscriptionId: string | null;
    amount?: number | null;
    currency?: string | null;
    status?: string | null;
    metadata?: Record<string, unknown>;
  }
): Promise<boolean> {
  const inserted = await db.queryOne<any>(
    `INSERT INTO billing_events
       (subscription_id, event_type, amount, currency, status, provider, provider_event_id, metadata)
     VALUES ($1, $2, $3, $4, $5, 'stripe', $6, $7)
     ON CONFLICT (provider_event_id) WHERE provider_event_id IS NOT NULL
     DO NOTHING
     RETURNING id`,
    [
      event.subscriptionId,
      event.eventType,
      event.amount ?? null,
      event.currency ?? null,
      event.status ?? null,
      event.providerEventId,
      JSON.stringify(event.metadata ?? {}),
    ]
  );
  return Boolean(inserted);
}

export async function upsertSubscription(db: Queryable, state: SubscriptionState): Promise<string | null> {
  const row = await db.queryOne<any>(
    `INSERT INTO subscriptions
       (user_id, plan_id, status, current_period_start, current_period_end, cancel_at,
        provider, provider_subscription_id, provider_customer_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'stripe', $7, $8, NOW(), NOW())
     ON CONFLICT (provider_subscription_id) WHERE provider_subscription_id IS NOT NULL
     DO UPDATE SET
       user_id = EXCLUDED.user_id,
       plan_id = COALESCE(EXCLUDED.plan_id, subscriptions.plan_id),
       status = EXCLUDED.status,
       current_period_start = COALESCE(EXCLUDED.current_period_start, subscriptions.current_period_start),
       current_period_end = COALESCE(EXCLUDED.current_period_end, subscriptions.current_period_end),
       cancel_at = COALESCE(EXCLUDED.cancel_at, subscriptions.cancel_at),
       cancelled_at = COALESCE(EXCLUDED.cancelled_at, subscriptions.cancelled_at),
       provider_customer_id = COALESCE(EXCLUDED.provider_customer_id, subscriptions.provider_customer_id),
       updated_at = NOW()
     RETURNING id`,
    [
      state.userId,
      state.planId,
      state.status,
      state.currentPeriodStart,
      state.currentPeriodEnd,
      state.cancelAt,
      state.providerSubscriptionId,
      state.providerCustomerId,
    ]
  );
  return row?.id ?? null;
}

export async function closeOtherActive(db: Queryable, userId: string, keepId: string | null): Promise<void> {
  await db.query(
    `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
     WHERE user_id = $1 AND provider = 'stripe' AND status = 'active' AND id <> COALESCE($2, id)`,
    [userId, keepId]
  );
}

export async function markByProviderId(
  db: Queryable,
  providerSubscriptionId: string,
  patch: { status: LocalSubStatus; cancelledAt?: Date | null }
): Promise<string | null> {
  const row = await db.queryOne<any>(
    `UPDATE subscriptions
     SET status = $2,
         cancelled_at = COALESCE($3, cancelled_at),
         updated_at = NOW()
     WHERE provider_subscription_id = $1
     RETURNING id`,
    [providerSubscriptionId, patch.status, patch.cancelledAt ?? null]
  );
  return row?.id ?? null;
}

function userIdFrom(...candidates: unknown[]): string | null {
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

export async function applySubscriptionObject(
  db: Queryable,
  subscription: any,
  fallbackUserId?: string | null
): Promise<string | null> {
  const providerSubscriptionId = typeof subscription?.id === 'string' ? subscription.id : null;
  if (!providerSubscriptionId) return 'missing_subscription_id';

  const userId = userIdFrom(subscription?.metadata?.user_id, fallbackUserId);
  if (!userId) return 'missing_user_id';

  const plan = await resolvePlanForSubscription(db, subscription);
  const status = mapStripeStatus(subscription?.status);
  const customerId = typeof subscription?.customer === 'string' ? subscription.customer : null;

  const id = await upsertSubscription(db, {
    userId,
    planId: plan?.id ?? null,
    providerSubscriptionId,
    providerCustomerId: customerId,
    status,
    currentPeriodStart: unixDate(subscription?.current_period_start),
    currentPeriodEnd: unixDate(subscription?.current_period_end),
    cancelAt: unixDate(subscription?.cancel_at),
    cancelledAt: status === 'expired' || status === 'cancelled' ? new Date() : null,
  });

  if (status === 'active') await closeOtherActive(db, userId, id);
  return null;
}

export async function seenEvent(db: Queryable, providerEventId: string): Promise<boolean> {
  const row = await db.queryOne<any>(
    'SELECT 1 AS seen FROM billing_events WHERE provider_event_id = $1 LIMIT 1',
    [providerEventId]
  );
  return Boolean(row);
}

export async function localSubscriptionId(db: Queryable, providerSubscriptionId: string | null): Promise<string | null> {
  if (!providerSubscriptionId) return null;
  const row = await db.queryOne<any>(
    'SELECT id FROM subscriptions WHERE provider_subscription_id = $1 LIMIT 1',
    [providerSubscriptionId]
  );
  return row?.id ?? null;
}

export async function processWebhook(
  db: Queryable,
  settings: BillingSettings,
  payload: Buffer | string,
  signature: string | undefined
): Promise<WebhookResult> {
  if (!billingReady(settings)) {
    throw new AppError(503, 'Payment webhooks are not configured on this server.');
  }
  if (!signature) {
    throw new AppError(400, 'Missing Stripe signature header.');
  }

  const stripe = stripeClient(settings);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(payload, signature, settings.webhookSecret);
  } catch {
    throw new AppError(400, 'Invalid Stripe signature.');
  }

  const type = event.type;
  const data: any = (event as any).data?.object ?? {};

  if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
    if (data.mode !== 'subscription' || !data.subscription) {
      return { handled: false, type, duplicate: false, reason: 'not_a_subscription_session' };
    }
    if (await seenEvent(db, event.id)) return { handled: true, type, duplicate: true };

    const providerSubscriptionId = typeof data.subscription === 'string' ? data.subscription : data.subscription?.id;
    const subscription = await stripe.subscriptions.retrieve(providerSubscriptionId);
    const userId = userIdFrom(data.client_reference_id, data.metadata?.user_id, subscription?.metadata?.user_id);
    const reason = await applySubscriptionObject(db, subscription, userId);
    if (userId && data.customer) await rememberCustomerId(db, userId, String(data.customer));
    await recordEvent(db, {
      providerEventId: event.id,
      eventType: type,
      subscriptionId: await localSubscriptionId(db, providerSubscriptionId),
      amount: data.amount_total ? data.amount_total / 100 : null,
      currency: data.currency ?? null,
      status: data.payment_status ?? null,
      metadata: { session_id: data.id, customer: data.customer },
    });
    return { handled: true, type, duplicate: false, reason: reason ?? undefined };
  }

  if (type === 'customer.subscription.created' || type === 'customer.subscription.updated') {
    if (await seenEvent(db, event.id)) return { handled: true, type, duplicate: true };
    const reason = await applySubscriptionObject(db, data);
    await recordEvent(db, {
      providerEventId: event.id,
      eventType: type,
      subscriptionId: await localSubscriptionId(db, typeof data.id === 'string' ? data.id : null),
      status: data.status ?? null,
      metadata: { plan: slugFromMetadata(data.metadata) },
    });
    return { handled: true, type, duplicate: false, reason: reason ?? undefined };
  }

  if (type === 'customer.subscription.deleted') {
    if (await seenEvent(db, event.id)) return { handled: true, type, duplicate: true };
    const providerSubscriptionId = typeof data.id === 'string' ? data.id : null;
    if (!providerSubscriptionId) {
      return { handled: true, type, duplicate: false, reason: 'missing_subscription_id' };
    }
    await markByProviderId(db, providerSubscriptionId, { status: 'expired', cancelledAt: new Date() });
    await recordEvent(db, {
      providerEventId: event.id,
      eventType: type,
      subscriptionId: await localSubscriptionId(db, providerSubscriptionId),
      status: 'expired',
      metadata: {},
    });
    return { handled: true, type, duplicate: false };
  }

  if (type === 'invoice.payment_failed') {
    if (await seenEvent(db, event.id)) return { handled: true, type, duplicate: true };
    const providerSubscriptionId = typeof data.subscription === 'string' ? data.subscription : data.subscription?.id;
    if (providerSubscriptionId) await markByProviderId(db, providerSubscriptionId, { status: 'past_due' });
    await recordEvent(db, {
      providerEventId: event.id,
      eventType: type,
      subscriptionId: await localSubscriptionId(db, providerSubscriptionId ?? null),
      amount: data.amount_due ? data.amount_due / 100 : null,
      currency: data.currency ?? null,
      status: 'open',
      metadata: { attempt: data.attempt_number },
    });
    return { handled: true, type, duplicate: false };
  }

  return { handled: false, type, duplicate: false, reason: 'unhandled_event_type' };
}
