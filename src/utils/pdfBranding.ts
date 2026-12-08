import type { jsPDF } from 'jspdf';
import salonIconImg from '../../img/Salon Icon.png';
import salonNameImg from '../../img/Salon Name.png';
import { COMPANY_INFO } from '@/config/company';
import type { SalonSettings } from '@/types/database';

interface CroppedPngAsset {
  dataUrl: string;
  aspectRatio: number; // width / height
}

interface BrandPdfAssets {
  icon: CroppedPngAsset | null;
  wordmark: CroppedPngAsset | null;
}

// Shining Gold & White RGB palette for jsPDF
export const PDF_THEME = {
  goldBar: [200, 147, 26] as [number, number, number], // #C8931A
  goldHighlight: [229, 193, 88] as [number, number, number], // #E5C158
  goldDark: [142, 97, 9] as [number, number, number], // #8E6109
  goldTableHead: [166, 116, 14] as [number, number, number], // #A6740E
  obsidianGoldHead: [48, 38, 22] as [number, number, number], // #302616
  ivoryBg: [255, 252, 242] as [number, number, number], // #FFFCF2
  ivoryStripe: [253, 249, 238] as [number, number, number], // #FDF9EE
  champagneBorder: [229, 210, 154] as [number, number, number], // #E5D29A
  charcoalText: [36, 29, 22] as [number, number, number], // #241D16
  mutedBronze: [107, 91, 62] as [number, number, number], // #6B5B3E
} as const;

let cachedAssetsPromise: Promise<BrandPdfAssets> | null = null;

function cropTransparentPngToDataUrl(
  src: string,
  paddingRatio: number,
  maxDimensionPx: number,
): Promise<CroppedPngAsset | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: CroppedPngAsset | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(res);
    };
    const timeoutId = setTimeout(() => finish(null), 1500);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const srcCanvas = document.createElement('canvas');
        srcCanvas.width = img.naturalWidth || img.width;
        srcCanvas.height = img.naturalHeight || img.height;
        const srcCtx = srcCanvas.getContext('2d');
        if (!srcCtx || srcCanvas.width === 0 || srcCanvas.height === 0) {
          finish(null);
          return;
        }
        srcCtx.drawImage(img, 0, 0);

        const { data, width, height } = srcCtx.getImageData(
          0,
          0,
          srcCanvas.width,
          srcCanvas.height,
        );

        let minX = width;
        let minY = height;
        let maxX = -1;
        let maxY = -1;

        for (let y = 0; y < height; y += 2) {
          for (let x = 0; x < width; x += 2) {
            const alpha = data[(y * width + x) * 4 + 3];
            if (alpha > 12) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }

        if (maxX <= minX || maxY <= minY) {
          finish(null);
          return;
        }

        const rawW = maxX - minX + 1;
        const rawH = maxY - minY + 1;
        const padX = Math.round(rawW * paddingRatio);
        const padY = Math.round(rawH * paddingRatio);

        const sx = Math.max(0, minX - padX);
        const sy = Math.max(0, minY - padY);
        const ex = Math.min(width - 1, maxX + padX);
        const ey = Math.min(height - 1, maxY + padY);
        const cw = ex - sx + 1;
        const ch = ey - sy + 1;

        const scale = Math.min(1, maxDimensionPx / Math.max(cw, ch));
        const outW = Math.max(1, Math.round(cw * scale));
        const outH = Math.max(1, Math.round(ch * scale));

        const outCanvas = document.createElement('canvas');
        outCanvas.width = outW;
        outCanvas.height = outH;
        const outCtx = outCanvas.getContext('2d');
        if (!outCtx) {
          finish(null);
          return;
        }

        outCtx.drawImage(srcCanvas, sx, sy, cw, ch, 0, 0, outW, outH);
        finish({
          dataUrl: outCanvas.toDataURL('image/png'),
          aspectRatio: outW / outH,
        });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = src;
  });
}

export function loadBrandPdfAssets(): Promise<BrandPdfAssets> {
  if (!cachedAssetsPromise) {
    cachedAssetsPromise = Promise.all([
      cropTransparentPngToDataUrl(salonIconImg, 0.04, 360),
      cropTransparentPngToDataUrl(salonNameImg, 0.03, 520),
    ]).then(([icon, wordmark]) => ({ icon, wordmark }));
  }
  return cachedAssetsPromise;
}

export interface PdfBrandHeaderOptions {
  salon?: SalonSettings | null;
  title?: string;
  subtitle?: string;
  compact?: boolean;
}

/**
 * Renders the unified Shining Gold & White Lovely Salon header (Icon + Wordmark + Contact + Report Title)
 * across every exported PDF document, returning the safe `startY` coordinate below the header.
 */
export async function renderPdfBrandHeader(
  doc: jsPDF,
  options: PdfBrandHeaderOptions,
): Promise<number> {
  const assets = await loadBrandPdfAssets();
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = options.compact ? 28 : 40;
  const contentWidth = pageWidth - marginX * 2;
  const compact = Boolean(options.compact);

  const salonName = options.salon?.salon_name?.trim() || COMPANY_INFO.clientName;
  const contactParts = compact
    ? [options.salon?.address?.trim(), options.salon?.phone?.trim()].filter(Boolean)
    : [options.salon?.address?.trim(), options.salon?.phone?.trim(), options.salon?.email?.trim()].filter(
        Boolean,
      );
  const contactLine = contactParts.join(' | ');

  // Top metallic gold edge stripe
  doc.setFillColor(...PDF_THEME.goldBar);
  doc.rect(0, 0, pageWidth, compact ? 5 : 6, 'F');

  const boxTop = compact ? 14 : 20;
  const boxHeight = compact ? (contactLine ? 66 : 54) : contactLine ? 78 : 66;

  // Crisp ivory-white framed brand card
  doc.setFillColor(...PDF_THEME.ivoryBg);
  doc.setDrawColor(...PDF_THEME.champagneBorder);
  doc.setLineWidth(1);
  doc.roundedRect(marginX, boxTop, contentWidth, boxHeight, 8, 8, 'FD');

  // Subtle gold left accent pill inside header box
  doc.setFillColor(...PDF_THEME.goldBar);
  doc.roundedRect(marginX, boxTop, 4, boxHeight, 2, 2, 'F');

  // Icon badge container on left
  const iconBoxSize = compact ? 38 : 46;
  const iconBoxX = marginX + (compact ? 12 : 16);
  const iconBoxY = boxTop + Math.round((boxHeight - iconBoxSize) / 2);

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...PDF_THEME.goldHighlight);
  doc.setLineWidth(1.1);
  doc.roundedRect(iconBoxX, iconBoxY, iconBoxSize, iconBoxSize, 7, 7, 'FD');

  if (assets.icon) {
    const pad = 4;
    const maxW = iconBoxSize - pad * 2;
    const maxH = iconBoxSize - pad * 2;
    let drawW = maxW;
    let drawH = drawW / assets.icon.aspectRatio;
    if (drawH > maxH) {
      drawH = maxH;
      drawW = drawH * assets.icon.aspectRatio;
    }
    const drawX = iconBoxX + (iconBoxSize - drawW) / 2;
    const drawY = iconBoxY + (iconBoxSize - drawH) / 2;
    doc.addImage(assets.icon.dataUrl, 'PNG', drawX, drawY, drawW, drawH);
  }

  // Salon Name PNG wordmark (next to icon)
  const textStartX = iconBoxX + iconBoxSize + (compact ? 10 : 14);
  const wordmarkMaxW = compact ? contentWidth - iconBoxSize - 38 : Math.min(200, contentWidth * 0.42);
  const wordmarkH = compact ? 22 : 27;
  const wordmarkTopY = boxTop + (contactLine ? (compact ? 11 : 13) : Math.round((boxHeight - wordmarkH) / 2));

  if (assets.wordmark) {
    let drawW = wordmarkH * assets.wordmark.aspectRatio;
    let drawH = wordmarkH;
    if (drawW > wordmarkMaxW) {
      drawW = wordmarkMaxW;
      drawH = drawW / assets.wordmark.aspectRatio;
    }
    doc.addImage(assets.wordmark.dataUrl, 'PNG', textStartX, wordmarkTopY, drawW, drawH);
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(compact ? 15 : 18);
    doc.setTextColor(...PDF_THEME.goldDark);
    doc.text(salonName, textStartX, wordmarkTopY + (compact ? 15 : 19));
    doc.setFont('helvetica', 'normal');
  }

  if (contactLine) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(compact ? 7.5 : 8.5);
    doc.setTextColor(...PDF_THEME.mutedBronze);
    const maxContactW = compact ? contentWidth - iconBoxSize - 38 : contentWidth * 0.48;
    const wrappedContact = doc.splitTextToSize(contactLine, maxContactW);
    doc.text(wrappedContact.slice(0, 2), textStartX, wordmarkTopY + wordmarkH + (compact ? 9 : 11));
  }

  // Right-aligned Report Title & Period (for A4 reports)
  if (!compact && options.title) {
    const rightX = marginX + contentWidth - 14;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(...PDF_THEME.goldDark);
    doc.text(options.title, rightX, boxTop + 28, { align: 'right', maxWidth: contentWidth * 0.44 });

    if (options.subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...PDF_THEME.mutedBronze);
      doc.text(options.subtitle, rightX, boxTop + 44, { align: 'right', maxWidth: contentWidth * 0.44 });
    }

    doc.setFontSize(7.5);
    doc.setTextColor(150, 125, 78);
    doc.text(`${COMPANY_INFO.appName} · ${COMPANY_INFO.poweredByText}`, rightX, boxTop + 59, {
      align: 'right',
    });
  }

  // Bottom shining gold accent rule
  const ruleY = boxTop + boxHeight + (compact ? 10 : 12);
  doc.setDrawColor(...PDF_THEME.goldHighlight);
  doc.setLineWidth(1);
  doc.line(marginX, ruleY, marginX + contentWidth, ruleY);

  return ruleY + (compact ? 16 : 16);
}
