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
  staffMap?: Map<string, string>;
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

async function enrichAuditLogsReadOnly(rows: AuditLog[]): Promise<AuditLog[]> {
  if (rows.length === 0) return rows;

  try {
    const txIds = new Set<string>();
    const txIdByLogId = new Map<string, string>();

    rows.forEach((log) => {
      const meta = log.metadata as Record<string, unknown> | null;
      const newV = log.new_values as Record<string, unknown> | null;
      const oldV = log.old_values as Record<string, unknown> | null;
      const linkedTxId =
        log.entity_type === 'TRANSACTION' && log.entity_id
          ? log.entity_id
          : (meta?.transaction_id as string | undefined) ||
            (newV?.transaction_id as string | undefined) ||
            (oldV?.transaction_id as string | undefined);
      if (linkedTxId) {
        txIds.add(linkedTxId);
        txIdByLogId.set(log.id, linkedTxId);
      }
    });

    if (txIds.size === 0) return rows;

    const txIdList = Array.from(txIds);
    const [txRes, assignRes] = await Promise.all([
      supabase
        .from('transactions')
        .select('id, transaction_number, customer_name, customer_phone, service_name, category_id')
        .in('id', txIdList),
      supabase
        .from('staff_service_assignments')
        .select('transaction_id, staff:staff_profiles!inner(full_name)')
        .in('transaction_id', txIdList),
    ]);

    const txMap = new Map<
      string,
      {
        transaction_number?: string | null;
        customer_name?: string | null;
        customer_phone?: string | null;
        service_name?: string | null;
        category_id?: string | null;
      }
    >();
    if (!txRes.error && txRes.data) {
      (txRes.data as Array<{
        id: string;
        transaction_number?: string | null;
        customer_name?: string | null;
        customer_phone?: string | null;
        service_name?: string | null;
        category_id?: string | null;
      }>).forEach((t) => {
        txMap.set(t.id, t);
      });
    }

    const staffNamesByTx = new Map<string, string[]>();
    if (!assignRes.error && assignRes.data) {
      (assignRes.data as Array<{
        transaction_id: string;
        staff?: { full_name?: string | null } | Array<{ full_name?: string | null }> | null;
      }>).forEach((row) => {
        const staffObj = Array.isArray(row.staff) ? row.staff[0] : row.staff;
        const name = staffObj?.full_name;
        if (!name) return;
        const current = staffNamesByTx.get(row.transaction_id) ?? [];
        if (!current.includes(name)) current.push(name);
        staffNamesByTx.set(row.transaction_id, current);
      });
    }

    return rows.map((log) => {
      const txId = txIdByLogId.get(log.id);
      if (!txId) return log;
      const tx = txMap.get(txId);
      const staffNames = staffNamesByTx.get(txId) ?? [];
      if (!tx && staffNames.length === 0) return log;
      return {
        ...log,
        audit_context: {
          transaction_number: tx?.transaction_number ?? null,
          customer_name: tx?.customer_name ?? null,
          customer_phone: tx?.customer_phone ?? null,
          service_name: tx?.service_name ?? null,
          category_id: tx?.category_id ?? null,
          staff_names: staffNames,
        },
      };
    });
  } catch {
    return rows;
  }
}

function matchesAuditSearch(
  log: AuditLog,
  term: string,
  categoryMap: Map<string, string>,
  staffMap: Map<string, string> = new Map(),
): boolean {
  const lower = term.toLowerCase();
  const formatted = buildAuditSummary(log, categoryMap, staffMap);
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
    formatted.customerLabel ?? '',
    formatted.staffLabel ?? '',
    formatted.serviceLabel ?? '',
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
  const { page = 1, pageSize = 20, search, categoryMap = new Map(), staffMap = new Map() } = filters;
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

    const enriched = await enrichAuditLogsReadOnly((data ?? []) as AuditLog[]);
    const filtered = enriched.filter((log) =>
      matchesAuditSearch(log, trimmedSearch, categoryMap, staffMap),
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

  const enriched = await enrichAuditLogsReadOnly((data ?? []) as AuditLog[]);

  return {
    rows: enriched,
    total: count ?? 0,
  };
}

export async function listAuditLogsForExport(
  filters: Omit<AuditFilters, 'page' | 'pageSize'> = {},
): Promise<AuditLog[]> {
  const { search, categoryMap = new Map(), staffMap = new Map() } = filters;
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

  const rows = await enrichAuditLogsReadOnly((data ?? []) as AuditLog[]);
  const trimmedSearch = search?.trim() ?? '';
  if (!trimmedSearch) return rows;
  return rows.filter((log) => matchesAuditSearch(log, trimmedSearch, categoryMap, staffMap));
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
