import axios from 'axios';
import { config } from '../config';

export interface SmsSender {
  isConfigured(): boolean;
  send(to: string, body: string): Promise<void>;
}

export class SmsService implements SmsSender {
  private endpoint = 'https://api.twilio.com/2010-04-01/Accounts';

  isConfigured(): boolean {
    return Boolean(config.sms.accountSid && config.sms.authToken && config.sms.from);
  }

  async send(to: string, body: string): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error('SMS delivery is not configured on this server.');
    }

    const { accountSid, authToken, from } = config.sms;
    const url = `${this.endpoint}/${encodeURIComponent(accountSid)}/Messages.json`;

    try {
      await axios.post(
        url,
        new URLSearchParams({ To: to, From: from, Body: body }).toString(),
        {
          auth: { username: accountSid, password: authToken },
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: 10_000,
        }
      );
    } catch (err: any) {
      const status = err?.response?.status;
      throw new Error(
        status ? `SMS provider rejected the message (${status}).` : 'SMS provider could not be reached.'
      );
    }
  }
}

export const smsService: SmsService = new SmsService();
