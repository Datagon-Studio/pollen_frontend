import { Request, Response, NextFunction } from 'express';
import { supabase } from '../supabase/client.js';
import { auditService, type ActionCategory } from '../services/audit.service.js';
import type { AuthenticatedRequest } from './auth.middleware.js';

const SKIP_PREFIXES = ['/audit-logs', '/health', '/reports', '/manager', '/auth/access-event'];
const SECRET_KEY = /password|token|otp|secret|authorization|pin|cvv|code|hash/i;
const ID_LIKE = /^[0-9a-f-]{16,}$/i;

const CATEGORY: Record<string, ActionCategory> = {
  accounts: 'ACCOUNT',
  account_public_pages: 'ACCOUNT',
  members: 'MEMBER',
  funds: 'FUND',
  fund_settlements: 'FUND',
  contributions: 'CONTRIBUTION',
  expenses: 'EXPENSE',
  expense_categories: 'EXPENSE',
  settlements: 'PAYMENT',
  settlement_requests: 'PAYMENT',
  payments: 'PAYMENT',
  auth: 'AUTH',
  users: 'AUTH',
  config: 'SYSTEM',
  admin: 'SYSTEM',
};

function requestPath(req: Request): string {
  const raw = (req.originalUrl || req.url || '').split('?')[0];
  return raw.replace(/^\/api\/v1/, '').replace(/^\/v1/, '') || '/';
}

function shouldSkip(method: string, path: string): boolean {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  return SKIP_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function categoryFor(resource: string): ActionCategory {
  return CATEGORY[resource] || 'SYSTEM';
}

function actionFrom(method: string, path: string): { actionType: string; actionCategory: ActionCategory } {
  const verb = method === 'POST' ? 'created' : method === 'DELETE' ? 'deleted' : 'updated';
  const parts = path.split('/').filter((part) => part && !ID_LIKE.test(part));
  const resource = (parts[0] || 'request').replace(/-/g, '_');
  const rest = parts.slice(1);
  const tail = rest.length > 0 ? rest.join('_') : verb;
  return {
    actionType: `${resource}_${tail}`.replace(/-/g, '_').toUpperCase().slice(0, 80),
    actionCategory: categoryFor(resource),
  };
}

function safeBody(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const details: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) continue;
    if (typeof value === 'string') {
      details[key] = value.length > 180 ? `${value.slice(0, 180)}…` : value;
    } else if (typeof value === 'number' || typeof value === 'boolean' || value == null) {
      details[key] = value;
    }
  }
  return Object.keys(details).length > 0 ? details : null;
}

function accountIdFromRequest(req: Request): string | null {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>)
    : {};
  const candidates = [
    req.params?.accountId,
    req.params?.account_id,
    body.account_id,
    body.accountId,
    req.query?.accountId,
  ];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

async function accountIdForUser(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('user_accounts')
    .select('account_id')
    .eq('user_id', userId)
    .limit(1);
  if (error || !data?.length) return null;
  return data[0].account_id;
}

export function auditMutations(req: Request, res: Response, next: NextFunction): void {
  const path = requestPath(req);
  if (shouldSkip(req.method, path)) {
    next();
    return;
  }

  const started = safeBody(req.body);
  res.on('finish', () => {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.user?.id ?? null;
    const { actionType, actionCategory } = actionFrom(req.method, path);
    const info = auditService.extractRequestInfo(req);
    const statusCode = res.statusCode;
    void (async () => {
      const accountId = accountIdFromRequest(req) || (userId ? await accountIdForUser(userId) : null);
      await auditService.log({
        actionType,
        actionCategory,
        userId,
        accountId,
        entityType: path.split('/').filter(Boolean)[0] || null,
        entityId: req.params?.id || req.params?.memberId || req.params?.fundId || null,
        actionDetails: {
          method: req.method,
          path,
          status_code: statusCode,
          ...(started || {}),
        },
        ipAddress: info.ipAddress,
        userAgent: info.userAgent,
        status: statusCode >= 400 ? 'failed' : 'success',
        errorMessage: statusCode >= 400 ? `Request failed (${statusCode})` : null,
      });
    })();
  });

  next();
}
