import { supabase } from '../../shared/supabase/client.js';

export interface Contribution {
  contribution_id: string;
  account_id: string;
  fund_id: string;
  member_id: string | null;
  channel: 'offline' | 'online';
  payment_method: string | null;
  amount: number;
  date_received: string;
  received_by_user_id: string | null;
  comment: string | null;
  payment_reference: string | null;
  status: 'pending' | 'confirmed' | 'failed' | 'reversed' | 'pledge';
  reversal_reason?: string | null;
  reversed_at?: string | null;
  reversed_by_user_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContributionWithDetails extends Contribution {
  member_name: string;
  fund_name: string;
}

export type CreateContributionInput = Omit<Contribution, 'contribution_id' | 'created_at' | 'updated_at'>;
export type UpdateContributionInput = Partial<Omit<CreateContributionInput, 'account_id' | 'fund_id'>>;

export const contributionRepository = {
  async findById(id: string): Promise<Contribution | null> {
    const { data, error } = await supabase
      .from('contributions')
      .select('*')
      .eq('contribution_id', id)
      .single();

    if (error) return null;
    return data;
  },

  async findByAccountId(accountId: string): Promise<ContributionWithDetails[]> {
    const { data, error } = await supabase
      .from('contributions')
      .select(`
        *,
        members(full_name),
        funds(fund_name)
      `)
      .eq('account_id', accountId)
      .order('date_received', { ascending: false });

    if (error) {
      console.error('Error fetching contributions:', error);
      return [];
    }

    return (data || []).map((c: any) => ({
      ...c,
      member_name: c.members?.full_name || 'Anonymous',
      fund_name: c.funds?.fund_name || 'Unknown',
    }));
  },

  async findByMemberId(memberId: string): Promise<Contribution[]> {
    const { data, error } = await supabase
      .from('contributions')
      .select(`
        *,
        funds(fund_name)
      `)
      .eq('member_id', memberId)
      .order('date_received', { ascending: false });

    if (error) {
      console.error('Error fetching member contributions:', error);
      return [];
    }

    // Map the data to include fund_name from the joined funds table and remove nested funds object
    return (data || []).map((c: any) => {
      const { funds, ...contribution } = c;
      return {
        ...contribution,
        fund_name: funds?.fund_name || null,
      };
    });
  },

  async findByFundId(fundId: string): Promise<ContributionWithDetails[]> {
    const { data, error } = await supabase
      .from('contributions')
      .select(`
        *,
        members(full_name),
        funds(fund_name)
      `)
      .eq('fund_id', fundId)
      .order('date_received', { ascending: false });

    if (error) {
      console.error('Error fetching fund contributions:', error);
      return [];
    }

    return (data || []).map((c: any) => {
      const { members, funds, ...contribution } = c;
      return {
        ...contribution,
        member_name: members?.full_name?.trim() || '',
        fund_name: funds?.fund_name || '',
      };
    });
  },

  async findPendingByAccountId(accountId: string): Promise<ContributionWithDetails[]> {
    const { data, error } = await supabase
      .from('contributions')
      .select(`
        *,
        members(full_name),
        funds(fund_name)
      `)
      .eq('account_id', accountId)
      .eq('status', 'pending')
      .order('date_received', { ascending: false });

    if (error) {
      console.error('Error fetching pending contributions:', error);
      return [];
    }

    return (data || []).map((c: any) => ({
      ...c,
      member_name: c.members?.full_name || 'Anonymous',
      fund_name: c.funds?.fund_name || 'Unknown',
    }));
  },

  async findByPaymentReference(reference: string): Promise<Contribution | null> {
    const { data, error } = await supabase
      .from('contributions')
      .select('*')
      .eq('payment_reference', reference)
      .maybeSingle();

    if (error) {
      console.error('Error fetching contribution by payment reference:', error);
      return null;
    }

    return data;
  },

  async create(input: CreateContributionInput): Promise<Contribution> {
    const { data, error } = await supabase
      .from('contributions')
      .insert(input)
      .select()
      .single();

    if (error) {
      console.error('Error creating contribution:', error);
      throw new Error(error.message || 'Failed to create contribution');
    }

    if (!data) {
      throw new Error('Failed to create contribution');
    }

    return data;
  },

  async update(id: string, input: UpdateContributionInput): Promise<Contribution | null> {
    const { data, error } = await supabase
      .from('contributions')
      .update({ ...input, updated_at: new Date().toISOString() })
      .eq('contribution_id', id)
      .select()
      .single();

    if (error) {
      console.error('Error updating contribution:', error);
      return null;
    }
    return data;
  },

  async reverse(
    id: string,
    input: { reversal_reason: string; reversed_at: string; reversed_by_user_id: string }
  ): Promise<Contribution> {
    const { data, error } = await supabase
      .from('contributions')
      .update({
        status: 'reversed',
        reversal_reason: input.reversal_reason,
        reversed_at: input.reversed_at,
        reversed_by_user_id: input.reversed_by_user_id,
        updated_at: new Date().toISOString(),
      })
      .eq('contribution_id', id)
      .select()
      .single();

    if (!error && data) {
      return data;
    }

    const message = error?.message || '';
    const missingColumn =
      error?.code === '42703' ||
      error?.code === 'PGRST204' ||
      /reversal_reason|reversed_at|reversed_by_user_id/.test(message);

    if (!missingColumn) {
      throw new Error(message || 'Failed to reverse contribution');
    }

    const { data: statusOnly, error: statusError } = await supabase
      .from('contributions')
      .update({
        status: 'reversed',
        updated_at: new Date().toISOString(),
      })
      .eq('contribution_id', id)
      .select()
      .single();

    if (statusError || !statusOnly) {
      throw new Error(statusError?.message || 'Failed to reverse contribution');
    }

    return {
      ...statusOnly,
      reversal_reason: input.reversal_reason,
      reversed_at: input.reversed_at,
      reversed_by_user_id: input.reversed_by_user_id,
    };
  },

  async delete(id: string): Promise<boolean> {
    const { error } = await supabase
      .from('contributions')
      .delete()
      .eq('contribution_id', id);

    if (error) {
      console.error('Error deleting contribution:', error);
      return false;
    }
    return true;
  },

  async getTotalByFund(fundId: string): Promise<number> {
    const { data, error } = await supabase
      .from('contributions')
      .select('amount')
      .eq('fund_id', fundId)
      .eq('status', 'confirmed');

    if (error) return 0;
    return (data || []).reduce((sum: number, c: any) => sum + Number(c.amount), 0);
  },

  async getConfirmedBreakdownByFund(fundId: string): Promise<{
    total: number;
    online: number;
    offline: number;
  }> {
    const { data, error } = await supabase
      .from('contributions')
      .select('amount, channel, payment_method')
      .eq('fund_id', fundId)
      .eq('status', 'confirmed');

    if (error) {
      throw new Error(`Failed to fetch fund contribution totals: ${error.message}`);
    }

    return (data || []).reduce(
      (
        acc,
        row: { amount: number; channel: string; payment_method: string | null }
      ) => {
        const amount = Number(row.amount) || 0;
        // Settlements use contributions marked Paystack; payments table is audit-only.
        if (row.payment_method === 'Paystack') {
          acc.online += amount;
        } else {
          acc.offline += amount;
        }
        acc.total += amount;
        return acc;
      },
      { total: 0, online: 0, offline: 0 }
    );
  },

  async sumConfirmedPaystackByAccounts(accountIds: string[]): Promise<number> {
    if (accountIds.length === 0) return 0;
    const { data, error } = await supabase
      .from('contributions')
      .select('amount')
      .in('account_id', accountIds)
      .eq('status', 'confirmed')
      .eq('payment_method', 'Paystack');

    if (error) {
      throw new Error(`Failed to sum Paystack contributions: ${error.message}`);
    }
    return (data || []).reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  },

  async getTotalByMember(memberId: string): Promise<number> {
    const { data, error } = await supabase
      .from('contributions')
      .select('amount')
      .eq('member_id', memberId)
      .eq('status', 'confirmed');

    if (error) return 0;
    return (data || []).reduce((sum: number, c: any) => sum + Number(c.amount), 0);
  },

  async getContributorCountByFund(fundId: string): Promise<number> {
    const { data, error } = await supabase
      .from('contributions')
      .select('member_id')
      .eq('fund_id', fundId)
      .eq('status', 'confirmed');

    if (error) return 0;
    const uniqueMembers = new Set((data || []).map((c: any) => c.member_id).filter((id: string | null) => id !== null));
    return uniqueMembers.size;
  },

  async getPendingCount(accountId: string): Promise<number> {
    const { count, error } = await supabase
      .from('contributions')
      .select('*', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('status', 'pending');

    if (error) return 0;
    return count || 0;
  },

  async getPendingAmount(accountId: string): Promise<number> {
    const { data, error } = await supabase
      .from('contributions')
      .select('amount')
      .eq('account_id', accountId)
      .eq('status', 'pending');

    if (error) return 0;
    return (data || []).reduce((sum: number, c: any) => sum + Number(c.amount), 0);
  },
};

