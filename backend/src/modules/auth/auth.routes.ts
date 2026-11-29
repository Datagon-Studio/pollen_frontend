import { Router } from 'express';
import { requestStaffPasswordReset } from './staff-password-reset.service.js';
import { requestAppPasswordReset } from './app-password-reset.service.js';
import {
  getAdminFrontendUrl,
  isAllowedAdminOrigin,
} from '../../shared/utils/frontend-url.js';
import { authenticateToken, type AuthenticatedRequest } from '../../shared/middleware/auth.middleware.js';
import { auditService } from '../../shared/services/audit.service.js';
import { supabase } from '../../shared/supabase/client.js';

export const authRoutes = Router();

/**
 * Public bridge for staff invite / reset emails.
 * Lands on a host that always resolves (app.pollean.com), then redirects to the
 * admin portal for this environment (Origin hint, ADMIN_FRONTEND_URL, or Vercel).
 */
authRoutes.get('/admin-password-setup', (req, res) => {
  const tokenHash = typeof req.query.token_hash === 'string' ? req.query.token_hash : '';
  const type = typeof req.query.type === 'string' ? req.query.type : 'recovery';
  const originHint = typeof req.query.origin === 'string' ? req.query.origin : null;

  if (!tokenHash) {
    res.status(400).type('text').send('This password setup link is missing its token.');
    return;
  }

  if (type !== 'recovery' && type !== 'invite') {
    res.status(400).type('text').send('This password setup link is invalid.');
    return;
  }

  const portalOrigin =
    originHint && isAllowedAdminOrigin(originHint)
      ? originHint
      : getAdminFrontendUrl(originHint);

  const params = new URLSearchParams({
    token_hash: tokenHash,
    type,
  });
  res.redirect(302, `${portalOrigin.replace(/\/$/, '')}/reset-password?${params.toString()}`);
});

function readEmailAndOrigin(req: { body?: unknown; headers: { origin?: string } }): {
  email: string;
  origin: string | null;
} {
  const body = (req.body || {}) as { email?: unknown; origin?: unknown };
  const email = typeof body.email === 'string' ? body.email : '';
  const origin =
    typeof body.origin === 'string'
      ? body.origin
      : typeof req.headers.origin === 'string'
        ? req.headers.origin
        : null;
  return { email, origin };
}

/** Public. Staff password reset for admin.pollean (no session required). */
authRoutes.post('/forgot-password', async (req, res) => {
  try {
    const { email, origin } = readEmailAndOrigin(req);
    const result = await requestStaffPasswordReset(email, origin);

    if (!result.success) {
      res.status(result.status).json({ success: false, error: result.error });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Staff password reset] Unexpected error:', error);
    res.status(500).json({
      success: false,
      error: 'Could not send the reset email. Try again in a few minutes.',
    });
  }
});

/** Public. Group-app password reset for app.pollean (no session required). */
authRoutes.post('/app-forgot-password', async (req, res) => {
  try {
    const { email, origin } = readEmailAndOrigin(req);
    const result = await requestAppPasswordReset(email, origin);

    if (!result.success) {
      res.status(result.status).json({ success: false, error: result.error });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[App password reset] Unexpected error:', error);
    res.status(500).json({
      success: false,
      error: 'Could not send the reset email. Try again in a few minutes.',
    });
  }
});

/** Login / logout / failed login for the audit trail. Failed login is public. */
authRoutes.post('/access-event', (req, res, next) => {
  if (req.body?.event === 'login_failed') {
    next();
    return;
  }
  authenticateToken(req, res, next);
}, async (req, res) => {
  try {
    const event = req.body?.event;
    const portal = req.body?.portal === 'admin' ? 'System admin' : 'Client';
    const info = auditService.extractRequestInfo(req);
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 180) : '';

    if (event === 'login_failed') {
      await auditService.log({
        actionType: 'LOGIN_FAILED',
        actionCategory: 'AUTH',
        actionDetails: { email: email || null, portal },
        ipAddress: info.ipAddress,
        userAgent: info.userAgent,
        status: 'failed',
        errorMessage: 'Sign-in failed',
      });
      res.json({ success: true });
      return;
    }

    if (event !== 'login' && event !== 'logout') {
      res.status(400).json({ success: false, error: 'Unknown access event' });
      return;
    }

    const authReq = req as AuthenticatedRequest;
    const userId = authReq.user?.id ?? null;
    let accountId: string | null = null;
    if (userId) {
      const { data } = await supabase
        .from('user_accounts')
        .select('account_id')
        .eq('user_id', userId)
        .limit(1);
      accountId = data?.[0]?.account_id ?? null;
    }

    await auditService.log({
      actionType: event === 'login' ? 'LOGIN' : 'LOGOUT',
      actionCategory: 'AUTH',
      userId,
      accountId,
      entityType: 'user',
      entityId: userId,
      actionDetails: { portal, email: authReq.user?.email || email || null },
      ipAddress: info.ipAddress,
      userAgent: info.userAgent,
      status: 'success',
    });
    res.json({ success: true });
  } catch (error) {
    console.error('[Access event] Unexpected error:', error);
    res.status(500).json({ success: false, error: 'Could not record access event' });
  }
});
