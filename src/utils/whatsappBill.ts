import { jsPDF } from 'jspdf';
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
