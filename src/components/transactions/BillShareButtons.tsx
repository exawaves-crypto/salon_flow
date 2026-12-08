import { useState } from 'react';
import { Copy, Download, Loader2, MessageCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { SalonSettings } from '@/types/database';
import {
  type BillReceiptData,
  buildWhatsAppBillText,
  buildWhatsAppShareUrl,
  downloadCustomerBillPdf,
  formatWhatsAppPhone,
  type ThermalBillPaperSize,
} from '@/utils/whatsappBill';

const PAPER_SIZE_STORAGE_KEY = 'salonflow_thermal_bill_size';

function getStoredPaperSize(): ThermalBillPaperSize {
  try {
    const saved = window.localStorage.getItem(PAPER_SIZE_STORAGE_KEY);
    return saved === '58mm' ? '58mm' : '80mm';
  } catch {
    return '80mm';
  }
}

export function BillShareButtons({
  bill,
  salon,
  compact = false,
  fullWidthOnMobile = false,
}: {
  bill: BillReceiptData;
  salon?: SalonSettings | null;
  compact?: boolean;
  fullWidthOnMobile?: boolean;
}) {
  const [paperSize, setPaperSize] = useState<ThermalBillPaperSize>(getStoredPaperSize);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const whatsappUrl = buildWhatsAppShareUrl(bill, salon);
  const hasPhone = Boolean(formatWhatsAppPhone(bill.customerPhone));

  const handlePaperSizeChange = (nextSize: ThermalBillPaperSize) => {
    setPaperSize(nextSize);
    try {
      window.localStorage.setItem(PAPER_SIZE_STORAGE_KEY, nextSize);
    } catch {
      // Ignore storage failures
    }
  };

  const handleCopyBill = async () => {
    try {
      const text = buildWhatsAppBillText(bill, salon);
      await navigator.clipboard.writeText(text);
      toast.success('Bill receipt copied! Paste in WhatsApp if needed.');
    } catch {
      toast.error('Clipboard permission unavailable in this browser.');
    }
  };

  const handleDownloadPdf = async () => {
    if (generatingPdf) return;
    setGeneratingPdf(true);
    try {
      await downloadCustomerBillPdf(bill, salon, paperSize);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to generate PDF receipt');
    } finally {
      setGeneratingPdf(false);
    }
  };

  return (
    <div
      className={
        fullWidthOnMobile
          ? 'grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full'
          : 'flex flex-wrap items-center gap-2'
      }
    >
      <Button
        asChild
        size="sm"
        className={
          fullWidthOnMobile
            ? 'col-span-2 sm:col-span-1 w-full sm:w-auto bg-emerald-600 text-white hover:bg-emerald-700'
            : 'bg-emerald-600 text-white hover:bg-emerald-700'
        }
        title={
          hasPhone
            ? `Send bill to ${bill.customerPhone} on WhatsApp`
            : 'Open WhatsApp with formatted bill'
        }
      >
        <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
          <MessageCircle className="h-3.5 w-3.5" />
          {compact ? 'WhatsApp Bill' : hasPhone ? 'Send on WhatsApp' : 'Share on WhatsApp'}
        </a>
      </Button>

      <div
        className={
          fullWidthOnMobile
            ? 'col-span-2 sm:col-span-1 flex flex-wrap items-center gap-1.5 w-full sm:w-auto'
            : 'flex flex-wrap items-center gap-1.5'
        }
      >
        <div
          role="group"
          aria-label="Thermal printer roll width"
          className="inline-flex min-h-[40px] sm:min-h-0 sm:h-8 shrink-0 items-center rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] font-medium"
          title="Thermal receipt roll width (58mm / 2-inch or 80mm / 3-inch)"
        >
          {(['80mm', '58mm'] as const).map((size) => (
            <button
              key={size}
              type="button"
              onClick={() => handlePaperSizeChange(size)}
              aria-pressed={paperSize === size}
              className={`rounded-md px-2.5 py-1.5 sm:px-2 sm:py-1 transition-colors ${paperSize === size
                ? 'bg-primary text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
                }`}
            >
              {size}
            </button>
          ))}
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={generatingPdf}
          className={fullWidthOnMobile ? 'flex-1 min-w-0 sm:flex-none bg-white' : undefined}
          onClick={handleDownloadPdf}
          title={`Download ${paperSize} thermal receipt PDF`}
        >
          {generatingPdf ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
          PDF Bill ({paperSize})
        </Button>
      </div>

      <Button
        type="button"
        size="sm"
        variant={fullWidthOnMobile ? 'outline' : 'ghost'}
        className={fullWidthOnMobile ? 'col-span-2 sm:col-span-1 w-full sm:w-auto bg-white' : undefined}
        onClick={handleCopyBill}
      >
        <Copy className="h-3.5 w-3.5" />
        Copy
      </Button>
    </div>
  );
}
