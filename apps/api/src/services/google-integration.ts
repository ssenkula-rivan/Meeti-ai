import { OAuth2Client } from 'google-auth-library';
import { google } from 'googleapis';
import { Database } from '@meeti/database';
import { config } from '../config';
import { decryptSecret, encryptSecret } from '../lib/crypto';
import { logBookkeepingError, logGoogleError, mapGoogleError } from '../lib/google-error';
import { AppError } from '../middleware/error-handler';


export interface GoogleOAuthStatus {
  getIntegrationStatus(userId: string): Promise<{
    connected: boolean;
    scopes: string[];
    canUseDrive: boolean;
    canUseGmail: boolean;
    canUseCalendar: boolean;
  }>;
  hasRequiredScopes(userId: string, requiredScopes: string[]): Promise<boolean>;
}

export interface GoogleDriveWriter {
  saveToDrive(
    userId: string,
    meetingId: string,
    title: string,
    content: string,
    format?: 'doc' | 'pdf'
  ): Promise<string | null>;
}

export interface GoogleMailSender {
  sendEmail(
    userId: string,
    to: string[],
    subject: string,
    body: string,
    meetingId?: string
  ): Promise<boolean>;
}

export interface GoogleCalendarWriter {
  createCalendarEvent(
    userId: string,
    meetingId: string,
    title: string,
    description: string,
    startTime: Date,
    endTime: Date,
    attendees?: string[]
  ): Promise<{ htmlLink: string | null; eventId: string | null }>;
  attachNotesToCalendarEvent(
    userId: string,
    meetingId: string,
    calendarEventId: string,
    notes: string
  ): Promise<boolean>;
}

export interface IGoogleIntegrationService
  extends GoogleOAuthStatus,
    GoogleDriveWriter,
    GoogleMailSender,
    GoogleCalendarWriter {}


function disconnectedStatus() {
  return {
    connected: false,
    scopes: [] as string[],
    canUseDrive: false,
    canUseGmail: false,
    canUseCalendar: false,
  };
}


export class GoogleIntegrationService implements IGoogleIntegrationService {
  private db: Database;

  constructor() {
    this.db = new Database(config.database);
  }

  private async getOAuthClient(userId: string): Promise<OAuth2Client | null> {
    const oauthAccount = await this.db.queryOne(
      'SELECT * FROM oauth_accounts WHERE user_id = $1 AND provider = $2',
      [userId, 'google']
    );

    if (!oauthAccount) {
      return null;
    }

    const client = new OAuth2Client(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI
    );

    client.setCredentials({
      access_token: decryptSecret(oauthAccount.access_token) as string,
      refresh_token: decryptSecret(oauthAccount.refresh_token) as string,
    });

    if (oauthAccount.expires_at && new Date(oauthAccount.expires_at) < new Date()) {
      try {
        const { credentials } = await client.refreshAccessToken();
        await this.db.query(
          `UPDATE oauth_accounts 
           SET access_token = $1, refresh_token = COALESCE($2, refresh_token), expires_at = $3, updated_at = NOW()
           WHERE id = $4`,
          [
            encryptSecret(credentials.access_token) as string,
            encryptSecret(credentials.refresh_token),
            credentials.expiry_date ? new Date(credentials.expiry_date) : null,
            oauthAccount.id,
          ]
        );
      } catch (error) {
        throw mapGoogleError(
          'Your Google session has expired. Reconnect your Google account.',
          error,
        );
      }
    }

    return client;
  }

  async saveToDrive(userId: string, meetingId: string, title: string, content: string, format: 'doc' | 'pdf' = 'doc'): Promise<string | null> {
    const client = await this.getOAuthClient(userId);
    if (!client) {
      throw new AppError(409, 'Connect your Google account before exporting to Google Drive.');
    }

    const drive = google.drive({ version: 'v3', auth: client as any });

    let fileId: string | null = null;
    let webViewLink: string | null = null;

    try {
      const fileMetadata = {
        name: `${title}.${format === 'doc' ? 'docx' : 'pdf'}`,
        mimeType: format === 'doc' 
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf',
      };

      const media = {
        mimeType: format === 'doc'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf',
        body: content,
      };

      const file = await drive.files.create({
        requestBody: fileMetadata,
        media: media,
        fields: 'id,webViewLink',
      });

      fileId = file.data.id ?? null;
      webViewLink = file.data.webViewLink || null;
    } catch (error) {
      throw mapGoogleError('Failed to save to Google Drive', error);
    }

    if (fileId) {
      try {
        await this.db.query(
          `INSERT INTO exports (meeting_id, user_id, format, storage_path, status)
           VALUES ($1, $2, $3, $4, 'completed')`,
          [meetingId, userId, format, fileId]
        );
      } catch (error) {
        logBookkeepingError('drive export record', error);
      }
    }

    return webViewLink;
  }

  async sendEmail(
    userId: string,
    to: string[],
    subject: string,
    body: string,
    meetingId?: string
  ): Promise<boolean> {
    const client = await this.getOAuthClient(userId);
    if (!client) {
      throw new AppError(409, 'Connect your Google account before sending email.');
    }

    const gmail = google.gmail({ version: 'v1', auth: client as any });

    try {
      const emailContent = [
        `To: ${to.join(', ')}`,
        `Subject: ${subject}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        body,
      ].join('\r\n');

      const encodedEmail = Buffer.from(emailContent)
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

      await gmail.users.messages.send({
        userId: 'me',
        requestBody: {
          raw: encodedEmail,
        },
      });
    } catch (error) {
      throw mapGoogleError('Failed to send email via Gmail', error);
    }

    if (meetingId) {
      try {
        await this.db.query(
          `INSERT INTO exports (meeting_id, user_id, format, storage_path, status)
           VALUES ($1, $2, 'email', $3, 'completed')`,
          [meetingId, userId, to.join(', ')]
        );
      } catch (error) {
        logBookkeepingError('gmail export record', error);
      }
    }

    return true;
  }

  async createCalendarEvent(
    userId: string,
    meetingId: string,
    title: string,
    description: string,
    startTime: Date,
    endTime: Date,
    attendees?: string[]
  ): Promise<{ htmlLink: string | null; eventId: string | null }> {
    const client = await this.getOAuthClient(userId);
    if (!client) {
      throw new AppError(409, 'Connect your Google account before adding a calendar event.');
    }

    const calendar = google.calendar({ version: 'v3', auth: client as any });

    let eventId: string | null = null;
    let htmlLink: string | null = null;

    try {
      const event = {
        summary: title,
        description: description,
        start: {
          dateTime: startTime.toISOString(),
        },
        end: {
          dateTime: endTime.toISOString(),
        },
        attendees: attendees?.map(email => ({ email })),
      };

      const response = await calendar.events.insert({
        calendarId: 'primary',
        requestBody: event,
      });

      eventId = response.data.id ?? null;
      htmlLink = response.data.htmlLink || null;
    } catch (error) {
      throw mapGoogleError('Failed to create calendar event', error);
    }

    if (eventId) {
      try {
        await this.db.query(
          `INSERT INTO calendar_events (user_id, meeting_id, provider, external_id, title, start_time, end_time, synced_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
          [userId, meetingId, 'google', eventId, title, startTime, endTime]
        );
      } catch (error) {
        logBookkeepingError('calendar event record', error);
      }
    }

    return { htmlLink, eventId };
  }

  async attachNotesToCalendarEvent(
    userId: string,
    meetingId: string,
    calendarEventId: string,
    notes: string
  ): Promise<boolean> {
    const client = await this.getOAuthClient(userId);
    if (!client) {
      throw new AppError(409, 'Connect your Google account before updating a calendar event.');
    }

    const calendar = google.calendar({ version: 'v3', auth: client as any });

    try {
      const event = await calendar.events.get({
        calendarId: 'primary',
        eventId: calendarEventId,
      });

      const updatedDescription = `${event.data.description || ''}\n\n---\nMeeting Notes:\n${notes}`;

      await calendar.events.update({
        calendarId: 'primary',
        eventId: calendarEventId,
        requestBody: {
          ...event.data,
          description: updatedDescription,
        },
      });

      return true;
    } catch (error) {
      throw mapGoogleError('Failed to attach notes to calendar event', error);
    }
  }

  async hasRequiredScopes(userId: string, requiredScopes: string[]): Promise<boolean> {
    let client: OAuth2Client | null;
    try {
      client = await this.getOAuthClient(userId);
    } catch (error) {
      logGoogleError('scope check', error);
      return false;
    }
    if (!client) {
      return false;
    }

    try {
      const tokenInfo = await client.getTokenInfo(client.credentials.access_token as string);
      const grantedScopes = tokenInfo.scopes || [];
      
      return requiredScopes.every(scope => grantedScopes.includes(scope));
    } catch (error) {
      logGoogleError('scope check', error);
      return false;
    }
  }

  async getIntegrationStatus(userId: string): Promise<{
    connected: boolean;
    scopes: string[];
    canUseDrive: boolean;
    canUseGmail: boolean;
    canUseCalendar: boolean;
  }> {
    let client: OAuth2Client | null;
    try {
      client = await this.getOAuthClient(userId);
    } catch (error) {
      logGoogleError('integration status', error);
      return disconnectedStatus();
    }
    if (!client) {
      return disconnectedStatus();
    }

    try {
      const tokenInfo = await client.getTokenInfo(client.credentials.access_token as string);
      const scopes = tokenInfo.scopes || [];

      return {
        connected: true,
        scopes,
        canUseDrive: scopes.includes('https://www.googleapis.com/auth/drive.file'),
        canUseGmail: scopes.includes('https://www.googleapis.com/auth/gmail.send'),
        canUseCalendar: scopes.includes('https://www.googleapis.com/auth/calendar.events'),
      };
    } catch (error) {
      logGoogleError('integration status', error);
      return disconnectedStatus();
    }
  }
}
