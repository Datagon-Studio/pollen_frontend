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

function stringFrom(
  sources: Array<Record<string, unknown> | null | undefined>,
  ...keys: string[]
): string | null {
  for (const source of sources) {
    if (!source) continue;
    for (const key of keys) {
      const value = source[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return null;
}

function accountIdFromRequest(req: Request): string | null {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>)
    : {};
  return stringFrom(
    [req.params as Record<string, unknown>, body, req.query as Record<string, unknown>],
    'accountId',
    'account_id'
  );
}

function memberIdFromRequest(req: Request): string | null {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>)
    : {};
  const fromNamed = stringFrom(
    [req.params as Record<string, unknown>, body, req.query as Record<string, unknown>],
    'memberId',
    'member_id'
  );
  if (fromNamed) return fromNamed;
  const path = requestPath(req);
  if (path === '/members' || path.startsWith('/members/')) {
    return stringFrom([req.params as Record<string, unknown>], 'id');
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

function normalizePhone(phone: string): string {
  let normalized = phone.replace(/[\s\-+()]/g, '');
  if (normalized.startsWith('233') && normalized.length === 12) {
    normalized = `0${normalized.substring(3)}`;
  }
  return normalized;
}

function phonesMatch(a: string, b: string): boolean {
  const left = normalizePhone(a);
  const right = normalizePhone(b);
  return left === right || left.endsWith(right) || right.endsWith(left);
}

async function findMemberForAudit(input: {
  accountId: string | null;
  memberId: string | null;
  phone: string | null;
  email: string | null;
}): Promise<{ member_id: string; full_name: string | null } | null> {
  if (input.memberId) {
    const { data } = await supabase
      .from('members')
      .select('member_id, full_name')
      .eq('member_id', input.memberId)
      .maybeSingle();
    if (data) return data;
  }

  if (!input.accountId || (!input.phone && !input.email)) return null;

  const { data: members } = await supabase
    .from('members')
    .select('member_id, full_name, phone, email')
    .eq('account_id', input.accountId);
  if (!members?.length) return null;

  if (input.phone) {
    const byPhone = members.find(
      (member) => member.phone && phonesMatch(member.phone, input.phone!)
    );
    if (byPhone) {
      return { member_id: byPhone.member_id, full_name: byPhone.full_name };
    }
  }

  if (input.email) {
    const needle = input.email.trim().toLowerCase();
    const byEmail = members.find(
      (member) => member.email?.trim().toLowerCase() === needle
    );
    if (byEmail) {
      return { member_id: byEmail.member_id, full_name: byEmail.full_name };
    }
  }

  return null;
}

async function enrichIdentityDetails(input: {
  accountId: string | null;
  memberId: string | null;
  details: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const details = { ...input.details };
  const accountId =
    input.accountId ||
    stringFrom([details], 'account_id', 'accountId');
  let memberId =
    input.memberId ||
    stringFrom([details], 'member_id', 'memberId');
  const fundId = stringFrom([details], 'fund_id', 'fundId');
  const phone = stringFrom([details], 'phone');
  const email = stringFrom([details], 'email');
  const displayName =
    stringFrom([details], 'member_name', 'memberName', 'full_name', 'fullName', 'name', 'contributor_name');

  if (accountId) {
    details.account_id = accountId;
    delete details.accountId;
    if (!details.account_name) {
      const { data } = await supabase
        .from('accounts')
        .select('account_name')
        .eq('account_id', accountId)
        .maybeSingle();
      if (data?.account_name) details.account_name = data.account_name;
    }
  }

  const member = await findMemberForAudit({
    accountId,
    memberId,
    phone,
    email,
  });
  if (member) {
    memberId = member.member_id;
    details.member_id = member.member_id;
    delete details.memberId;
    if (!details.member_name) {
      details.member_name = member.full_name || displayName || undefined;
    }
  } else if (memberId) {
    details.member_id = memberId;
    delete details.memberId;
  }

  if (!details.member_name && displayName) {
    details.member_name = displayName;
  }
  if (!details.contributor_name && displayName) {
    details.contributor_name = displayName;
  }
  // Keep raw checkout "name" from cluttering the detail panel once we have member_name.
  if (details.member_name && details.name === details.member_name) {
    delete details.name;
  }

  if (fundId) {
    details.fund_id = fundId;
    delete details.fundId;
    if (!details.fund_name) {
      const { data } = await supabase
        .from('funds')
        .select('fund_name')
        .eq('fund_id', fundId)
        .maybeSingle();
      if (data?.fund_name) details.fund_name = data.fund_name;
    }
  }

  return details;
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
      const memberId = memberIdFromRequest(req);
      const actionDetails = await enrichIdentityDetails({
        accountId,
        memberId,
        details: {
          method: req.method,
          path,
          status_code: statusCode,
          ...(started || {}),
        },
      });
      const resolvedMemberId =
        (typeof actionDetails.member_id === 'string' && actionDetails.member_id) ||
        memberId ||
        null;
      await auditService.log({
        actionType,
        actionCategory,
        userId,
        accountId,
        entityType: path.split('/').filter(Boolean)[0] || null,
        entityId:
          req.params?.id ||
          req.params?.memberId ||
          req.params?.fundId ||
          resolvedMemberId ||
          null,
        actionDetails,
        ipAddress: info.ipAddress,
        userAgent: info.userAgent,
        status: statusCode >= 400 ? 'failed' : 'success',
        errorMessage: statusCode >= 400 ? `Request failed (${statusCode})` : null,
      });
    })();
  });

  next();
}
