import { Router } from 'express';
import { OAuth2Client } from 'google-auth-library';
import axios from 'axios';
import {
  Database,
  Queryable,
  UserRepository,
  IUserIdentityRepository,
  IUserProfileRepository,
} from '@meeti/database';
import { config } from '../config';
import { AppError } from '../middleware/error-handler';
import { authenticate, AuthRequest } from '../middleware/auth';
import jwt from 'jsonwebtoken';
import { encryptSecret } from '../lib/crypto';

const router = Router();
const db: Queryable = new Database(config.database);
const userRepo: IUserIdentityRepository & Pick<IUserProfileRepository, 'createProfile'> =
  new UserRepository(db);

const googleClient = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

router.get('/google/url', (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID) {
    throw new AppError(500, 'Google OAuth not configured');
  }

  const state = Math.random().toString(36).substring(2, 15);
  const requestedScopes = req.query.scopes as string || 'basic';
  
  let scopes = [
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
  ];
  
  if (requestedScopes === 'full' || requestedScopes === 'drive') {
    scopes.push('https://www.googleapis.com/auth/drive.file');
  }
  if (requestedScopes === 'full' || requestedScopes === 'gmail') {
    scopes.push('https://www.googleapis.com/auth/gmail.send');
  }
  if (requestedScopes === 'full' || requestedScopes === 'calendar') {
    scopes.push('https://www.googleapis.com/auth/calendar.events');
  }
  
  const authUrl = googleClient.generateAuthUrl({
    access_type: 'offline',
    scope: scopes,
    state,
  });

  res.json({ authUrl, state });
});

router.post('/google/callback', async (req, res, next) => {
  try {
    const { code } = req.body;

    if (!code) {
      throw new AppError(400, 'Authorization code is required');
    }

    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      throw new AppError(500, 'Google OAuth not configured');
    }

    const { tokens } = await googleClient.getToken(code);
    googleClient.setCredentials(tokens);

    const userInfoResponse = await axios.get(
      'https://www.googleapis.com/oauth2/v2/userinfo',
      {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
        },
      }
    );

    const googleUser = userInfoResponse.data;
    const email = googleUser.email;
    const googleId = googleUser.id;

    const existingOAuth = await db.queryOne(
      'SELECT * FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2',
      ['google', googleId]
    );

    tokens.access_token = encryptSecret(tokens.access_token) as string;
    if (tokens.refresh_token) tokens.refresh_token = encryptSecret(tokens.refresh_token) as string;

    let user;
    let isNewUser = false;

    if (existingOAuth) {
      user = await userRepo.findById(existingOAuth.user_id);
      if (!user) {
        throw new AppError(404, 'User not found');
      }

      await db.query(
        `UPDATE oauth_accounts 
         SET access_token = $1, refresh_token = $2, expires_at = $3, updated_at = NOW()
         WHERE id = $4`,
        [tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null, existingOAuth.id]
      );
    } else {
      const existingUser = await userRepo.findByEmail(email);
      
      if (existingUser) {
        user = existingUser;
        await db.query(
          `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, access_token, refresh_token, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [user.id, 'google', googleId, tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null]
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
          `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, access_token, refresh_token, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [user.id, 'google', googleId, tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null]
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

    const token = jwt.sign({ userId: user.id }, config.jwt.secret, { expiresIn: '7d' });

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
    console.error('Google OAuth error:', error);
    next(error);
  }
});

router.post('/google/connect', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { code } = req.body;

    if (!code) {
      throw new AppError(400, 'Authorization code is required');
    }

    const { tokens } = await googleClient.getToken(code);
    googleClient.setCredentials(tokens);

    const userInfoResponse = await axios.get(
      'https://www.googleapis.com/oauth2/v2/userinfo',
      {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
        },
      }
    );

    const googleUser = userInfoResponse.data;
    const googleId = googleUser.id;

    const existingOAuth = await db.queryOne(
      'SELECT * FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2',
      ['google', googleId]
    );

    if (existingOAuth && existingOAuth.user_id !== req.userId) {
      throw new AppError(400, 'This Google account is already linked to another user');
    }

    tokens.access_token = encryptSecret(tokens.access_token) as string;
    if (tokens.refresh_token) tokens.refresh_token = encryptSecret(tokens.refresh_token) as string;

    if (existingOAuth) {
      await db.query(
        `UPDATE oauth_accounts 
         SET access_token = $1, refresh_token = $2, expires_at = $3, updated_at = NOW()
         WHERE id = $4`,
        [tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null, existingOAuth.id]
      );
    } else {
      await db.query(
        `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, access_token, refresh_token, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [req.userId, 'google', googleId, tokens.access_token, tokens.refresh_token, tokens.expiry_date ? new Date(tokens.expiry_date) : null]
      );
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Google connect error:', error);
    next(error);
  }
});

router.delete('/google', authenticate, async (req: AuthRequest, res, next) => {
  try {
    await db.query(
      'DELETE FROM oauth_accounts WHERE user_id = $1 AND provider = $2',
      [req.userId, 'google']
    );

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

router.get('/accounts', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const accounts = await db.query(
      'SELECT provider, provider_user_id, created_at FROM oauth_accounts WHERE user_id = $1',
      [req.userId]
    );

    res.json({ accounts });
  } catch (error) {
    next(error);
  }
});

export { router as oauthRouter };
