import { managerRepository } from './manager.repository.js';
import { contributionRepository } from '../contribution/contribution.repository.js';

type ManagedAccount = Awaited<
  ReturnType<typeof managerRepository.findManagedAccounts>
>[number];

function accountNameMap(accounts: ManagedAccount[]): Map<string, string> {
  return new Map(
    accounts.map((account) => [
      account.account_id,
      account.account_name?.trim() || 'Unnamed account',
    ])
  );
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthStartUtc(monthOffset: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, 1));
}

export const managerService = {
  async getManagedAccounts(userId: string) {
    return managerRepository.findManagedAccounts(userId);
  },

  async getDashboard(userId: string) {
    const accounts = await managerRepository.findManagedAccounts(userId);
    const accountIds = accounts.map((account) => account.account_id);
    const [contributions, expenses, funds, members, overallOnlinePayments] = await Promise.all([
      managerRepository.findContributionAmounts(accountIds),
      managerRepository.findExpenses(accountIds),
      managerRepository.findFunds(accountIds),
      managerRepository.findMembers(accountIds),
      contributionRepository.sumConfirmedPaystackByAccounts(accountIds),
    ]);

    const confirmed = contributions.filter((row: any) => row.status === 'confirmed');
    const pending = contributions.filter((row: any) => row.status === 'pending');
    const currentMonth = monthKey(new Date());
    const thisMonth = confirmed.filter((row: any) => {
      const value = row.date_received || row.created_at;
      return value && monthKey(new Date(value)) === currentMonth;
    });
    const newMembers = members.filter(
      (row: any) => row.created_at && monthKey(new Date(row.created_at)) === currentMonth
    );
    const overallCollected = confirmed.reduce(
      (sum: number, row: any) => sum + Number(row.amount || 0),
      0
    );
    const totalExpenses = expenses.reduce(
      (sum: number, row: any) => sum + Number(row.amount || 0),
      0
    );

    const monthlyCollections = Array.from({ length: 12 }, (_, index) => {
      const date = monthStartUtc(index - 11);
      return {
        month: monthKey(date),
        amount: 0,
        online: 0,
        manual: 0,
        count: 0,
      };
    });
    const monthlyByKey = new Map(monthlyCollections.map((row) => [row.month, row]));

    confirmed.forEach((row: any) => {
      const value = row.date_received || row.created_at;
      if (!value) return;
      const bucket = monthlyByKey.get(monthKey(new Date(value)));
      if (!bucket) return;
      const amount = Number(row.amount || 0);
      bucket.amount += amount;
      bucket.count += 1;
      if (row.channel === 'online') bucket.online += amount;
      else bucket.manual += amount;
    });

    return {
      totalAccounts: accounts.length,
      activeAccounts: accounts.filter((account) => account.status === 'active').length,
      overallCollected,
      overallOnlinePayments: Math.round((Number(overallOnlinePayments) || 0) * 100) / 100,
      totalBalance: overallCollected - totalExpenses,
      collectedThisMonth: thisMonth.reduce(
        (sum: number, row: any) => sum + Number(row.amount || 0),
        0
      ),
      monthContributions: thisMonth.length,
      pending: pending.reduce(
        (sum: number, row: any) => sum + Number(row.amount || 0),
        0
      ),
      pendingCount: pending.length,
      activeFunds: funds.filter((fund: any) => fund.is_active).length,
      totalFunds: funds.length,
      members: members.length,
      newMembersThisMonth: newMembers.length,
      monthlyCollections,
    };
  },

  async getMembers(userId: string) {
    const accounts = await managerRepository.findManagedAccounts(userId);
    const names = accountNameMap(accounts);
    const members = await managerRepository.findMembers(
      accounts.map((account) => account.account_id)
    );

    return members.map((member: any) => ({
      ...member,
      account_name: names.get(member.account_id) || 'Unknown account',
    }));
  },

  async getFunds(userId: string) {
    const accounts = await managerRepository.findManagedAccounts(userId);
    const accountIds = accounts.map((account) => account.account_id);
    const names = accountNameMap(accounts);
    const [funds, contributions] = await Promise.all([
      managerRepository.findFunds(accountIds),
      managerRepository.findContributionAmounts(accountIds),
    ]);

    const totals = new Map<string, number>();
    contributions
      .filter((row: any) => row.status === 'confirmed')
      .forEach((row: any) => {
        totals.set(
          row.fund_id,
          (totals.get(row.fund_id) || 0) + Number(row.amount || 0)
        );
      });

    return funds.map((fund: any) => ({
      ...fund,
      account_name: names.get(fund.account_id) || 'Unknown account',
      collected: totals.get(fund.fund_id) || 0,
    }));
  },

  async getContributionAmounts(userId: string) {
    const accounts = await managerRepository.findManagedAccounts(userId);
    return managerRepository.findContributionAmounts(
      accounts.map((account) => account.account_id)
    );
  },

  async getContributions(userId: string, limit?: number) {
    const accounts = await managerRepository.findManagedAccounts(userId);
    const names = accountNameMap(accounts);
    const contributions = await managerRepository.findContributions(
      accounts.map((account) => account.account_id),
      limit
    );

    const mapped = contributions.map((row: any) => {
      const { members, funds, ...contribution } = row;
      return {
        ...contribution,
        account_name: names.get(row.account_id) || 'Unknown account',
        member_name: members?.full_name || 'Anonymous',
        fund_name: funds?.fund_name || 'Unknown fund',
      };
    });

    const missingReasonIds = mapped
      .filter((row: any) => row.status === 'reversed' && !row.reversal_reason)
      .map((row: any) => row.contribution_id);
    if (missingReasonIds.length === 0) return mapped;

    const audits = await managerRepository.findReversalAudits(missingReasonIds);
    const latest = new Map<string, (typeof audits)[number]>();
    for (const audit of audits) {
      const current = latest.get(audit.entity_id);
      if (!current || audit.created_at > current.created_at) {
        latest.set(audit.entity_id, audit);
      }
    }

    return mapped.map((row: any) => {
      if (row.status !== 'reversed' || row.reversal_reason) return row;
      const audit = latest.get(row.contribution_id);
      if (!audit) return row;
      const details = audit.action_details || {};
      return {
        ...row,
        reversal_reason: details.reason || null,
        reversed_at: row.reversed_at || audit.created_at,
        reversed_by_user_id: row.reversed_by_user_id || audit.user_id,
      };
    });
  },

  async getSettlements(userId: string) {
    const accounts = await managerRepository.findManagedAccounts(userId);
    const names = accountNameMap(accounts);
    const settlements = await managerRepository.findSettlements(
      accounts.map((account) => account.account_id)
    );

    return settlements.map((row: any) => {
      const { funds, ...settlement } = row;
      return {
        ...settlement,
        account_name: names.get(row.account_id) || 'Unknown account',
        fund_name: funds?.fund_name || 'Unknown fund',
      };
    });
  },
};
