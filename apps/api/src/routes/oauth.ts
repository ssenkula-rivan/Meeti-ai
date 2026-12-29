import { Router } from 'express';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import axios from 'axios';
import {
  Database,
  Queryable,
  UserRepository,
  OAuthStateRepository,
  OAuthState,
  OAuthFlowPurpose,
  IUserIdentityRepository,
  IUserProfileRepository,
  IOAuthStateRepository,
} from '@meeti/database';
import { config } from '../config';
import { AppError } from '../middleware/error-handler';
import { authenticate, AuthRequest } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import jwt from 'jsonwebtoken';
import { isRevokedCredential, parseCredential } from '../services/session-revocation';
import { decryptSecret, encryptSecret } from '../lib/crypto';

const router = Router();
const db: Queryable = new Database(config.database);
const userRepo: IUserIdentityRepository & Pick<IUserProfileRepository, 'createProfile'> =
  new UserRepository(db);
const oauthStateRepo: IOAuthStateRepository = new OAuthStateRepository(db);

const googleClient = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

const STATE_TTL_MS = 10 * 60 * 1000;
const PURGE_INTERVAL_MS = 15 * 60 * 1000;
let lastPurgeAt = 0;

const googleLimit = rateLimit({
  name: 'google',
  windowMs: config.security.rateLimit.googleWindowMs,
  max: config.security.rateLimit.googleMax,
  message: 'Too many Google authorisation attempts. Please try again later.',
  failOpen: false,
});

function hashState(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function challengeFrom(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function resolveRequester(req: { headers: Record<string, unknown> }): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  try {
    const payload = jwt.verify(header.slice(7).trim(), config.jwt.secret) as Record<string, unknown>;
    const credential = parseCredential({
      userId: payload.userId,
      iat: payload.iat,
      exp: payload.exp,
      jti: payload.jti,
    });
    if (!credential || isRevokedCredential(credential)) return null;
    return credential.userId;
  } catch {
    return null;
  }
}

async function consumeState(
  rawState: unknown,
  purpose: OAuthFlowPurpose,
  userId?: string | null
): Promise<OAuthState> {
  if (typeof rawState !== 'string' || rawState.length < 16) {
    throw new AppError(400, 'Missing OAuth state. Start the Google flow again.');
  }
  const row = await oauthStateRepo.consume(hashState(rawState), purpose, userId);
  if (!row) {
    throw new AppError(400, 'That Google authorisation link was expired or already used. Start again.');
  }
  return row;
}

function logOAuthFailure(scope: string, error: unknown): void {
  const err = error as { response?: { status?: number }; message?: string };
  const status = err?.response?.status ? ` (HTTP ${err.response.status})` : '';
  const reason = String(err?.message || 'unknown error')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/([?&]token=)\S+/gi, '$1[redacted]');
  console.error(`${scope}: ${reason.slice(0, 200)}${status}`);
}

const GOOGLE_PROFILE_SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
];

const GOOGLE_CAPABILITY_SCOPES: Record<string, string> = {
  drive: 'https://www.googleapis.com/auth/drive.file',
  gmail: 'https://www.googleapis.com/auth/gmail.send',
  calendar: 'https://www.googleapis.com/auth/calendar.events',
};

function parseCapabilities(requested: string): string[] {
  const tokens = String(requested || '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.includes('full')) return Object.keys(GOOGLE_CAPABILITY_SCOPES);
  return [...new Set(tokens.filter((token) => token in GOOGLE_CAPABILITY_SCOPES))];
}

function googleScopes(requested: string): string[] {
  return [
    ...GOOGLE_PROFILE_SCOPES,
    ...parseCapabilities(requested).map((capability) => GOOGLE_CAPABILITY_SCOPES[capability]),
  ];
}

async function fetchGoogleIdentity(accessToken: string): Promise<any> {
  let response;
  try {
    response = await axios.get('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch (error) {
    logOAuthFailure('Google identity lookup failed', error);
    throw new AppError(400, 'Google rejected this sign-in. Please start again.');
  }
  const identity = response.data;
  if (!identity?.id || !identity?.email) {
    throw new AppError(502, 'Google did not return an account identity.');
  }
  if (identity.verified_email !== true) {
    throw new AppError(403, 'Google reports this email address as unverified, so it cannot be used.');
  }
  return identity;
}

async function redeemCode(issued: OAuthState, code: string): Promise<any> {
  try {
    const result = issued.code_verifier
      ? await googleClient.getToken({ code, codeVerifier: issued.code_verifier })
      : await googleClient.getToken(code);
    googleClient.setCredentials(result.tokens);
    return result.tokens;
  } catch (error) {
    logOAuthFailure('Google code exchange failed', error);
    throw new AppError(400, 'Google refused this authorisation code. Please start the sign-in again.');
  }
}

router.get('/google/url', googleLimit, async (req, res, next) => {
  try {
    if (!process.env.GOOGLE_CLIENT_ID) {
      throw new AppError(500, 'Google OAuth not configured');
    }

    // The caller declares which flow it is starting. Token presence must not silently
    // turn a sign-in into a connect: /google/callback only consumes 'login' states.
    const requestedFlow = String(req.query.flow || 'login');
    if (requestedFlow !== 'login' && requestedFlow !== 'connect') {
      throw new AppError(400, 'Unknown Google flow');
    }
    const purpose: OAuthFlowPurpose = requestedFlow as OAuthFlowPurpose;
    const requestedScopes = (req.query.scopes as string) || 'basic';

    // oauth_states.user_id carries a foreign key, so a session whose account has since
    // been deleted would fail the insert with a 500 and block the user with a message
    // that blames the server. Reject it as an expired session instead.
    let requester: string | null = null;
    if (purpose === 'connect') {
      requester = resolveRequester(req);
      if (!requester) {
        throw new AppError(401, 'Sign in to Meeti before connecting Google.');
      }
      if (!(await userRepo.findById(requester))) {
        throw new AppError(401, 'Your Meeti session is no longer valid. Sign in again.');
      }
    }

    const scopes = googleScopes(requestedScopes);
    const state = randomBytes(24).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');

    await oauthStateRepo.issue({
      stateHash: hashState(state),
      purpose,
      userId: requester,
      scopes: requestedScopes,
      codeVerifier,
      expiresAt: new Date(Date.now() + STATE_TTL_MS),
    });

    if (Date.now() - lastPurgeAt > PURGE_INTERVAL_MS) {
      lastPurgeAt = Date.now();
      oauthStateRepo.purgeExpired().catch(() => undefined);
    }

    const authUrl = googleClient.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: scopes,
      state,
      code_challenge: challengeFrom(codeVerifier),
      code_challenge_method: CodeChallengeMethod.S256,
    });

    res.json({ authUrl, state });
  } catch (error) {
    logOAuthFailure('Google auth url error', error);
    next(error);
  }
});

router.post('/google/callback', googleLimit, async (req, res, next) => {
  try {
    const { code, state } = req.body || {};

    if (!code) {
      throw new AppError(400, 'Authorization code is required');
    }

    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      throw new AppError(500, 'Google OAuth not configured');
    }

    const issued = await consumeState(state, 'login');

    const tokens = await redeemCode(issued, code);

    const googleUser = await fetchGoogleIdentity(tokens.access_token as string);
    const email = String(googleUser.email).toLowerCase();
    const googleId = String(googleUser.id);

    const existingOAuth = await db.queryOne(
      'SELECT * FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2',
      ['google', googleId]
    );

    tokens.access_token = encryptSecret(tokens.access_token) as string;
    if (tokens.refresh_token) tokens.refresh_token = encryptSecret(tokens.refresh_token) as string;
    const grantedScope = typeof tokens.scope === 'string' ? tokens.scope : googleScopes(issued.scopes || 'basic').join(' ');

    let user;
    let isNewUser = false;

    if (existingOAuth) {
      user = await userRepo.findById(existingOAuth.user_id);
      if (!user) {
        throw new AppError(404, 'User not found');
      }

      await db.query(
        `UPDATE oauth_accounts 
         SET access_token = $1, refresh_token = $2, expires_at = $3, scope = $4, updated_at = NOW()
         WHERE id = $5`,
        [tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null, grantedScope, existingOAuth.id]
      );
    } else {
      const existingUser = await userRepo.findByEmail(email);

      if (existingUser) {
        user = existingUser;

        // fetchGoogleIdentity already refused any address Google reports as unverified,
        // so Google has proven control of this mailbox - the same proof an email
        // verification code is meant to give us. Refusing the link here locked the real
        // owner out of their own account and bounced them back to the sign in page.
        if (user.email_verified !== true) {
          await userRepo.setEmailVerified(user.id, true);
          user = { ...user, email_verified: true };
        }

        await db.query(
          `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, access_token, refresh_token, expires_at, scope)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [user.id, 'google', googleId, tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null, grantedScope]
        );
      } else {
        user = await userRepo.create(email);
        isNewUser = true;

        await userRepo.createProfile(user.id, {
          full_name: googleUser.name,
          profile_photo_url: googleUser.picture,
          user_id: user.id,
          preferred_language: 'en',
          output_language: 'en',
          date_format: 'YYYY-MM-DD',
          time_format: '24h',
        });

        await db.query(
          `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, access_token, refresh_token, expires_at, scope)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [user.id, 'google', googleId, tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null, grantedScope]
        );

        await db.query('UPDATE users SET email_verified = true WHERE id = $1', [user.id]);
      }
    }

    if (googleUser.picture) {
      await db.query(
        `UPDATE profiles SET profile_photo_url = $2
         WHERE user_id = $1 AND (profile_photo_url IS NULL OR profile_photo_url = '')`,
        [user.id, googleUser.picture]
      );
    }

    await userRepo.updateLastActive(user.id);

    const token = jwt.sign({ userId: user.id }, config.jwt.secret, { expiresIn: '7d', jwtid: randomUUID() });

    res.json({
      user: {
        id: user.id,
        email: user.email,
        emailVerified: user.email_verified,
      },
      token,
      isNewUser,
    });
  } catch (error) {
    logOAuthFailure('Google OAuth error', error);
    next(error);
  }
});

router.post('/google/connect', authenticate, googleLimit, async (req: AuthRequest, res, next) => {
  try {
    const { code, state } = req.body || {};

    if (!code) {
      throw new AppError(400, 'Authorization code is required');
    }

    const issued = await consumeState(state, 'connect', req.userId);

    const tokens = await redeemCode(issued, code);

    const googleUser = await fetchGoogleIdentity(tokens.access_token as string);
    const googleId = String(googleUser.id);

    const existingOAuth = await db.queryOne(
      'SELECT * FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2',
      ['google', googleId]
    );

    if (existingOAuth && existingOAuth.user_id !== req.userId) {
      throw new AppError(400, 'This Google account is already linked to another user');
    }

    tokens.access_token = encryptSecret(tokens.access_token) as string;
    if (tokens.refresh_token) tokens.refresh_token = encryptSecret(tokens.refresh_token) as string;
    const grantedScope = typeof tokens.scope === 'string' ? tokens.scope : null;

    if (existingOAuth) {
      await db.query(
        `UPDATE oauth_accounts 
         SET access_token = $1, refresh_token = $2, expires_at = $3, scope = $4, updated_at = NOW()
         WHERE id = $5`,
        [tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null, grantedScope, existingOAuth.id]
      );
    } else {
      await db.query(
        `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, access_token, refresh_token, expires_at, scope)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [req.userId, 'google', googleId, tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null, grantedScope]
      );
    }

    res.json({ success: true });
  } catch (error) {
    logOAuthFailure('Google connect error', error);
    next(error);
  }
});

router.delete('/google', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const account = await db.queryOne(
      'SELECT * FROM oauth_accounts WHERE user_id = $1 AND provider = $2',
      [req.userId, 'google']
    );

    let revoked = false;
    const refreshToken = account?.refresh_token ? decryptSecret(account.refresh_token) : '';
    const accessToken = account?.access_token ? decryptSecret(account.access_token) : '';

    if (refreshToken || accessToken) {
      try {
        const revoker = new OAuth2Client(
          process.env.GOOGLE_CLIENT_ID,
          process.env.GOOGLE_CLIENT_SECRET,
          process.env.GOOGLE_REDIRECT_URI
        );
        await revoker.revokeToken(refreshToken || accessToken);
        revoked = true;
      } catch (error) {
        logOAuthFailure('Google token revoke skipped', error);
      }
    }

    await db.query(
      'DELETE FROM oauth_accounts WHERE user_id = $1 AND provider = $2',
      [req.userId, 'google']
    );

    res.json({ success: true, revoked });
  } catch (error) {
    next(error);
  }
});

router.get('/accounts', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const accounts = await db.query(
      'SELECT provider, provider_user_id, scope, created_at FROM oauth_accounts WHERE user_id = $1',
      [req.userId]
    );

    res.json({ accounts });
  } catch (error) {
    next(error);
  }
});

export { router as oauthRouter };
