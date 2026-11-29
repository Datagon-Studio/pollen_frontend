import { supabase } from '../../shared/supabase/client.js';
import { fetchAllRows } from '../../shared/supabase/fetch-all.js';
import type { AuditLog } from '../../shared/services/audit.service.js';

export const auditRepository = {
  async findByAccountId(
    accountId: string,
    options?: { limit?: number; category?: string }
  ): Promise<AuditLog[]> {
    return this.findForAdmin({ ...options, accountId });
  },

  async findForAdmin(options?: {
    accountId?: string;
    limit?: number;
    category?: string;
  }): Promise<AuditLog[]> {
    const rows = await fetchAllRows<AuditLog>((from, to) => {
      let query = supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .order('audit_id', { ascending: false })
        .range(from, to);

      if (options?.accountId) {
        query = query.eq('account_id', options.accountId);
      }

      if (options?.category) {
        query = query.eq('action_category', options.category);
      }

      return query;
    }).catch((error: unknown) => {
      console.error('Error fetching audit logs:', error);
      return [] as AuditLog[];
    });

    const limited = options?.limit && options.limit > 0 ? rows.slice(0, options.limit) : rows;
    return attachActors(limited);
  },
};

function detailString(
  details: Record<string, unknown> | null | undefined,
  ...keys: string[]
): string | null {
  if (!details) return null;
  for (const key of keys) {
    const value = details[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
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
  if (left.includes('*') || right.includes('*')) return false;
  return left === right || left.endsWith(right) || right.endsWith(left);
}

function collectMemberId(log: AuditLog): string | null {
  const fromDetails = detailString(log.action_details, 'member_id', 'memberId');
  if (fromDetails) return fromDetails;
  if (
    log.entity_id &&
    (log.entity_type === 'member' || log.entity_type === 'members')
  ) {
    return log.entity_id;
  }
  return null;
}

function collectFundId(log: AuditLog): string | null {
  const fromDetails = detailString(log.action_details, 'fund_id', 'fundId');
  if (fromDetails) return fromDetails;
  if (
    log.entity_id &&
    (log.entity_type === 'fund' || log.entity_type === 'funds')
  ) {
    return log.entity_id;
  }
  return null;
}

type AccountMember = {
  member_id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
};

function matchMemberInAccount(
  members: AccountMember[],
  phone: string | null,
  email: string | null
): AccountMember | null {
  if (phone) {
    const byPhone = members.find((member) => member.phone && phonesMatch(member.phone, phone));
    if (byPhone) return byPhone;
  }
  if (email) {
    const needle = email.trim().toLowerCase();
    const byEmail = members.find(
      (member) => member.email?.trim().toLowerCase() === needle
    );
    if (byEmail) return byEmail;
  }
  return null;
}

async function attachActors(logs: AuditLog[]): Promise<AuditLog[]> {
  if (logs.length === 0) return logs;

  const userIds = [
    ...new Set(logs.map((log) => log.user_id).filter((id): id is string => Boolean(id))),
  ];
  const memberIds = [
    ...new Set(logs.map(collectMemberId).filter((id): id is string => Boolean(id))),
  ];
  const accountIds = [
    ...new Set(
      logs
        .flatMap((log) => [
          log.account_id,
          detailString(log.action_details, 'account_id', 'accountId'),
        ])
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const fundIds = [
    ...new Set(logs.map(collectFundId).filter((id): id is string => Boolean(id))),
  ];
  const paymentReferences = [
    ...new Set(
      logs
        .filter((log) => {
          const isPaymentEntity =
            log.entity_type === 'payment' || log.entity_type === 'payments';
          if (!isPaymentEntity || !log.entity_id) return false;
          return !detailString(
            log.action_details,
            'member_name',
            'contributor_name',
            'name',
            'member_id'
          );
        })
        .map((log) => log.entity_id)
        .filter((id): id is string => Boolean(id))
    ),
  ];

  const [usersResult, membersResult, accountsResult, fundsResult, paymentsResult] =
    await Promise.all([
      userIds.length
        ? supabase.from('users').select('user_id, email, full_name').in('user_id', userIds)
        : Promise.resolve({
            data: [] as Array<{ user_id: string; email: string | null; full_name: string | null }>,
            error: null,
          }),
      memberIds.length
        ? supabase.from('members').select('member_id, full_name').in('member_id', memberIds)
        : Promise.resolve({
            data: [] as Array<{ member_id: string; full_name: string | null }>,
            error: null,
          }),
      accountIds.length
        ? supabase.from('accounts').select('account_id, account_name').in('account_id', accountIds)
        : Promise.resolve({
            data: [] as Array<{ account_id: string; account_name: string | null }>,
            error: null,
          }),
      fundIds.length
        ? supabase.from('funds').select('fund_id, fund_name').in('fund_id', fundIds)
        : Promise.resolve({
            data: [] as Array<{ fund_id: string; fund_name: string | null }>,
            error: null,
          }),
      paymentReferences.length
        ? supabase
            .from('payments')
            .select('reference, member_id, contributor_name, fund_id, user_email')
            .in('reference', paymentReferences)
        : Promise.resolve({
            data: [] as Array<{
              reference: string;
              member_id: string | null;
              contributor_name: string | null;
              fund_id: string | null;
              user_email: string | null;
            }>,
            error: null,
          }),
    ]);

  const actors = new Map(
    (usersResult.data || []).map((user) => [user.user_id, user])
  );
  const memberNames = new Map(
    (membersResult.data || []).map((member) => [member.member_id, member.full_name?.trim() || null])
  );
  const accountNames = new Map(
    (accountsResult.data || []).map((account) => [
      account.account_id,
      account.account_name?.trim() || null,
    ])
  );
  const fundNames = new Map(
    (fundsResult.data || []).map((fund) => [fund.fund_id, fund.fund_name?.trim() || null])
  );
  const paymentsByReference = new Map(
    (paymentsResult.data || []).map((payment) => [payment.reference, payment])
  );

  // Resolve member names for payers found via payment rows.
  const paymentMemberIds = [
    ...new Set(
      (paymentsResult.data || [])
        .map((payment) => payment.member_id)
        .filter((id): id is string => Boolean(id))
        .filter((id) => !memberNames.has(id))
    ),
  ];
  if (paymentMemberIds.length > 0) {
    const { data: extraMembers } = await supabase
      .from('members')
      .select('member_id, full_name')
      .in('member_id', paymentMemberIds);
    for (const member of extraMembers || []) {
      memberNames.set(member.member_id, member.full_name?.trim() || null);
    }
  }

  // For OTP / public flows that only stored phone+account, load account members once and match.
  const phoneLookupAccountIds = [
    ...new Set(
      logs
        .filter((log) => {
          if (collectMemberId(log)) return false;
          if (detailString(log.action_details, 'member_name', 'contributor_name', 'name')) {
            return false;
          }
          const accountId =
            log.account_id || detailString(log.action_details, 'account_id', 'accountId');
          const phone = detailString(log.action_details, 'phone');
          const email = detailString(log.action_details, 'email');
          return Boolean(accountId && (phone || email));
        })
        .map(
          (log) =>
            log.account_id || detailString(log.action_details, 'account_id', 'accountId')
        )
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const membersByAccount = new Map<string, AccountMember[]>();
  if (phoneLookupAccountIds.length > 0) {
    const { data: accountMembers } = await supabase
      .from('members')
      .select('member_id, full_name, phone, email, account_id')
      .in('account_id', phoneLookupAccountIds);
    for (const member of accountMembers || []) {
      const list = membersByAccount.get(member.account_id) || [];
      list.push({
        member_id: member.member_id,
        full_name: member.full_name?.trim() || null,
        phone: member.phone,
        email: member.email,
      });
      membersByAccount.set(member.account_id, list);
      if (!memberNames.has(member.member_id)) {
        memberNames.set(member.member_id, member.full_name?.trim() || null);
      }
    }
  }

  return logs.map((log) => {
    const actor = log.user_id ? actors.get(log.user_id) : undefined;
    const payment =
      (log.entity_type === 'payment' || log.entity_type === 'payments') && log.entity_id
        ? paymentsByReference.get(log.entity_id)
        : undefined;

    const accountId =
      log.account_id ||
      detailString(log.action_details, 'account_id', 'accountId');
    const phone = detailString(log.action_details, 'phone');
    const email =
      detailString(log.action_details, 'email') ||
      payment?.user_email ||
      null;
    const matchedMember =
      accountId && (phone || email)
        ? matchMemberInAccount(membersByAccount.get(accountId) || [], phone, email)
        : null;

    const memberId =
      collectMemberId(log) ||
      payment?.member_id ||
      matchedMember?.member_id ||
      null;
    const contributorName =
      detailString(log.action_details, 'contributor_name', 'contributorName', 'name') ||
      payment?.contributor_name?.trim() ||
      null;
    const memberName =
      detailString(log.action_details, 'member_name', 'memberName', 'full_name', 'fullName') ||
      (memberId ? memberNames.get(memberId) || null : null) ||
      matchedMember?.full_name ||
      contributorName;
    const accountName =
      detailString(log.action_details, 'account_name', 'accountName') ||
      (accountId ? accountNames.get(accountId) || null : null);
    const fundId = collectFundId(log) || payment?.fund_id || null;
    const fundName =
      detailString(log.action_details, 'fund_name', 'fundName') ||
      (fundId ? fundNames.get(fundId) || null : null);

    const details = { ...(log.action_details || {}) };
    if (memberId) {
      details.member_id = memberId;
      delete details.memberId;
    }
    if (memberName) details.member_name = memberName;
    if (contributorName) details.contributor_name = contributorName;
    if (details.member_name && details.name === details.member_name) {
      delete details.name;
    }
    if (accountId) {
      details.account_id = accountId;
      delete details.accountId;
    }
    if (accountName) details.account_name = accountName;
    if (fundId) {
      details.fund_id = fundId;
      delete details.fundId;
    }
    if (fundName) details.fund_name = fundName;

    // Prefer signed-in user; otherwise show the payer/member for public payment and member actions.
    const payerName = memberName || contributorName;
    const actorName =
      actor?.full_name?.trim() ||
      (!log.user_id && payerName ? payerName : null);
    const actorEmail =
      actor?.email ??
      (!log.user_id && (payment?.user_email || email) ? payment?.user_email || email : null);

    return {
      ...log,
      action_details: Object.keys(details).length > 0 ? details : log.action_details,
      actor_name: actorName,
      actor_email: actorEmail,
    };
  });
}
