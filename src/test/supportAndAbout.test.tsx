import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPANY_INFO, getCopyrightText } from '@/config/company';
import { AboutPage } from '@/pages/AboutPage';
import { LoginPage } from '@/pages/LoginPage';

const mockUseAuth = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
}));

describe('Exawaves branding, About page, and Footer', () => {
  beforeEach(() => {
    mockUseAuth.mockReset();

    mockUseAuth.mockReturnValue({
      session: null,
      profile: {
        id: 'user-1',
        full_name: 'Priya Sharma',
        email: 'priya@salon.in',
        role: 'RECEPTIONIST',
        is_active: true,
      },
      salonSettings: {
        salon_name: 'Luxe Salon',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      },
      loading: false,
      authNotice: null,
      clearAuthNotice: vi.fn(),
    });
  });

  it('generates dynamic copyright year for Exawaves', () => {
    const currentYear = new Date().getFullYear();
    expect(getCopyrightText()).toBe(`© ${currentYear} Exawaves. All rights reserved.`);
    expect(getCopyrightText(2030)).toBe('© 2030 Exawaves. All rights reserved.');
  });

  it('renders Exawaves company details, mailto link, and dynamic copyright on AboutPage', () => {
    render(
      <MemoryRouter>
        <AboutPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: COMPANY_INFO.name })).toBeInTheDocument();
    expect(screen.getByText(COMPANY_INFO.email)).toBeInTheDocument();
    expect(screen.getByText(/INR · IST \(India\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/Asia\/Kolkata/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Email Us/i })).toHaveAttribute(
      'href',
      `mailto:${COMPANY_INFO.email}`,
    );
    expect(screen.getByText(getCopyrightText())).toBeInTheDocument();
    expect(screen.getByText('Admin-Controlled Discount Coupons')).toBeInTheDocument();
    expect(screen.getByText('GPS Geofenced Attendance Portal')).toBeInTheDocument();
    expect(screen.getByText(/Financial Reports & Indian FY/i)).toBeInTheDocument();
    expect(screen.getByText(/Role-Based Access & Responsibilities/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Contact Support/i })).not.toBeInTheDocument();
  });

  it('renders Lovely Salon logo & branding with Powered by Exawaves in LoginPage', () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(screen.getAllByLabelText('Lovely Salon Logo').length).toBeGreaterThan(0);
    expect(screen.getAllByAltText('Lovely Salon').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Lovely Salon/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/SalonFlow ERP · Secure · Simple · Organized/i)).toBeInTheDocument();
    expect(screen.getByText('Powered by Exawaves')).toBeInTheDocument();
  });
});
