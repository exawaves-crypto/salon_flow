import { jsPDF } from 'jspdf';
import salonIconImg from '@/assets/pdf-salon-icon.png';
import salonNameImg from '@/assets/pdf-salon-name.png';
import { COMPANY_INFO } from '@/config/company';
import type { PaymentMethod, SalonSettings, Transaction } from '@/types/database';
import { formatINR, formatINRPlain, formatISTDate, formatPaymentMethod } from '@/utils/format';
import { loadBrandPdfAssets } from '@/utils/pdfBranding';

export type ThermalBillPaperSize = '80mm' | '58mm';

const MM_TO_PT = 72 / 25.4;

export const THERMAL_BILL_PAPER_SPECS: Record<
  ThermalBillPaperSize,
  {
    label: string;
    shortLabel: string;
    widthMm: number;
    contentWidthMm: number;
    paddingCss: string;
    printFontPx: number;
    printSmallFontPx: number;
    printTitleFontPx: number;
    printTotalFontPx: number;
    widthPt: number;
    marginX: number;
    bodyFontPt: number;
    smallFontPt: number;
    titleFontPt: number;
    totalFontPt: number;
    iconSize: number;
    wordmarkH: number;
    lineHeightPt: number;
    rowGapPt: number;
  }
> = {
  '80mm': {
    label: '80mm (3" Thermal)',
    shortLabel: '80mm',
    widthMm: 80,
    contentWidthMm: 72,
    paddingCss: '3mm 4mm',
    printFontPx: 11.5,
    printSmallFontPx: 9.5,
    printTitleFontPx: 13,
    printTotalFontPx: 14,
    widthPt: Number((80 * MM_TO_PT).toFixed(2)),
    marginX: 11,
    bodyFontPt: 8.5,
    smallFontPt: 7.5,
    titleFontPt: 9.5,
    totalFontPt: 11,
    iconSize: 24,
    wordmarkH: 30,
    lineHeightPt: 10.5,
    rowGapPt: 3,
  },
  '58mm': {
    label: '58mm (2" Thermal)',
    shortLabel: '58mm',
    widthMm: 58,
    contentWidthMm: 52,
    paddingCss: '2.5mm 3mm',
    printFontPx: 9.5,
    printSmallFontPx: 8,
    printTitleFontPx: 10.5,
    printTotalFontPx: 11.5,
    widthPt: Number((58 * MM_TO_PT).toFixed(2)),
    marginX: 8,
    bodyFontPt: 7.5,
    smallFontPt: 6.5,
    titleFontPt: 8.5,
    totalFontPt: 9.5,
    iconSize: 18,
    wordmarkH: 22,
    lineHeightPt: 9.2,
    rowGapPt: 2.5,
  },
};

export interface BillReceiptData {
  transactionNumber: string;
  transactionDate: string;
  customerName?: string | null;
  customerPhone?: string | null;
  categoryName?: string | null;
  serviceName?: string | null;
  description: string;
  grossAmount?: number | null;
  discountAmount?: number | null;
  couponCode?: string | null;
  amount: number;
  paymentMethod: PaymentMethod;
  stylistNames?: string[];
  notes?: string | null;
}

/**
 * Normalizes a phone string into international digits expected by https://wa.me/<digits>.
 * 10-digit Indian numbers default to country code '91'. Returns null if invalid.
 */
export function formatWhatsAppPhone(rawPhone?: string | null): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return null;

  // Strip leading trunk '0' from 11-digit local numbers like 09876543210
  if (digits.length === 11 && digits.startsWith('0')) {
    return `91${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `91${digits}`;
  }
  if (digits.length >= 11 && digits.length <= 15) {
    return digits;
  }
  return null;
}

export function transactionToBillReceipt(
  tx: Transaction,
  fallbackCategoryName?: string | null,
  fallbackStylistNames?: string[],
): BillReceiptData {
  const stylistNames =
    fallbackStylistNames && fallbackStylistNames.length > 0
      ? fallbackStylistNames
      : (tx.staff_assignments ?? []).map((sa) => sa.full_name).filter(Boolean);

  return {
    transactionNumber: tx.transaction_number,
    transactionDate: tx.transaction_date,
    customerName: tx.customer_name,
    customerPhone: tx.customer_phone,
    categoryName: tx.category?.name ?? fallbackCategoryName ?? null,
    serviceName: tx.service_name,
    description: tx.description,
    grossAmount: tx.gross_amount,
    discountAmount: tx.discount_amount,
    couponCode: tx.coupon_code ?? null,
    amount: Number(tx.amount),
    paymentMethod: tx.payment_method,
    stylistNames,
    notes: tx.notes,
  };
}

export function buildWhatsAppBillText(
  bill: BillReceiptData,
  salon?: SalonSettings | null,
): string {
  const salonName = salon?.salon_name?.trim() || COMPANY_INFO.clientName;
  const customerName = bill.customerName?.trim() || '';
  const gross = Number(bill.grossAmount ?? bill.amount);
  const discount = Number(bill.discountAmount ?? 0);
  const net = Number(bill.amount);

  const serviceParts = [bill.categoryName, bill.serviceName || bill.description]
    .map((p) => p?.trim())
    .filter(Boolean);
  const serviceLabel = Array.from(new Set(serviceParts)).join(' — ');

  const lines: string[] = [
    `*${salonName}*`,
    ...(salon?.address?.trim() ? [salon.address.trim()] : []),
    ...(salon?.phone?.trim() ? [`Phone: ${salon.phone.trim()}`] : []),
    `--------------------------------`,
    ...(customerName
      ? [
          `Dear *${customerName}*,`,
          `Thank you for visiting *${salonName}*! Here is your service bill:`,
          ``,
        ]
      : []),
    `*SERVICE BILL / RECEIPT*`,
    `Bill No: *${bill.transactionNumber}*`,
    `Date: ${formatISTDate(bill.transactionDate)}`,
    ...(customerName ? [`Customer: ${customerName}`] : []),
    ...(serviceLabel ? [`Service: ${serviceLabel}`] : []),
    ...(bill.stylistNames && bill.stylistNames.length > 0
      ? [`Stylist: ${bill.stylistNames.join(', ')}`]
      : []),
    `--------------------------------`,
  ];

  if (discount > 0 && gross > net) {
    lines.push(`Service Amount: ${formatINR(gross)}`);
    lines.push(
      bill.couponCode?.trim()
        ? `Discount (${bill.couponCode.trim()}): -${formatINR(discount)}`
        : `Discount: -${formatINR(discount)}`,
    );
  }

  lines.push(`*Total Paid: ${formatINR(net)}*`);
  lines.push(`Payment Mode: ${formatPaymentMethod(bill.paymentMethod)}`);
  lines.push(`--------------------------------`);
  lines.push(
    customerName
      ? `Thank you *${customerName}*! We look forward to seeing you again at *${salonName}*.`
      : `Thank you for visiting *${salonName}*! We look forward to seeing you again.`,
  );

  return lines.join('\n');
}

export function buildWhatsAppShareUrl(
  bill: BillReceiptData,
  salon?: SalonSettings | null,
): string {
  const message = buildWhatsAppBillText(bill, salon);
  const phone = formatWhatsAppPhone(bill.customerPhone);
  const encoded = encodeURIComponent(message);
  return phone
    ? `https://wa.me/${phone}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

type BrandAssets = Awaited<ReturnType<typeof loadBrandPdfAssets>>;

function layoutThermalReceiptPdf(
  doc: jsPDF,
  bill: BillReceiptData,
  salon: SalonSettings | null | undefined,
  paperSize: ThermalBillPaperSize,
  assets: BrandAssets,
  draw: boolean,
  pageHeightPt?: number,
): number {
  const spec = THERMAL_BILL_PAPER_SPECS[paperSize];
  const pageWidth = spec.widthPt;
  const marginX = spec.marginX;
  const contentWidth = pageWidth - marginX * 2;
  const centerX = pageWidth / 2;
  const rightX = pageWidth - marginX;

  const salonName = salon?.salon_name?.trim() || COMPANY_INFO.clientName;
  const customerName = bill.customerName?.trim() || '';
  const gross = Number(bill.grossAmount ?? bill.amount);
  const discount = Number(bill.discountAmount ?? 0);
  const net = Number(bill.amount);

  const serviceParts = [bill.categoryName, bill.serviceName || bill.description]
    .map((p) => p?.trim())
    .filter(Boolean);
  const serviceLabel = Array.from(new Set(serviceParts)).join(' - ') || bill.description;

  let y = 10;

  // Draw centered Salon Icon watermark behind receipt content on the final pass
  const watermarkAsset = assets.iconWatermark ?? assets.icon;
  if (draw && pageHeightPt && watermarkAsset) {
    const maxWatermarkW = contentWidth * (paperSize === '58mm' ? 0.58 : 0.62);
    const maxWatermarkH = Math.min(maxWatermarkW / watermarkAsset.aspectRatio, pageHeightPt * 0.45);
    let wmW = maxWatermarkW;
    let wmH = wmW / watermarkAsset.aspectRatio;
    if (wmH > maxWatermarkH) {
      wmH = maxWatermarkH;
      wmW = wmH * watermarkAsset.aspectRatio;
    }
    const wmX = centerX - wmW / 2;
    const wmY = Math.max(48, pageHeightPt * 0.54 - wmH / 2);

    if (assets.iconWatermark) {
      doc.addImage(assets.iconWatermark.dataUrl, 'PNG', wmX, wmY, wmW, wmH);
    } else if (typeof (doc as unknown as { GState?: unknown }).GState === 'function') {
      const GStateCtor = (doc as unknown as { GState: new (opts: { opacity: number }) => unknown }).GState;
      doc.saveGraphicsState();
      doc.setGState(new GStateCtor({ opacity: 0.14 }));
      doc.addImage(watermarkAsset.dataUrl, 'PNG', wmX, wmY, wmW, wmH);
      doc.restoreGraphicsState();
    }
  }

  const drawDashedRule = () => {
    if (draw) {
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.6);
      doc.setLineDashPattern([2, 2], 0);
      doc.line(marginX, y, rightX, y);
      doc.setLineDashPattern([], 0);
    }
    y += 9;
  };

  // 1. Centered Salon Name Wordmark Header (Salon Icon moved to center watermark)
  if (assets.wordmark) {
    const maxW = contentWidth * 0.88;
    let drawH = spec.wordmarkH;
    let drawW = drawH * assets.wordmark.aspectRatio;
    if (drawW > maxW) {
      drawW = maxW;
      drawH = drawW / assets.wordmark.aspectRatio;
    }
    if (draw) {
      doc.addImage(assets.wordmark.dataUrl, 'PNG', centerX - drawW / 2, y, drawW, drawH);
    }
    y += drawH + 5;
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(spec.titleFontPt + 2);
    const wrappedName = doc.splitTextToSize(salonName.toUpperCase(), contentWidth);
    if (draw) {
      doc.setTextColor(0, 0, 0);
      wrappedName.forEach((line: string, idx: number) => {
        doc.text(line, centerX, y + spec.titleFontPt + idx * (spec.lineHeightPt + 1), {
          align: 'center',
        });
      });
    }
    y += wrappedName.length * (spec.lineHeightPt + 1) + 4;
  }

  // Contact block (centered)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(spec.smallFontPt);
  if (salon?.address?.trim()) {
    const wrappedAddr = doc.splitTextToSize(salon.address.trim(), contentWidth);
    if (draw) {
      doc.setTextColor(25, 25, 25);
      wrappedAddr.forEach((line: string, idx: number) => {
        doc.text(line, centerX, y + spec.smallFontPt + idx * (spec.smallFontPt + 2), {
          align: 'center',
        });
      });
    }
    y += wrappedAddr.length * (spec.smallFontPt + 2) + 2;
  }
  if (salon?.phone?.trim()) {
    if (draw) {
      doc.setTextColor(25, 25, 25);
      doc.text(`Ph: ${salon.phone.trim()}`, centerX, y + spec.smallFontPt, { align: 'center' });
    }
    y += spec.smallFontPt + 4;
  }

  y += 2;
  drawDashedRule();

  // 2. Receipt Header & Metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(spec.titleFontPt);
  if (draw) {
    doc.setTextColor(0, 0, 0);
    doc.text('SERVICE RECEIPT', centerX, y, { align: 'center' });
  }
  y += spec.lineHeightPt + 3;

  const labelColW = paperSize === '58mm' ? 42 : 56;
  const maxValW = Math.max(60, contentWidth - labelColW);
  const writeMetaRow = (label: string, value: string, boldValue = false) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(spec.bodyFontPt);
    if (draw) {
      doc.setTextColor(35, 35, 35);
      doc.text(label, marginX, y);
    }
    doc.setFont('helvetica', boldValue ? 'bold' : 'normal');
    const wrapped = doc.splitTextToSize(value, maxValW);
    if (draw) {
      doc.setTextColor(0, 0, 0);
      wrapped.forEach((line: string, idx: number) => {
        doc.text(line, rightX, y + idx * (spec.lineHeightPt - 1), { align: 'right' });
      });
    }
    doc.setFont('helvetica', 'normal');
    y += Math.max(1, wrapped.length) * (spec.lineHeightPt - 1) + spec.rowGapPt;
  };

  writeMetaRow('Bill No:', bill.transactionNumber, true);
  writeMetaRow('Date:', formatISTDate(bill.transactionDate));
  if (customerName) writeMetaRow('Customer:', customerName);
  if (bill.customerPhone?.trim()) writeMetaRow('Phone:', bill.customerPhone.trim());
  writeMetaRow('Pay Mode:', formatPaymentMethod(bill.paymentMethod));

  y += 2;
  drawDashedRule();

  // 3. Service Itemized Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(spec.smallFontPt);
  if (draw) {
    doc.setTextColor(0, 0, 0);
    doc.text('SERVICE / ITEM', marginX, y);
    doc.text('AMOUNT', rightX, y, { align: 'right' });
  }
  y += 4;
  drawDashedRule();

  // Service Line Item
  const lineAmount = discount > 0 && gross > net ? gross : net;
  const amtText = formatINRPlain(lineAmount);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(spec.bodyFontPt);
  const amtWidth = doc.getTextWidth(amtText) + 6;
  const serviceColW = Math.max(60, contentWidth - amtWidth);
  const wrappedService = doc.splitTextToSize(serviceLabel, serviceColW);

  if (draw) {
    doc.setTextColor(0, 0, 0);
    doc.text(amtText, rightX, y, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    wrappedService.forEach((line: string, idx: number) => {
      doc.text(line, marginX, y + idx * spec.lineHeightPt);
    });
  }
  y += Math.max(1, wrappedService.length) * spec.lineHeightPt + 2;

  if (bill.stylistNames && bill.stylistNames.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(spec.smallFontPt);
    const stylistText = `Stylist: ${bill.stylistNames.join(', ')}`;
    const wrappedStylist = doc.splitTextToSize(stylistText, contentWidth);
    if (draw) {
      doc.setTextColor(40, 40, 40);
      wrappedStylist.forEach((line: string, idx: number) => {
        doc.text(line, marginX, y + idx * (spec.lineHeightPt - 1));
      });
    }
    y += wrappedStylist.length * (spec.lineHeightPt - 1) + 2;
  }

  y += 2;
  drawDashedRule();

  // 4. Totals Block
  if (discount > 0 && gross > net) {
    writeMetaRow('Subtotal', formatINRPlain(gross));
    writeMetaRow(
      bill.couponCode?.trim() ? `Discount (${bill.couponCode.trim()})` : 'Discount',
      `-${formatINRPlain(discount)}`,
    );
    y += 1;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(spec.totalFontPt);
  if (draw) {
    doc.setTextColor(0, 0, 0);
    doc.text('TOTAL PAID', marginX, y);
    doc.text(formatINRPlain(net), rightX, y, { align: 'right' });
  }
  doc.setFont('helvetica', 'normal');
  y += spec.totalFontPt + 4;

  drawDashedRule();

  // 5. Optional Notes
  if (bill.notes?.trim()) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(spec.smallFontPt);
    const wrappedNotes = doc.splitTextToSize(`Note: ${bill.notes.trim()}`, contentWidth);
    if (draw) {
      doc.setTextColor(40, 40, 40);
      wrappedNotes.forEach((line: string, idx: number) => {
        doc.text(line, marginX, y + idx * (spec.lineHeightPt - 1));
      });
    }
    y += wrappedNotes.length * (spec.lineHeightPt - 1) + 4;
  }

  // 6. Personalized Footer
  if (customerName) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(spec.bodyFontPt);
    if (draw) {
      doc.setTextColor(0, 0, 0);
      doc.text(`Thank you, ${customerName}!`, centerX, y, { align: 'center' });
    }
    y += spec.lineHeightPt + 1;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(spec.smallFontPt);
  const visitMsg = `Thank you for visiting ${salonName}!`;
  const wrappedVisit = doc.splitTextToSize(visitMsg, contentWidth);
  if (draw) {
    doc.setTextColor(25, 25, 25);
    wrappedVisit.forEach((line: string, idx: number) => {
      doc.text(line, centerX, y + idx * (spec.smallFontPt + 2), { align: 'center' });
    });
  }
  y += wrappedVisit.length * (spec.smallFontPt + 2) + 2;

  doc.setFontSize(Math.max(6, spec.smallFontPt - 0.8));
  if (draw) {
    doc.setTextColor(70, 70, 70);
    doc.text(COMPANY_INFO.poweredByText, centerX, y, { align: 'center' });
  }
  y += 12;

  return y;
}

export async function buildCustomerBillPdfDoc(
  bill: BillReceiptData,
  salon?: SalonSettings | null,
  paperSize: ThermalBillPaperSize = '80mm',
): Promise<jsPDF> {
  const assets = await loadBrandPdfAssets();
  const spec = THERMAL_BILL_PAPER_SPECS[paperSize];

  // Pass 1: Measure exact dynamic receipt height for the thermal paper roll
  const measureDoc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: [spec.widthPt, 1400] });
  const measuredHeight = layoutThermalReceiptPdf(measureDoc, bill, salon, paperSize, assets, false);
  const finalHeightPt = Math.max(spec.widthPt + 40, Math.ceil(measuredHeight));

  // Pass 2: Render crisp thermal receipt sized tightly to roll width + content height
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: [spec.widthPt, finalHeightPt],
  });
  layoutThermalReceiptPdf(doc, bill, salon, paperSize, assets, true, finalHeightPt);
  return doc;
}

export async function downloadCustomerBillPdf(
  bill: BillReceiptData,
  salon?: SalonSettings | null,
  paperSize: ThermalBillPaperSize = '80mm',
): Promise<void> {
  const doc = await buildCustomerBillPdfDoc(bill, salon, paperSize);
  doc.save(`${bill.transactionNumber}-${paperSize}-receipt.pdf`);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildThermalReceiptPrintHtml(
  bill: BillReceiptData,
  salon?: SalonSettings | null,
  paperSize: ThermalBillPaperSize = '80mm',
  assets?: { wordmarkUrl?: string | null; iconUrl?: string | null },
): string {
  const spec = THERMAL_BILL_PAPER_SPECS[paperSize];
  const salonName = salon?.salon_name?.trim() || COMPANY_INFO.clientName;
  const customerName = bill.customerName?.trim() || '';
  const gross = Number(bill.grossAmount ?? bill.amount);
  const discount = Number(bill.discountAmount ?? 0);
  const net = Number(bill.amount);
  const lineAmount = discount > 0 && gross > net ? gross : net;

  const serviceParts = [bill.categoryName, bill.serviceName || bill.description]
    .map((p) => p?.trim())
    .filter(Boolean);
  const serviceLabel = Array.from(new Set(serviceParts)).join(' - ') || bill.description;

  const metaRows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Bill No:', value: bill.transactionNumber, bold: true },
    { label: 'Date:', value: formatISTDate(bill.transactionDate) },
    ...(customerName ? [{ label: 'Customer:', value: customerName }] : []),
    ...(bill.customerPhone?.trim() ? [{ label: 'Phone:', value: bill.customerPhone.trim() }] : []),
    { label: 'Pay Mode:', value: formatPaymentMethod(bill.paymentMethod) },
  ];

  const wordmarkMaxH = paperSize === '58mm' ? '26px' : '36px';
  const watermarkSize = paperSize === '58mm' ? '28mm' : '38mm';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(bill.transactionNumber)} - ${spec.shortLabel} Receipt</title>
  <style>
    @page {
      size: ${spec.widthMm}mm auto;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      width: ${spec.widthMm}mm;
      max-width: ${spec.widthMm}mm;
      margin: 0 auto;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: Arial, Helvetica, sans-serif;
      font-size: ${spec.printFontPx}px;
      line-height: 1.32;
    }
    .receipt {
      position: relative;
      width: ${spec.widthMm}mm;
      max-width: ${spec.widthMm}mm;
      padding: ${spec.paddingCss};
      margin: 0 auto;
      overflow-wrap: break-word;
      word-break: break-word;
    }
    .watermark {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 0;
    }
    .watermark img {
      width: ${watermarkSize};
      height: auto;
      opacity: 0.12;
      filter: grayscale(100%);
    }
    .content {
      position: relative;
      z-index: 1;
      width: 100%;
    }
    .header {
      text-align: center;
      margin-bottom: 4px;
    }
    .wordmark {
      max-width: 90%;
      max-height: ${wordmarkMaxH};
      height: auto;
      display: block;
      margin: 0 auto 3px;
    }
    .salon-title {
      font-size: ${spec.printTitleFontPx + 2}px;
      font-weight: 700;
      letter-spacing: 0.3px;
      margin: 0 0 2px;
    }
    .small {
      font-size: ${spec.printSmallFontPx}px;
      color: #1f2937;
    }
    .rule {
      border-top: 1px dashed #000000;
      margin: ${paperSize === '58mm' ? '4px 0' : '6px 0'};
      height: 0;
    }
    .section-title {
      text-align: center;
      font-weight: 700;
      font-size: ${spec.printTitleFontPx}px;
      margin: 2px 0 4px;
    }
    .row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 4px;
      margin-bottom: 2px;
    }
    .row-label {
      color: #1f2937;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .row-val {
      text-align: right;
      min-width: 0;
      word-break: break-word;
    }
    .bold { font-weight: 700; }
    .total-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 4px;
      font-size: ${spec.printTotalFontPx}px;
      font-weight: 700;
      margin: 3px 0;
    }
    .footer {
      text-align: center;
      margin-top: 4px;
    }
    @media print {
      html, body {
        width: ${spec.widthMm}mm;
        max-width: ${spec.widthMm}mm;
        margin: 0;
      }
    }
  </style>
</head>
<body data-paper-size="${spec.shortLabel}" data-width-mm="${spec.widthMm}">
  <div class="receipt" style="width:${spec.widthMm}mm;max-width:${spec.widthMm}mm;">
    ${
      assets?.iconUrl
        ? `<div class="watermark"><img src="${escapeHtml(assets.iconUrl)}" alt="" /></div>`
        : ''
    }
    <div class="content">
      <div class="header">
        ${
          assets?.wordmarkUrl
            ? `<img class="wordmark" src="${escapeHtml(assets.wordmarkUrl)}" alt="${escapeHtml(salonName)}" />`
            : `<div class="salon-title">${escapeHtml(salonName.toUpperCase())}</div>`
        }
        ${salon?.address?.trim() ? `<div class="small">${escapeHtml(salon.address.trim())}</div>` : ''}
        ${salon?.phone?.trim() ? `<div class="small">Ph: ${escapeHtml(salon.phone.trim())}</div>` : ''}
      </div>
      <div class="rule"></div>
      <div class="section-title">SERVICE RECEIPT</div>
      ${metaRows
        .map(
          (r) =>
            `<div class="row"><span class="row-label">${escapeHtml(r.label)}</span><span class="row-val${r.bold ? ' bold' : ''}">${escapeHtml(r.value)}</span></div>`,
        )
        .join('')}
      <div class="rule"></div>
      <div class="row small bold"><span>SERVICE / ITEM</span><span>AMOUNT</span></div>
      <div class="rule"></div>
      <div class="row">
        <span style="flex:1;min-width:0;padding-right:4px;">${escapeHtml(serviceLabel)}</span>
        <span class="bold" style="white-space:nowrap;">${escapeHtml(formatINRPlain(lineAmount))}</span>
      </div>
      ${
        bill.stylistNames && bill.stylistNames.length > 0
          ? `<div class="small" style="margin-top:2px;">Stylist: ${escapeHtml(bill.stylistNames.join(', '))}</div>`
          : ''
      }
      <div class="rule"></div>
      ${
        discount > 0 && gross > net
          ? `<div class="row"><span>Subtotal</span><span>${escapeHtml(formatINRPlain(gross))}</span></div>
             <div class="row"><span>${escapeHtml(bill.couponCode?.trim() ? `Discount (${bill.couponCode.trim()})` : 'Discount')}</span><span>-${escapeHtml(formatINRPlain(discount))}</span></div>`
          : ''
      }
      <div class="total-row">
        <span>TOTAL PAID</span>
        <span>${escapeHtml(formatINRPlain(net))}</span>
      </div>
      <div class="rule"></div>
      ${
        bill.notes?.trim()
          ? `<div class="small" style="margin-bottom:4px;">Note: ${escapeHtml(bill.notes.trim())}</div>`
          : ''
      }
      <div class="footer">
        ${customerName ? `<div class="bold">Thank you, ${escapeHtml(customerName)}!</div>` : ''}
        <div class="small">Thank you for visiting ${escapeHtml(salonName)}!</div>
        <div class="small" style="opacity:0.75;margin-top:2px;">${escapeHtml(COMPANY_INFO.poweredByText)}</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export async function printCustomerBillThermal(
  bill: BillReceiptData,
  salon?: SalonSettings | null,
  paperSize: ThermalBillPaperSize = '80mm',
): Promise<void> {
  const assets = await loadBrandPdfAssets();
  const html = buildThermalReceiptPrintHtml(bill, salon, paperSize, {
    wordmarkUrl: assets.wordmark?.dataUrl ?? salonNameImg,
    iconUrl: assets.iconWatermark?.dataUrl ?? assets.icon?.dataUrl ?? salonIconImg,
  });

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  await new Promise<void>((resolve, reject) => {
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      cleanup();
      reject(new Error('Unable to initialize thermal print frame'));
      return;
    }

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        cleanup();
        resolve();
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Print failed'));
      }
    };

    doc.open();
    doc.write(html);
    doc.close();
  });
}
