import { Request, Response, NextFunction } from 'express';
import { Database, Queryable } from '@meeti/database';
import { config } from '../config';
import { processWebhook } from '../services/billing';

const db: Queryable = new Database(config.database);

export async function stripeWebhookHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await processWebhook(db, config.billing, req.body, req.header('stripe-signature'));
    res.json({ received: true, ...result });
  } catch (error) {
    next(error);
  }
}
