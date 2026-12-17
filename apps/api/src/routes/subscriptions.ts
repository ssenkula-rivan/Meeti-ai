import { Router } from 'express';
import { Database } from '@meeti/database';
import { config } from '../config';
import { authenticate, AuthRequest } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';
import { getUsageService } from '../services/usage';
import {
  billingReady,
  findStoredCustomerId,
  startCheckout,
  startPortal,
  stripeClient,
  type BillingInterval,
} from '../services/billing';

const router = Router();
const db = new Database(config.database);
const usage = getUsageService(db);

router.get('/plans', async (req, res, next) => {
  try {
    const plans = await db.query(
      `SELECT id, name, slug, price_monthly, price_annual, limits, features
       FROM plans WHERE active = true ORDER BY price_monthly`
    );
    res.json(plans);
  } catch (error) {
    next(error);
  }
});

router.get('/subscription', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const plan = await usage.resolvePlan(req.userId!);
    res.json({
      plan_slug: plan.slug,
      plan_name: plan.name,
      price_monthly: plan.priceMonthly,
      status: plan.source === 'subscription' ? 'active' : 'free',
      source: plan.source,
      checkout_enabled: billingReady(config.billing),
    });
  } catch (error) {
    next(error);
  }
});

router.get('/usage-summary', authenticate, async (req: AuthRequest, res, next) => {
  try {
    res.json(await usage.summary(req.userId!));
  } catch (error) {
    next(error);
  }
});

router.get('/usage', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { startDate, endDate } = req.query;
    let query = 'SELECT resource_type, amount, unit, cost, metadata, recorded_at FROM usage_records WHERE user_id = $1';
    const params: any[] = [req.userId];
    if (startDate) {
      query += ' AND recorded_at >= $2';
      params.push(startDate);
    }
    if (endDate) {
      query += ' AND recorded_at <= $3';
      params.push(endDate);
    }
    query += ' ORDER BY recorded_at DESC';
    res.json(await db.query(query, params));
  } catch (error) {
    next(error);
  }
});

router.post('/subscription', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { planId } = req.body;
    if (!planId) throw new AppError(400, 'Plan ID is required');

    const plan = await db.queryOne<any>('SELECT * FROM plans WHERE id = $1', [planId]);
    if (!plan) throw new AppError(404, 'Plan not found');

    if (Number(plan.price_monthly || 0) > 0) {
      throw new AppError(
        402,
        billingReady(config.billing)
          ? `Upgrading to ${plan.name} needs a completed payment. Use Checkout to open a secure payment page — no access was granted yet.`
          : `Upgrading to ${plan.name} requires a completed payment. Online checkout isn't enabled yet, so no paid access was granted. Your free manual notes remain fully available.`
      );
    }

    await db.query(
      `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW()
       WHERE user_id = $1 AND status = 'active'`,
      [req.userId]
    );
    res.json({ message: 'Free plan is active. No payment required.', plan_slug: 'free', status: 'free' });
  } catch (error) {
    next(error);
  }
});

router.post('/subscription/cancel', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const subscription = await db.queryOne<any>(
      `SELECT * FROM subscriptions
       WHERE user_id = $1 AND status = 'active'
       ORDER BY created_at DESC LIMIT 1`,
      [req.userId]
    );
    if (!subscription) {
      return res.json({ message: 'No active paid subscription. You are on the Free plan.' });
    }

    const stripeManaged =
      subscription.provider === 'stripe' &&
      subscription.provider_subscription_id &&
      billingReady(config.billing);

    if (stripeManaged) {
      await stripeClient(config.billing).subscriptions.update(subscription.provider_subscription_id, {
        cancel_at_period_end: true,
      });
      await db.query(
        `UPDATE subscriptions
         SET cancel_at = COALESCE(cancel_at, current_period_end), updated_at = NOW()
         WHERE id = $1`,
        [subscription.id]
      );
      return res.json({
        message: 'Subscription cancelled. You keep access until the end of the current period.',
        ends_at: subscription.current_period_end,
        portal: true,
      });
    }

    await db.query(
      `UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [subscription.id]
    );
    res.json({ message: 'Subscription cancelled successfully' });
  } catch (error) {
    next(error);
  }
});

router.post('/portal', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const customerId = await findStoredCustomerId(db, req.userId!);
    res.json(await startPortal(config.billing, customerId ?? ''));
  } catch (error) {
    next(error);
  }
});

router.post('/checkout', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { planId, interval = 'monthly' } = req.body ?? {};
    if (!planId) throw new AppError(400, 'Plan ID is required');
    if (interval !== 'monthly' && interval !== 'annual') {
      throw new AppError(400, "Interval must be 'monthly' or 'annual'.");
    }

    const plan = await db.queryOne<any>(
      'SELECT * FROM plans WHERE id = $1 AND active = true',
      [planId]
    );
    if (!plan) throw new AppError(404, 'Plan not found');
    if (Number(plan.price_monthly || 0) <= 0) {
      throw new AppError(400, 'The Free plan has nothing to pay for — it is already active.');
    }

    const account = await db.queryOne<any>(
      `SELECT u.id, u.email, p.full_name
       FROM users u LEFT JOIN profiles p ON p.user_id = u.id
       WHERE u.id = $1`,
      [req.userId]
    );
    if (!account) throw new AppError(404, 'Account not found');

    const checkout = await startCheckout(db, config.billing, plan, {
      id: account.id,
      email: account.email,
      fullName: account.full_name,
    }, interval as BillingInterval);

    res.json(checkout);
  } catch (error) {
    next(error);
  }
});

export default router;
