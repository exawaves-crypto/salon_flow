import { jsPDF } from 'jspdf';
import { describe, expect, it, vi } from 'vitest';
import type { SalonSettings, Transaction } from '@/types/database';
import * as pdfBranding from '@/utils/pdfBranding';
import {
  buildCustomerBillPdfDoc,
  buildWhatsAppBillText,
  buildWhatsAppShareUrl,
  formatWhatsAppPhone,
  THERMAL_BILL_PAPER_SPECS,
  transactionToBillReceipt,
} from '@/utils/whatsappBill';

const SAMPLE_SALON: SalonSettings = {
  id: 'salon-1',
  salon_name: 'Lovely Salon',
  address: '12 Anna Nagar, Chennai',
  phone: '+91 98765 00001',
  email: 'hello@lovelysalon.in',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  opening_time: '09:00',
  closing_time: '21:00',
  updated_at: '2026-12-07T00:00:00Z',
  updated_by: null,
};

describe('WhatsApp Bill Formatter & Share URL', () => {
  it('normalizes Indian & international phone numbers cleanly for wa.me links', () => {
    expect(formatWhatsAppPhone('98765 43210')).toBe('919876543210');
    expect(formatWhatsAppPhone('09876543210')).toBe('919876543210');
    expect(formatWhatsAppPhone('+91 98765-43210')).toBe('919876543210');
    expect(formatWhatsAppPhone('12345')).toBeNull();
    expect(formatWhatsAppPhone(null)).toBeNull();
  });

  it('builds a formatted bill message with salon details, discount, stylist, and wa.me URL', () => {
    const tx = {
      id: 'tx-1',
      transaction_number: 'INC-20261207-0001',
      transaction_type: 'INCOME',
      category_id: 'cat-1',
      customer_name: 'Priya Sharma',
      customer_phone: '9876543210',
      service_name: 'Keratin Spa',
      description: 'Hair Spa & Blowdry',
      gross_amount: 2000,
      discount_amount: 200,
      amount: 1800,
      payment_method: 'UPI',
      transaction_date: '2026-12-07',
      notes: null,
      receipt_path: null,
      idempotency_key: 'idem-1',
      is_deleted: false,
      deleted_by: null,
      deleted_at: null,
      deletion_reason: null,
      created_by: 'user-1',
      updated_by: null,
      created_at: '2026-12-07T05:00:00Z',
      updated_at: '2026-12-07T05:00:00Z',
      category: { id: 'cat-1', name: 'Hair Care', category_type: 'INCOME' },
      staff_assignments: [
        {
          transaction_id: 'tx-1',
          staff_id: 'staff-1',
          employee_code: 'EMP-001',
          full_name: 'Karthik',
          designation: 'Stylist',
          assignment_role: 'PRIMARY',
          allocation_percentage: 100,
          attributed_amount: 1800,
        },
      ],
    } as Transaction;

    const bill = transactionToBillReceipt(tx);
    const text = buildWhatsAppBillText(bill, SAMPLE_SALON);

    expect(text).toContain('*Lovely Salon*');
    expect(text).toContain('Dear *Priya Sharma*,');
    expect(text).toContain('INC-20261207-0001');
    expect(text).toContain('Customer: Priya Sharma');
    expect(text).toContain('Hair Care — Keratin Spa');
    expect(text).not.toContain('Details:');
    expect(text).toContain('Stylist: Karthik');
    expect(text).toContain('Service Amount: ₹2,000.00');
    expect(text).toContain('Discount: -₹200.00');
    expect(text).toContain('*Total Paid: ₹1,800.00*');
    expect(text).toContain('Payment Mode: UPI');
    expect(text).toContain('Thank you *Priya Sharma*!');

    const url = buildWhatsAppShareUrl(bill, SAMPLE_SALON);
    expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true);
    expect(decodeURIComponent(url.split('text=')[1])).toContain('Dear *Priya Sharma*,');

    const guestText = buildWhatsAppBillText({ ...bill, customerName: null }, SAMPLE_SALON);
    expect(guestText).not.toContain('Dear ');
    expect(guestText).toContain('Thank you for visiting *Lovely Salon*!');
  });

  it('builds 80mm and 58mm thermal receipt PDFs sized dynamically to printer roll width', async () => {
    const bill = {
      transactionNumber: 'INC-20261207-0002',
      transactionDate: '2026-12-07',
      customerName: 'Ananya',
      customerPhone: '9876543210',
      categoryName: 'Hair Care',
      serviceName: 'Keratin Spa',
      description: 'Hair Care',
      grossAmount: 2000,
      discountAmount: 200,
      couponCode: 'FESTIVE10',
      amount: 1800,
      paymentMethod: 'UPI' as const,
      stylistNames: ['Karthik'],
    };

    const doc80 = await buildCustomerBillPdfDoc(bill, SAMPLE_SALON, '80mm');
    expect(doc80.getNumberOfPages()).toBe(1);
    expect(doc80.internal.pageSize.getWidth()).toBeCloseTo(THERMAL_BILL_PAPER_SPECS['80mm'].widthPt, 1);
    expect(doc80.internal.pageSize.getHeight()).toBeGreaterThan(250);

    const doc58 = await buildCustomerBillPdfDoc(bill, SAMPLE_SALON, '58mm');
    expect(doc58.getNumberOfPages()).toBe(1);
    expect(doc58.internal.pageSize.getWidth()).toBeCloseTo(THERMAL_BILL_PAPER_SPECS['58mm'].widthPt, 1);
    expect(doc58.internal.pageSize.getHeight()).toBeGreaterThan(200);
  });

  it('draws Salon Name header and centered Salon Icon watermark in both 80mm and 58mm PDFs without altering roll width', async () => {
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

    const loadSpy = vi.spyOn(pdfBranding, 'loadBrandPdfAssets').mockResolvedValue({
      icon: { dataUrl: tinyPng, aspectRatio: 0.79 },
      iconWatermark: { dataUrl: tinyPng, aspectRatio: 0.79 },
      wordmark: { dataUrl: tinyPng, aspectRatio: 5.16 },
    });
    const apiProto = jsPDF.API as unknown as { addImage: typeof jsPDF.prototype.addImage };
    const addImageSpy = vi
      .spyOn(apiProto, 'addImage')
      .mockImplementation(function mockAddImage(this: jsPDF) {
        return this;
      } as typeof jsPDF.prototype.addImage);

    try {
      const bill = {
        transactionNumber: 'INC-20261208-0001',
        transactionDate: '2026-12-08',
        customerName: 'Siva',
        customerPhone: '8189989150',
        categoryName: 'Bridal Makeup',
        serviceName: 'Bridal',
        description: 'Bridal Makeup',
        amount: 4000,
        paymentMethod: 'CASH' as const,
        stylistNames: ['Karthik'],
      };

      const doc80 = await buildCustomerBillPdfDoc(bill, SAMPLE_SALON, '80mm');
      expect(doc80.internal.pageSize.getWidth()).toBeCloseTo(THERMAL_BILL_PAPER_SPECS['80mm'].widthPt, 1);
      expect(addImageSpy).toHaveBeenCalledTimes(2); // 1 centered watermark + 1 header wordmark

      addImageSpy.mockClear();

      const doc58 = await buildCustomerBillPdfDoc(bill, SAMPLE_SALON, '58mm');
      expect(doc58.internal.pageSize.getWidth()).toBeCloseTo(THERMAL_BILL_PAPER_SPECS['58mm'].widthPt, 1);
      expect(addImageSpy).toHaveBeenCalledTimes(2); // 1 centered watermark + 1 header wordmark
    } finally {
      addImageSpy.mockRestore();
      loadSpy.mockRestore();
    }
  });
});
