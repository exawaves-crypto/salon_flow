import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  AuditLog,
  CashClosing,
  FinancialReportSummary,
  SalonSettings,
  Transaction,
} from '@/types/database';
import { buildAuditSummary, getAuditActionMeta } from '@/utils/auditFormatter';
import {
  type FinancialQuarterSummary,
  formatINR,
  formatINRPlain,
  formatISTDate,
  formatISTDateTime,
  formatPaymentMethod,
} from '@/utils/format';
import { PDF_THEME, renderPdfBrandHeader } from '@/utils/pdfBranding';

export interface ExportContext {
  salon?: SalonSettings | null;
  title: string;
  dateRangeLabel: string;
  fileNameBase: string;
  quarters?: FinancialQuarterSummary[];
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(
  headers: string[],
  rows: Array<Array<string | number>>,
  metaLines: string[] = [],
  summaryLines: Array<Array<string | number>> = [],
): string {
  const lines: string[] = [];
  for (const m of metaLines) {
    lines.push(escapeCsvCell(m));
  }
  if (metaLines.length > 0) lines.push('');
  lines.push(headers.map(escapeCsvCell).join(','));
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  if (summaryLines.length > 0) {
    lines.push('');
    for (const s of summaryLines) {
      lines.push(s.map(escapeCsvCell).join(','));
    }
  }
  return '\uFEFF' + lines.join('\r\n');
}

function getSalonHeaderLines(ctx: ExportContext): string[] {
  const salonName = ctx.salon?.salon_name || 'SalonFlow ERP';
  const contact = [ctx.salon?.address, ctx.salon?.phone, ctx.salon?.email]
    .filter(Boolean)
    .join(' | ');
  const lines = [salonName];
  if (contact) lines.push(contact);
  lines.push(`${ctx.title} (${ctx.dateRangeLabel})`);
  return lines;
}

async function exportSheetXlsx(
  ctx: ExportContext,
  sheets: Array<{
    name: string;
    headers: string[];
    rows: Array<Array<string | number>>;
    totalsRow?: Array<string | number>;
  }>,
) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SalonFlow ERP';
  wb.created = new Date();

  const headerLines = getSalonHeaderLines(ctx);

  for (const sheetDef of sheets) {
    const ws = wb.addWorksheet(sheetDef.name.slice(0, 31));
    headerLines.forEach((line, idx) => {
      const r = ws.addRow([line]);
      r.font = { bold: idx === 0, size: idx === 0 ? 14 : 10 };
    });
    ws.addRow([]);

    const headerRow = ws.addRow(sheetDef.headers);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E293B' },
    };

    for (const row of sheetDef.rows) {
      ws.addRow(row);
    }

    if (sheetDef.totalsRow) {
      ws.addRow([]);
      const totalRow = ws.addRow(sheetDef.totalsRow);
      totalRow.font = { bold: true };
    }

    ws.columns.forEach((col) => {
      let maxLen = 12;
      col.eachCell?.({ includeEmpty: false }, (cell) => {
        const len = Math.min(45, String(cell.value ?? '').length);
        if (len > maxLen) maxLen = len;
      });
      col.width = maxLen + 3;
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  downloadBlob(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    `${ctx.fileNameBase}.xlsx`,
  );
}

async function createStyledPdf(
  ctx: ExportContext,
  orientation: 'portrait' | 'landscape' = 'landscape',
) {
  const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4' });
  const startY = await renderPdfBrandHeader(doc, {
    salon: ctx.salon,
    title: ctx.title,
    subtitle: `Period: ${ctx.dateRangeLabel} | Currency: INR`,
  });
  return { doc, startY };
}

// ============================================================================
// Transactions Export
// ============================================================================
export async function exportTransactions(
  format: 'csv' | 'xlsx' | 'pdf',
  transactions: Transaction[],
  ctx: ExportContext,
) {
  const headers = [
    'Transaction ID',
    'Date',
    'Type',
    'Status',
    'Category',
    'Customer / Description',
    'Payment Method',
    'Created By',
    'Amount (INR)',
  ];

  let totalIncome = 0;
  let totalExpense = 0;
  let deletedCount = 0;

  const rows = transactions.map((tx) => {
    if (tx.is_deleted) {
      deletedCount += 1;
    } else if (tx.transaction_type === 'INCOME') {
      totalIncome += Number(tx.amount);
    } else {
      totalExpense += Number(tx.amount);
    }

    const desc = tx.customer_name ? `${tx.customer_name} — ${tx.description}` : tx.description;
    return [
      tx.transaction_number,
      formatISTDate(tx.transaction_date),
      tx.transaction_type,
      tx.is_deleted ? 'Deleted' : 'Active',
      tx.category?.name ?? '—',
      desc,
      formatPaymentMethod(tx.payment_method),
      tx.creator?.full_name ?? '—',
      format === 'pdf' ? formatINRPlain(tx.amount) : Number(tx.amount).toFixed(2),
    ];
  });

  const netProfit = totalIncome - totalExpense;
  const activeCount = transactions.length - deletedCount;

  if (format === 'csv') {
    const csv = buildCsvContent(
      headers,
      rows,
      getSalonHeaderLines(ctx),
      [
        ['Active Entries Included', activeCount],
        ...(deletedCount > 0 ? [['Soft-Deleted Rows (Excluded from Totals)', deletedCount]] : []),
        ['Total Income (Active)', formatINR(totalIncome)],
        ['Total Expenses (Active)', formatINR(totalExpense)],
        ['Net Profit (Active)', formatINR(netProfit)],
      ],
    );
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `${ctx.fileNameBase}.csv`);
    return;
  }

  if (format === 'xlsx') {
    await exportSheetXlsx(ctx, [
      {
        name: 'Transactions',
        headers,
        rows,
        totalsRow: [
          'ACTIVE TOTALS',
          `Income: ${formatINR(totalIncome)}`,
          `Expenses: ${formatINR(totalExpense)}`,
          `Profit: ${formatINR(netProfit)}`,
          deletedCount > 0 ? `${deletedCount} deleted excluded` : '',
          '',
          '',
          '',
          activeCount,
        ],
      },
    ]);
    return;
  }

  const { doc, startY } = await createStyledPdf(ctx, 'landscape');
  autoTable(doc, {
    head: [headers],
    body: rows,
    startY,
    styles: { fontSize: 8, cellPadding: 4, textColor: PDF_THEME.charcoalText },
    headStyles: { fillColor: PDF_THEME.goldTableHead, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: PDF_THEME.ivoryStripe },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? startY + 40;
  doc.setFontSize(10);
  doc.setTextColor(...PDF_THEME.charcoalText);
  const deletedSuffix = deletedCount > 0 ? `   |   (${deletedCount} soft-deleted excluded)` : '';
  doc.text(
    `Active Income: ${formatINRPlain(totalIncome)}   |   Active Expenses: ${formatINRPlain(totalExpense)}   |   Net Profit: ${formatINRPlain(netProfit)}${deletedSuffix}`,
    40,
    finalY + 22,
  );
  doc.save(`${ctx.fileNameBase}.pdf`);
}

// ============================================================================
// Financial Report Export (Daily/Weekly/Monthly/Yearly/Custom/Receptionist)
// ============================================================================
export async function exportFinancialReport(
  format: 'csv' | 'xlsx' | 'pdf',
  report: FinancialReportSummary,
  ctx: ExportContext,
) {
  const dailyHeaders = ['Date', 'Income (INR)', 'Expenses (INR)', 'Profit (INR)', 'Entries'];
  const dailyRows = report.daily.map((d) => [
    formatISTDate(d.date),
    format === 'pdf' ? formatINRPlain(d.income) : Number(d.income).toFixed(2),
    format === 'pdf' ? formatINRPlain(d.expenses) : Number(d.expenses).toFixed(2),
    format === 'pdf' ? formatINRPlain(d.profit) : Number(d.profit).toFixed(2),
    d.count ?? 0,
  ]);

  const monthlyHeaders = ['Month', 'Income (INR)', 'Expenses (INR)', 'Profit (INR)', 'Entries'];
  const monthlyRows = (report.monthly ?? []).map((m) => [
    m.month,
    format === 'pdf' ? formatINRPlain(m.income) : Number(m.income).toFixed(2),
    format === 'pdf' ? formatINRPlain(m.expenses) : Number(m.expenses).toFixed(2),
    format === 'pdf' ? formatINRPlain(m.profit) : Number(m.profit).toFixed(2),
    m.count ?? 0,
  ]);

  const paymentHeaders = ['Payment Method', 'Income (INR)', 'Expenses (INR)', 'Net Flow (INR)', 'Entries'];
  const paymentRows = (report.payment_breakdown ?? []).map((p) => [
    formatPaymentMethod(p.method),
    format === 'pdf' ? formatINRPlain(p.income) : Number(p.income).toFixed(2),
    format === 'pdf' ? formatINRPlain(p.expenses) : Number(p.expenses).toFixed(2),
    format === 'pdf' ? formatINRPlain(p.income - p.expenses) : Number(p.income - p.expenses).toFixed(2),
    p.count ?? 0,
  ]);

  const receptionistHeaders = ['Receptionist', 'Income (INR)', 'Expenses (INR)', 'Transactions'];
  const receptionistRows = report.receptionist_breakdown.map((r) => [
    r.name,
    format === 'pdf' ? formatINRPlain(r.income) : Number(r.income).toFixed(2),
    format === 'pdf' ? formatINRPlain(r.expenses) : Number(r.expenses).toFixed(2),
    r.count,
  ]);

  const quarterHeaders = ['Quarter', 'Income (INR)', 'Expenses (INR)', 'Net Profit (INR)', 'Entries'];
  const quarterRows = (ctx.quarters ?? []).map((q) => [
    q.label,
    format === 'pdf' ? formatINRPlain(q.income) : Number(q.income).toFixed(2),
    format === 'pdf' ? formatINRPlain(q.expenses) : Number(q.expenses).toFixed(2),
    format === 'pdf' ? formatINRPlain(q.profit) : Number(q.profit).toFixed(2),
    q.count ?? 0,
  ]);

  if (format === 'csv') {
    const csv = buildCsvContent(
      dailyHeaders,
      dailyRows,
      getSalonHeaderLines(ctx),
      [
        ['Total Income', formatINR(report.total_income)],
        ['Total Expenses', formatINR(report.total_expenses)],
        ['Net Profit', formatINR(report.net_profit)],
        ['Total Transactions', report.transaction_count],
        ...quarterRows.map((q) => [`Quarter (${q[0]})`, `In ${q[1]} / Out ${q[2]} / Net ${q[3]} (${q[4]})`]),
        ...paymentRows.map((p) => [`Payment (${p[0]})`, `In ${p[1]} / Out ${p[2]} (${p[4]})`]),
        ...monthlyRows.map((m) => [`Month (${m[0]})`, `In ${m[1]} / Out ${m[2]} / Net ${m[3]}`]),
      ],
    );
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `${ctx.fileNameBase}.csv`);
    return;
  }

  if (format === 'xlsx') {
    await exportSheetXlsx(ctx, [
      {
        name: 'Daily Summary',
        headers: dailyHeaders,
        rows: dailyRows,
        totalsRow: [
          'TOTAL',
          Number(report.total_income).toFixed(2),
          Number(report.total_expenses).toFixed(2),
          Number(report.net_profit).toFixed(2),
          report.transaction_count,
        ],
      },
      {
        name: 'Monthly Summary',
        headers: monthlyHeaders,
        rows: monthlyRows,
      },
      ...(quarterRows.length > 0
        ? [
            {
              name: 'Quarterly Summary',
              headers: quarterHeaders,
              rows: quarterRows,
            },
          ]
        : []),
      {
        name: 'Payment Methods',
        headers: paymentHeaders,
        rows: paymentRows,
      },
      {
        name: 'By Receptionist',
        headers: receptionistHeaders,
        rows: receptionistRows,
      },
      {
        name: 'Income by Service',
        headers: ['Service Category', 'Amount (INR)', 'Count'],
        rows: report.service_income.map((s) => [s.name, Number(s.total).toFixed(2), s.count]),
      },
      {
        name: 'Expenses by Category',
        headers: ['Expense Category', 'Amount (INR)', 'Count'],
        rows: report.category_expenses.map((e) => [e.name, Number(e.total).toFixed(2), e.count]),
      },
    ]);
    return;
  }

  const { doc, startY } = await createStyledPdf(ctx, 'portrait');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...PDF_THEME.charcoalText);
  doc.text(
    `Income: ${formatINRPlain(report.total_income)}   |   Expenses: ${formatINRPlain(report.total_expenses)}   |   Net Profit: ${formatINRPlain(report.net_profit)}`,
    40,
    startY + 6,
  );
  doc.setFont('helvetica', 'normal');

  autoTable(doc, {
    head: [dailyHeaders],
    body: dailyRows,
    startY: startY + 20,
    styles: { fontSize: 8, textColor: PDF_THEME.charcoalText },
    headStyles: { fillColor: PDF_THEME.goldTableHead, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: PDF_THEME.ivoryStripe },
  });

  if (monthlyRows.length > 0) {
    const nextY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? startY + 60;
    autoTable(doc, {
      head: [monthlyHeaders],
      body: monthlyRows,
      startY: nextY + 16,
      styles: { fontSize: 8, textColor: PDF_THEME.charcoalText },
      headStyles: { fillColor: PDF_THEME.obsidianGoldHead, textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: PDF_THEME.ivoryStripe },
    });
  }

  if (quarterRows.length > 0) {
    const nextY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? startY + 70;
    autoTable(doc, {
      head: [quarterHeaders],
      body: quarterRows,
      startY: nextY + 16,
      styles: { fontSize: 8, textColor: PDF_THEME.charcoalText },
      headStyles: { fillColor: PDF_THEME.goldTableHead, textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: PDF_THEME.ivoryStripe },
    });
  }

  if (paymentRows.length > 0) {
    const nextY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? startY + 80;
    autoTable(doc, {
      head: [paymentHeaders],
      body: paymentRows,
      startY: nextY + 16,
      styles: { fontSize: 8, textColor: PDF_THEME.charcoalText },
      headStyles: { fillColor: PDF_THEME.goldDark, textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: PDF_THEME.ivoryStripe },
    });
  }

  if (receptionistRows.length > 0) {
    const nextY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? startY + 100;
    autoTable(doc, {
      head: [receptionistHeaders],
      body: receptionistRows,
      startY: nextY + 16,
      styles: { fontSize: 8, textColor: PDF_THEME.charcoalText },
      headStyles: { fillColor: [115, 79, 10], textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: PDF_THEME.ivoryStripe },
    });
  }

  doc.save(`${ctx.fileNameBase}.pdf`);
}

// ============================================================================
// Cash Closings Export
// ============================================================================
export async function exportCashClosings(
  format: 'csv' | 'xlsx' | 'pdf',
  closings: CashClosing[],
  ctx: ExportContext,
) {
  const headers = [
    'Closing Date',
    'Receptionist',
    'Opening Cash',
    'Cash Income',
    'Cash Expenses',
    'Expected Closing',
    'Actual Cash',
    'Difference',
    'Status',
  ];

  let totalDiff = 0;
  const rows = closings.map((c) => {
    totalDiff += Number(c.cash_difference);
    const fmt = (val: number) => (format === 'pdf' ? formatINRPlain(val) : Number(val).toFixed(2));
    return [
      formatISTDate(c.closing_date),
      c.receptionist?.full_name ?? '—',
      fmt(c.opening_cash_balance),
      fmt(c.total_cash_income),
      fmt(c.total_cash_expenses),
      fmt(c.expected_closing_cash),
      fmt(c.actual_cash_available),
      fmt(c.cash_difference),
      c.status,
    ];
  });

  if (format === 'csv') {
    const csv = buildCsvContent(headers, rows, getSalonHeaderLines(ctx), [
      ['Total Records', closings.length],
      ['Net Cash Difference', formatINR(totalDiff)],
    ]);
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `${ctx.fileNameBase}.csv`);
    return;
  }

  if (format === 'xlsx') {
    await exportSheetXlsx(ctx, [
      {
        name: 'Cash Closings',
        headers,
        rows,
        totalsRow: ['TOTAL', `${closings.length} records`, '', '', '', '', '', Number(totalDiff).toFixed(2), ''],
      },
    ]);
    return;
  }

  const { doc, startY } = await createStyledPdf(ctx, 'landscape');
  autoTable(doc, {
    head: [headers],
    body: rows,
    startY,
    styles: { fontSize: 8, cellPadding: 4, textColor: PDF_THEME.charcoalText },
    headStyles: { fillColor: PDF_THEME.goldTableHead, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: PDF_THEME.ivoryStripe },
  });
  doc.save(`${ctx.fileNameBase}.pdf`);
}

// ============================================================================
// Audit Logs Export (CSV / PDF)
// ============================================================================
export async function exportAuditLogs(
  format: 'csv' | 'pdf',
  logs: AuditLog[],
  categoryMap: Map<string, string>,
  ctx: ExportContext,
) {
  const headers = ['Timestamp (IST)', 'Actor', 'Role', 'Action', 'Target', 'Summary', 'Reason'];

  const rows = logs.map((log) => {
    const meta = getAuditActionMeta(log.action);
    const info = buildAuditSummary(log, categoryMap);
    const cleanSummary = format === 'pdf' ? info.summary.replace(/₹/g, 'INR ') : info.summary;
    return [
      formatISTDateTime(log.created_at),
      log.actor?.full_name || log.user_id || 'System',
      log.user_role || 'SYSTEM',
      meta.label,
      info.targetLabel,
      cleanSummary,
      info.reason || '—',
    ];
  });

  if (format === 'csv') {
    const csv = buildCsvContent(headers, rows, getSalonHeaderLines(ctx), [
      ['Total Events', logs.length],
    ]);
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `${ctx.fileNameBase}.csv`);
    return;
  }

  const { doc, startY } = await createStyledPdf(ctx, 'landscape');
  autoTable(doc, {
    head: [headers],
    body: rows,
    startY,
    styles: { fontSize: 8, cellPadding: 4, textColor: PDF_THEME.charcoalText },
    headStyles: { fillColor: PDF_THEME.goldTableHead, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: PDF_THEME.ivoryStripe },
  });
  doc.save(`${ctx.fileNameBase}.pdf`);
}
