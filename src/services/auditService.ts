import { supabase } from '@/lib/supabase';
import type { AuditLog } from '@/types/database';
import {
  buildAuditSummary,
  EDIT_AND_APPROVAL_ACTIONS,
  SENSITIVE_AUDIT_ACTIONS,
} from '@/utils/auditFormatter';

export interface AuditFilters {
  action?: string;
  entityType?: string;
  userId?: string;
  startDate?: string;
  endDate?: string;
  sensitiveOnly?: boolean;
  editsOnly?: boolean;
  search?: string;
  page?: number;
  pageSize?: number;
  categoryMap?: Map<string, string>;
}

export interface AuditActivityStats {
  total: number;
  sensitive: number;
  editsAndApprovals: number;
  logins: number;
}

function applyBaseAuditFilters(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: any,
  filters: Pick<
    AuditFilters,
    'action' | 'entityType' | 'userId' | 'startDate' | 'endDate' | 'sensitiveOnly' | 'editsOnly'
  >,
) {
  const { action, entityType, userId, startDate, endDate, sensitiveOnly, editsOnly } = filters;

  if (action && action !== 'ALL') {
    query = query.eq('action', action);
  } else if (sensitiveOnly) {
    query = query.in('action', [...SENSITIVE_AUDIT_ACTIONS]);
  } else if (editsOnly) {
    query = query.in('action', [...EDIT_AND_APPROVAL_ACTIONS]);
  }

  if (entityType && entityType !== 'ALL') query = query.eq('entity_type', entityType);
  if (userId && userId !== 'ALL') query = query.eq('user_id', userId);
  if (startDate) query = query.gte('created_at', `${startDate}T00:00:00+05:30`);
  if (endDate) query = query.lte('created_at', `${endDate}T23:59:59.999+05:30`);

  return query;
}

function matchesAuditSearch(
  log: AuditLog,
  term: string,
  categoryMap: Map<string, string>,
): boolean {
  const lower = term.toLowerCase();
  const formatted = buildAuditSummary(log, categoryMap);
  const haystack = [
    log.action,
    log.entity_type,
    log.entity_id ?? '',
    log.user_role ?? '',
    log.actor?.full_name ?? '',
    log.actor?.email ?? '',
    formatted.targetLabel,
    formatted.summary,
    formatted.reason ?? '',
    JSON.stringify(log.metadata ?? ''),
    JSON.stringify(log.old_values ?? ''),
    JSON.stringify(log.new_values ?? ''),
  ]
    .join(' ')
    .toLowerCase();

  return haystack.includes(lower);
}

export async function listAuditLogs(filters: AuditFilters = {}): Promise<{
  rows: AuditLog[];
  total: number;
}> {
  const { page = 1, pageSize = 20, search, categoryMap = new Map() } = filters;
  const trimmedSearch = search?.trim() ?? '';

  if (trimmedSearch) {
    const query = applyBaseAuditFilters(
      supabase
        .from('audit_logs')
        .select(
          `
          *,
          actor:profiles!audit_logs_user_id_fkey(id, full_name, email)
          `,
        )
        .order('created_at', { ascending: false })
        .limit(2000),
      filters,
    );

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    const filtered = ((data ?? []) as AuditLog[]).filter((log) =>
      matchesAuditSearch(log, trimmedSearch, categoryMap),
    );
    const from = (page - 1) * pageSize;
    return {
      rows: filtered.slice(from, from + pageSize),
      total: filtered.length,
    };
  }

  let query = applyBaseAuditFilters(
    supabase
      .from('audit_logs')
      .select(
        `
        *,
        actor:profiles!audit_logs_user_id_fkey(id, full_name, email)
        `,
        { count: 'exact' },
      )
      .order('created_at', { ascending: false }),
    filters,
  );

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  query = query.range(from, to);

  const { data, error, count } = await query;
  if (error) throw new Error(error.message);

  return {
    rows: (data ?? []) as AuditLog[],
    total: count ?? 0,
  };
}

export async function listAuditLogsForExport(
  filters: Omit<AuditFilters, 'page' | 'pageSize'> = {},
): Promise<AuditLog[]> {
  const { search, categoryMap = new Map() } = filters;
  const query = applyBaseAuditFilters(
    supabase
      .from('audit_logs')
      .select(
        `
        *,
        actor:profiles!audit_logs_user_id_fkey(id, full_name, email)
        `,
      )
      .order('created_at', { ascending: false })
      .limit(2000),
    filters,
  );

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as AuditLog[];
  const trimmedSearch = search?.trim() ?? '';
  if (!trimmedSearch) return rows;
  return rows.filter((log) => matchesAuditSearch(log, trimmedSearch, categoryMap));
}

export async function getAuditActivityStats(
  filters: Pick<AuditFilters, 'startDate' | 'endDate' | 'userId'> = {},
): Promise<AuditActivityStats> {
  const baseCount = () => {
    let q = supabase.from('audit_logs').select('id', { count: 'exact', head: true });
    if (filters.userId && filters.userId !== 'ALL') q = q.eq('user_id', filters.userId);
    if (filters.startDate) q = q.gte('created_at', `${filters.startDate}T00:00:00+05:30`);
    if (filters.endDate) q = q.lte('created_at', `${filters.endDate}T23:59:59.999+05:30`);
    return q;
  };

  const [totalRes, sensitiveRes, editsRes, loginsRes] = await Promise.all([
    baseCount(),
    baseCount().in('action', [...SENSITIVE_AUDIT_ACTIONS]),
    baseCount().in('action', [...EDIT_AND_APPROVAL_ACTIONS]),
    baseCount().eq('action', 'LOGIN'),
  ]);

  return {
    total: totalRes.count ?? 0,
    sensitive: sensitiveRes.count ?? 0,
    editsAndApprovals: editsRes.count ?? 0,
    logins: loginsRes.count ?? 0,
  };
}
