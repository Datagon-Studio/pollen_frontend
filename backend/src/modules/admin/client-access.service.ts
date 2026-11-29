import { supabase } from '../../shared/supabase/client.js';
import { accountRepository } from '../account/account.repository.js';
import { postmarkService } from '../../shared/services/postmark.service.js';
import { getFrontendUrl } from '../../shared/utils/frontend-url.js';
import { escapeHtml, renderBrandedEmail } from '../../shared/utils/email-html.js';

export const CLIENT_ROLES = ['admin', 'officer', 'collector'] as const;
export type ClientRole = (typeof CLIENT_ROLES)[number];

export const CLIENT_PAGES = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'members', label: 'Members' },
  { id: 'funds', label: 'Funds' },
  { id: 'contributions', label: 'Contributions' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'settlements', label: 'Settlements' },
  { id: 'public-settings', label: 'Public settings' },
  { id: 'reports', label: 'Reports' },
  { id: 'activity', label: 'Activity' },
  { id: 'settings', label: 'Settings' },
] as const;

export type ClientPageId = (typeof CLIENT_PAGES)[number]['id'];

const PAGE_IDS = new Set<string>(CLIENT_PAGES.map((page) => page.id));
const ACCESS_KEY = 'client_account_access';

export interface ClientAccess {
  role: ClientRole;
  pages: ClientPageId[];
}

type AccessMap = Record<string, ClientAccess>;

const ROLE_LABEL: Record<ClientRole, string> = {
  admin: 'Admin',
  officer: 'Officer',
  collector: 'Collector',
};

export function defaultPagesForRole(role: ClientRole): ClientPageId[] {
  if (role === 'admin') return CLIENT_PAGES.map((page) => page.id);
  if (role === 'officer') {
    return [
      'dashboard',
      'members',
      'funds',
      'contributions',
      'expenses',
      'settlements',
      'reports',
      'activity',
    ];
  }
  return ['dashboard', 'members', 'contributions', 'expenses'];
}

export function isClientRole(value: string): value is ClientRole {
  return (CLIENT_ROLES as readonly string[]).includes(value);
}

export function normalizePages(pages: unknown, role: ClientRole): ClientPageId[] {
  if (!Array.isArray(pages)) return defaultPagesForRole(role);
  const picked = pages.filter((page): page is ClientPageId => typeof page === 'string' && PAGE_IDS.has(page));
  return picked.length > 0 ? picked : defaultPagesForRole(role);
}

function accessKey(accountId: string, userId: string): string {
  return `${accountId}:${userId}`;
}

export function displayRole(dbRole: string, saved?: ClientAccess): ClientRole {
  if (saved?.role) return saved.role;
  if (dbRole === 'admin') return 'admin';
  return 'collector';
}

async function readMap(): Promise<AccessMap> {
  const { data, error } = await supabase
    .from('platform_settings')
    .select('setting_value')
    .eq('setting_key', ACCESS_KEY)
    .maybeSingle();

  if (error || !data?.setting_value || typeof data.setting_value !== 'object' || Array.isArray(data.setting_value)) {
    return {};
  }

  const map: AccessMap = {};
  for (const [key, value] of Object.entries(data.setting_value as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const row = value as { role?: unknown; pages?: unknown };
    if (typeof row.role !== 'string' || !isClientRole(row.role)) continue;
    map[key] = { role: row.role, pages: normalizePages(row.pages, row.role) };
  }
  return map;
}

async function writeMap(map: AccessMap, updatedBy?: string): Promise<void> {
  const { error } = await supabase.from('platform_settings').upsert(
    {
      setting_key: ACCESS_KEY,
      setting_value: map,
      updated_at: new Date().toISOString(),
      updated_by: updatedBy ?? null,
    },
    { onConflict: 'setting_key' }
  );
  if (error) throw new Error(`Failed to save account access: ${error.message}`);
}

async function findUserIdByEmail(email: string): Promise<string | null> {
  const { data: profile } = await supabase
    .from('users')
    .select('user_id')
    .ilike('email', email)
    .maybeSingle();
  if (profile?.user_id) return profile.user_id;

  for (let page = 1; page <= 20; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return null;
    const match = data.users.find((user) => user.email?.toLowerCase().trim() === email);
    if (match?.id) return match.id;
    if (data.users.length < 200) break;
  }
  return null;
}

async function ensureProfile(userId: string, email: string, fullName: string): Promise<void> {
  const { data: existing } = await supabase.from('users').select('user_id').eq('user_id', userId).maybeSingle();
  if (existing?.user_id) {
    if (fullName) {
      await supabase.from('users').update({ full_name: fullName }).eq('user_id', userId).is('full_name', null);
    }
    return;
  }
  const { error } = await supabase.from('users').insert({
    user_id: userId,
    email,
    role: 'admin',
    full_name: fullName || null,
  });
  if (error && error.code !== '23505') {
    throw new Error(`Failed to create the login profile: ${error.message}`);
  }
}

async function linkAccount(userId: string, accountId: string, role: ClientRole): Promise<void> {
  const dbRole = role === 'admin' ? 'admin' : 'officer';
  const { data: existing } = await supabase
    .from('user_accounts')
    .select('user_id')
    .eq('user_id', userId)
    .eq('account_id', accountId)
    .maybeSingle();

  if (existing) {
    const { error } = await supabase
      .from('user_accounts')
      .update({ role: dbRole, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('account_id', accountId);
    if (error) throw new Error(`Failed to update this person's role: ${error.message}`);
    return;
  }

  const { error } = await supabase.from('user_accounts').insert({
    user_id: userId,
    account_id: accountId,
    role: dbRole,
  });
  if (error) throw new Error(`Failed to add this person to the account: ${error.message}`);
}

async function sendAccessEmail(input: {
  email: string;
  fullName: string;
  accountName: string;
  accountId: string;
  role: ClientRole;
  pages: ClientPageId[];
  origin?: string;
}): Promise<void> {
  const frontendUrl = getFrontendUrl(input.origin);
  const pageLabels = CLIENT_PAGES.filter((page) => input.pages.includes(page.id)).map((page) => page.label);
  const list = `<ul style="margin:0 0 16px;padding-left:20px;">${pageLabels
    .map((label) => `<li style="margin:6px 0;">${escapeHtml(label)}</li>`)
    .join('')}</ul>`;

  const { data, error } = await supabase.auth.admin.generateLink({
    type: 'recovery',
    email: input.email,
    options: {
      redirectTo: `${frontendUrl}/reset-password?account_id=${encodeURIComponent(input.accountId)}`,
    },
  });
  if (error || !data?.properties?.hashed_token) {
    throw new Error(error?.message || 'Could not create the password setup link');
  }
  const params = new URLSearchParams({
    token_hash: data.properties.hashed_token,
    type: 'recovery',
    account_id: input.accountId,
  });
  const ctaUrl = `${frontendUrl}/reset-password?${params.toString()}`;

  const roleLabel = ROLE_LABEL[input.role];
  const { html, text } = renderBrandedEmail({
    preheader: `Set your password for ${input.accountName}.`,
    title: `Welcome to ${input.accountName}`,
    greeting: input.fullName || 'there',
    paragraphs: [
      `You have been added to <strong>${escapeHtml(input.accountName)}</strong> as ${escapeHtml(roleLabel)}.`,
      'You can see:',
      list,
      'Click the button below to set your password. After that, sign in with this email and the password you just set.',
    ],
    ctaLabel: 'Set your password',
    ctaUrl,
    footerNote: 'This link expires in 1 hour. Open it, tap Continue, then set your password. If it no longer works, ask for the invite to be sent again.',
  });

  const result = await postmarkService.sendEmail(
    input.email,
    `You've been added to ${input.accountName}`,
    html,
    text,
    'client-access'
  );
  if (!result.success) {
    throw new Error(result.error || 'Failed to send the invite email');
  }
}

export const clientAccessService = {
  async mapForAccount(accountId: string): Promise<Map<string, ClientAccess>> {
    const map = await readMap();
    const result = new Map<string, ClientAccess>();
    const prefix = `${accountId}:`;
    for (const [key, value] of Object.entries(map)) {
      if (key.startsWith(prefix)) result.set(key.slice(prefix.length), value);
    }
    return result;
  },

  async forUser(accountId: string, userId: string, dbRole: string): Promise<ClientAccess> {
    const map = await readMap();
    const saved = map[accessKey(accountId, userId)];
    const role = displayRole(dbRole, saved);
    return { role, pages: saved?.pages ?? defaultPagesForRole(role) };
  },

  async addPerson(input: {
    accountId: string;
    fullName: string;
    email: string;
    role: ClientRole;
    pages: ClientPageId[];
    updatedBy?: string;
    origin?: string;
  }): Promise<{ user_id: string; email_sent: boolean; updated: boolean; delivery: 'password-link' }> {
    const account = await accountRepository.findByAccountId(input.accountId);
    if (!account) throw new Error('Account not found');

    const email = input.email.toLowerCase().trim();
    const fullName = input.fullName.trim();
    if (!fullName || !email.includes('@')) {
      throw new Error('Name and a valid email are required.');
    }
    const pages = normalizePages(input.pages, input.role);

    let userId = await findUserIdByEmail(email);
    let alreadyLinked = false;
    if (userId) {
      const { data: existingLink } = await supabase
        .from('user_accounts')
        .select('user_id')
        .eq('account_id', input.accountId)
        .eq('user_id', userId)
        .maybeSingle();
      alreadyLinked = !!existingLink;
    }

    if (!userId) {
      const { data, error } = await supabase.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: {
          full_name: fullName,
          skip_account_creation: 'true',
          invited_account_id: input.accountId,
        },
      });
      if (error || !data.user) {
        const resolved = await findUserIdByEmail(email);
        if (!resolved) {
          throw new Error(error?.message || 'Could not create the login');
        }
        userId = resolved;
      } else {
        userId = data.user.id;
      }
    }

    await ensureProfile(userId, email, fullName);
    await linkAccount(userId, input.accountId, input.role);

    const map = await readMap();
    map[accessKey(input.accountId, userId)] = { role: input.role, pages };
    await writeMap(map, input.updatedBy);

    if (!alreadyLinked) {
      await sendAccessEmail({
        email,
        fullName,
        accountName: account.account_name || 'your account',
        accountId: input.accountId,
        role: input.role,
        pages,
        origin: input.origin,
      });
    }

    return {
      user_id: userId,
      email_sent: !alreadyLinked,
      updated: alreadyLinked,
      delivery: 'password-link',
    };
  },
};
