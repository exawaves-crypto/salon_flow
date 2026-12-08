export const COMPANY_INFO = {
  name: 'Exawaves',
  email: 'exawaves@gmail.com',
  appName: 'SalonFlow ERP',
  appVersion: '1.0.0',
  tagline: 'Custom Business & ERP Software Solutions',
  poweredByText: 'Powered by Exawaves',
  clientName: 'Lovely Salon',
  clientTagline: 'Luxury Hair & Beauty Studio',
} as const;

export function getCopyrightText(year: number = new Date().getFullYear()): string {
  return `© ${year} ${COMPANY_INFO.name}. All rights reserved.`;
}
