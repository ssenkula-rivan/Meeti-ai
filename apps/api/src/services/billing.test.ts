import { describe, it, expect } from 'vitest';
import { createHmac } from 'crypto';
import {
  billingReady,
  parseStripePrices,
  resolvePriceId,
  mapStripeStatus,
  unixDate,
  priceIdOf,
  slugFromMetadata,
  stripeClient,
  upsertSubscription,
  recordEvent,
  applySubscriptionObject,
  processWebhook,
  type BillingSettings,
} from './billing';
import { Queryable } from '@meeti/database';
import { AppError } from '../middleware/error-handler';

type Call = { text: string; params: any[] };

class FakeDb implements Queryable {
  calls: Call[] = [];
  constructor(private responder: (text: string) => any = () => null) {}
  async query(text: string, params: any[] = []) {
    this.calls.push({ text, params });
    return [];
  }
  async queryOne(text: string, params: any[] = []) {
    this.calls.push({ text, params });
    return this.responder(text);
  }
}

const settings: BillingSettings = {
  secretKey: 'sk_test_example',
  webhookSecret: 'whsec_example',
  currency: 'usd',
  successUrl: 'https://meeti.org.uk/dashboard/billing?checkout=success',
  cancelUrl: 'https://meeti.org.uk/dashboard/billing?checkout=cancelled',
};

describe('billing readiness', () => {
  it('needs both the api key and the webhook secret', () => {
    expect(billingReady({ ...settings, secretKey: '', webhookSecret: '' })).toBe(false);
    expect(billingReady({ ...settings, webhookSecret: '' })).toBe(false);
    expect(billingReady({ ...settings, secretKey: '' })).toBe(false);
    expect(billingReady(settings)).toBe(true);
  });

  it('refuses to build a client without an api key', () => {
    expect(() => stripeClient({ ...settings, secretKey: '' })).toThrowError(AppError);
    try {
      stripeClient({ ...settings, secretKey: '' });
    } catch (error) {
      expect((error as AppError).statusCode).toBe(501);
    }
  });
});

describe('stripe price ids on plans', () => {
  it('accepts an object or a JSON string and keeps only price_ values', () => {
    expect(parseStripePrices({ monthly: 'price_a', annual: 'price_b' })).toEqual({
      monthly: 'price_a',
      annual: 'price_b',
    });
    expect(parseStripePrices('{"monthly":"price_a","note":"x"}')).toEqual({ monthly: 'price_a' });
    expect(parseStripePrices('not json')).toEqual({});
    expect(parseStripePrices(null)).toEqual({});
    expect(parseStripePrices(['price_a'])).toEqual({});
  });

  it('resolves the interval or returns null', () => {
    const plan = { stripe_prices: { monthly: 'price_m' } };
    expect(resolvePriceId(plan, 'monthly')).toBe('price_m');
    expect(resolvePriceId(plan, 'annual')).toBeNull();
    expect(resolvePriceId(null, 'monthly')).toBeNull();
  });
});

describe('subscription state mapping', () => {
  it('collapses Stripe statuses onto the local CHECK constraint', () => {
    expect(mapStripeStatus('active')).toBe('active');
    expect(mapStripeStatus('trialing')).toBe('active');
    expect(mapStripeStatus('past_due')).toBe('past_due');
    expect(mapStripeStatus('unpaid')).toBe('past_due');
    expect(mapStripeStatus('incomplete')).toBe('past_due');
    expect(mapStripeStatus('paused')).toBe('paused');
    expect(mapStripeStatus('canceled')).toBe('expired');
    expect(mapStripeStatus('incomplete_expired')).toBe('expired');
    expect(mapStripeStatus('ACTIVE')).toBe('active');
    expect(mapStripeStatus(undefined)).toBe('past_due');
  });

  it('converts stripe unix seconds into dates', () => {
    expect(unixDate(1_700_000_000)?.toISOString()).toBe(new Date(1_700_000_000 * 1000).toISOString());
    expect(unixDate(0)).toBeNull();
    expect(unixDate(null)).toBeNull();
    expect(unixDate('nope')).toBeNull();
  });

  it('reads the price id and plan slug out of a subscription object', () => {
    const sub = {
      id: 'sub_1',
      status: 'active',
      customer: 'cus_1',
      metadata: { plan_slug: 'Pro' },
      items: { data: [{ price: { id: 'price_m', recurring: { interval: 'year' } } }] },
    };
    expect(priceIdOf(sub)).toBe('price_m');
    expect(priceIdOf({ items: { data: [{ price: 'price_x' }] } })).toBe('price_x');
    expect(priceIdOf({})).toBeNull();
    expect(slugFromMetadata(sub.metadata)).toBe('pro');
    expect(slugFromMetadata(null)).toBeNull();
    expect(slugFromMetadata({ plan_slug: '  ' })).toBeNull();
  });
});

describe('subscription persistence', () => {
  it('upserts on the provider subscription id and binds the plan', async () => {
    const db = new FakeDb(() => ({ id: 'row-1' }));
    const id = await upsertSubscription(db, {
      userId: 'user-1',
      planId: 'plan-1',
      providerSubscriptionId: 'sub_1',
      providerCustomerId: 'cus_1',
      status: 'active',
      currentPeriodStart: new Date(0),
      currentPeriodEnd: new Date(1000),
      cancelAt: null,
      cancelledAt: null,
    });

    expect(id).toBe('row-1');
    const insert = db.calls[0];
    expect(insert.text).toContain('ON CONFLICT (provider_subscription_id)');
    expect(insert.params).toEqual([
      'user-1',
      'plan-1',
      'active',
      new Date(0),
      new Date(1000),
      null,
      'sub_1',
      'cus_1',
    ]);
  });

  it('treats a conflicting billing event as a duplicate', async () => {
    const inserted = new FakeDb(() => ({ id: 'event-1' }));
    expect(
      await recordEvent(inserted, { providerEventId: 'evt_1', eventType: 'x', subscriptionId: null })
    ).toBe(true);
    expect(inserted.calls[0].text).toContain('ON CONFLICT (provider_event_id)');

    const duplicate = new FakeDb(() => null);
    expect(
      await recordEvent(duplicate, { providerEventId: 'evt_1', eventType: 'x', subscriptionId: null })
    ).toBe(false);
  });

  it('applies a stripe subscription and closes the user other active rows', async () => {
    const db = new FakeDb((text) => {
      if (text.includes('FROM plans WHERE slug')) return { id: 'plan-pro', slug: 'pro' };
      if (text.includes('ON CONFLICT (provider_subscription_id)')) return { id: 'row-9' };
      return null;
    });

    const reason = await applySubscriptionObject(
      db,
      {
        id: 'sub_9',
        status: 'active',
        customer: 'cus_9',
        metadata: { plan_slug: 'pro' },
        current_period_start: 1_700_000_000,
        current_period_end: 1_703_000_000,
      },
      'user-1'
    );

    expect(reason).toBeNull();
    const upsert = db.calls.find((c) => c.text.includes('ON CONFLICT (provider_subscription_id)'));
    expect(upsert?.params[0]).toBe('user-1');
    expect(upsert?.params[1]).toBe('plan-pro');
    expect(upsert?.params[2]).toBe('active');
    expect(upsert?.params[6]).toBe('sub_9');
    expect(upsert?.params[7]).toBe('cus_9');
    const closer = db.calls.find((c) => c.text.includes("status = 'cancelled'"));
    expect(closer?.params).toEqual(['user-1', 'row-9']);
  });

  it('refuses to write when the event cannot be tied to a user', async () => {
    const db = new FakeDb();
    const reason = await applySubscriptionObject(db, { id: 'sub_1', status: 'active' });
    expect(reason).toBe('missing_user_id');
    expect(db.calls).toHaveLength(0);
  });
});

describe('webhook intake', () => {
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'ping', data: { object: {} } });

  it('rejects an absent signature', async () => {
    await expect(processWebhook(new FakeDb(), settings, payload, undefined)).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it('rejects a forged signature instead of trusting the body', async () => {
    await expect(
      processWebhook(new FakeDb(), settings, payload, 't=1700000000,v1=deadbeef')
    ).rejects.toMatchObject({ statusCode: 400, message: 'Invalid Stripe signature.' });
  });

  it('reports unavailable when checkout is not configured', async () => {
    await expect(
      processWebhook(new FakeDb(), { ...settings, secretKey: '' }, payload, 't=1,v1=x')
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  const signed = (event: unknown) => {
    const body = JSON.stringify(event);
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', settings.webhookSecret).update(`${t}.${body}`).digest('hex');
    return { body, signature: `t=${t},v1=${v1}` };
  };

  it('applies a signed subscription update and links the audit row to the local id', async () => {
    const db = new FakeDb((text) => {
      if (text.includes('FROM billing_events WHERE provider_event_id')) return null;
      if (text.includes('FROM plans WHERE slug')) return { id: 'plan-pro', slug: 'pro' };
      if (text.includes('ON CONFLICT (provider_subscription_id)')) return { id: 'local-row-7' };
      if (text.includes('FROM subscriptions WHERE provider_subscription_id')) return { id: 'local-row-7' };
      return null;
    });
    const { body, signature } = signed({
      id: 'evt_sub_1',
      object: 'event',
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_1',
          object: 'subscription',
          status: 'active',
          customer: 'cus_1',
          metadata: { user_id: 'user-1', plan_slug: 'pro' },
          current_period_end: 1_703_000_000,
        },
      },
    });

    const result = await processWebhook(db, settings, body, signature);
    expect(result).toMatchObject({ handled: true, type: 'customer.subscription.updated', duplicate: false });

    const audit = db.calls.find((c) => c.text.includes('INTO billing_events'));
    expect(audit?.params[0]).toBe('local-row-7');
    expect(audit?.params[0]).not.toBe('sub_1');
    expect(audit?.params[1]).toBe('customer.subscription.updated');
    expect(audit?.params[5]).toBe('evt_sub_1');

    const upsert = db.calls.find((c) => c.text.includes('ON CONFLICT (provider_subscription_id)'));
    expect(upsert?.params).toEqual([
      'user-1',
      'plan-pro',
      'active',
      null,
      new Date(1_703_000_000 * 1000),
      null,
      'sub_1',
      'cus_1',
    ]);
  });

  it('treats a replayed event as a duplicate without writing again', async () => {
    const db = new FakeDb((text) => {
      if (text.includes('FROM billing_events WHERE provider_event_id')) return { seen: 1 };
      return null;
    });
    const { body, signature } = signed({
      id: 'evt_sub_1',
      object: 'event',
      type: 'customer.subscription.updated',
      data: { object: { id: 'sub_1', status: 'active', metadata: { user_id: 'user-1' } } },
    });

    const result = await processWebhook(db, settings, body, signature);
    expect(result).toMatchObject({ handled: true, duplicate: true });
    expect(db.calls).toHaveLength(1);
  });
});
