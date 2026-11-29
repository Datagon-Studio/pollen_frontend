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

async function attachActors(logs: AuditLog[]): Promise<AuditLog[]> {
  const ids = [...new Set(logs.map((log) => log.user_id).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return logs;

  const { data, error } = await supabase
    .from('users')
    .select('user_id, email, full_name')
    .in('user_id', ids);
  if (error || !data) return logs;

  const actors = new Map(data.map((user) => [user.user_id, user]));
  return logs.map((log) => {
    const actor = log.user_id ? actors.get(log.user_id) : undefined;
    return {
      ...log,
      actor_name: actor?.full_name ?? null,
      actor_email: actor?.email ?? null,
    };
  });
}
