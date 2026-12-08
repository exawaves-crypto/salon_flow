import { useState } from 'react';
import {
  Banknote,
  BarChart3,
  Building2,
  Check,
  Clock,
  ContactRound,
  Copy,
  Database,
  Globe,
  Mail,
  MessageCircle,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  TicketPercent,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { LovelySalonLogo, LovelySalonWordmark } from '@/components/common/LovelySalonLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { COMPANY_INFO, getCopyrightText } from '@/config/company';
import { useAuth } from '@/hooks/useAuth';

const PLATFORM_FEATURES = [
  {
    title: 'Fast Billing, WhatsApp & PDF Receipts',
    badge: 'Billing',
    description:
      'Record salon income with duplicate-prevention idempotency, split service credit across stylists, get an instant Bill Generated modal, download 58mm / 80mm thermal receipt PDFs, and share formatted bills directly on WhatsApp.',
    highlights: ['Multi-stylist split (100% check)', '1-click WhatsApp & 58mm/80mm thermal PDF'],
    icon: MessageCircle,
  },
  {
    title: 'Returning Customer Auto-Lookup',
    badge: 'CRM',
    description:
      'Entering a customer phone automatically normalizes digits, fetches visit history, displays prior visit count, and enables 1-click Apply Last Service (Category, Specific Service Name, Description & Payment Mode).',
    highlights: ['Auto-fill customer details', 'Full customer ledger & history'],
    icon: ContactRound,
  },
  {
    title: 'Admin-Controlled Discount Coupons',
    badge: 'Discounts',
    description:
      'Direct manual discounts are locked out to prevent leakage. Admins generate Fixed (₹) or Percentage (%) coupon codes with minimum bill rules, max discount caps, usage limits, and expiry dates.',
    highlights: ['Atomic server-side redemption', 'Usage tracking & instant toggle'],
    icon: TicketPercent,
  },
  {
    title: 'Unified Staff, Receptionist & Payroll',
    badge: 'Payroll',
    description:
      'Manage Stylists & Receptionists in one directory with portal access controls and effective-dated salary rules: Fixed Daily, Per Customer, Percentage Commission, Fixed + Commission, or Custom Daily.',
    highlights: ['Daily salary sheet generation', 'Auto-linked Expense payout ledger'],
    icon: Banknote,
  },
  {
    title: 'GPS Geofenced Attendance Portal',
    badge: 'Attendance',
    description:
      'Dedicated Staff & Receptionist attendance portal for Clock In / Clock Out with branch GPS radius verification, configurable full-day & half-day work hours, and real-time payroll sync.',
    highlights: ['Branch GPS radius enforcement', 'Worked-hours attendance grading'],
    icon: Clock,
  },
  {
    title: 'Financial Reports & Indian FY (Apr–Mar)',
    badge: 'Analytics',
    description:
      'Database-aggregated Daily, Weekly, Monthly, Yearly, Indian Financial Year (FY), and Custom reports with Q1–Q4 quarterly breakdowns, payment/category analytics, and Gold & White branded PDF/XLSX/CSV exports.',
    highlights: ['FY selector & Q1–Q4 table', 'Branded PDF, Excel & CSV exports'],
    icon: BarChart3,
  },
  {
    title: 'Automated Daily Cash Closing',
    badge: 'Cash Control',
    description:
      'Carries forward previous approved closing cash, calculates expected drawer balance (Opening + Cash Income - Cash Expenses), highlights variances (Matched, Shortage, Excess), and routes to Admin review.',
    highlights: ['Carry-forward verification', 'Variance flagging & correction flow'],
    icon: Wallet,
  },
  {
    title: 'Maker-Checker Approvals & Audit Trail',
    badge: 'Governance',
    description:
      'Submitted entries are locked immediately against silent edits. Receptionists submit Edit/Delete requests for Admin review, and every sensitive change is permanently logged in the immutable Audit Trail.',
    highlights: ['Real-time Admin approval badge', 'Before/after JSON audit snapshots'],
    icon: ShieldCheck,
  },
  {
    title: 'Settings, Backups & Custom Salon Branding',
    badge: 'Platform',
    description:
      'Configure salon profile, branch location & attendance rules, income/expense categories, full JSON data backups, and Lovely Salon’s Shining Gold & White responsive theme across mobile, tablet, and desktop.',
    highlights: ['Branded A4/A5 PDF & UI headers', 'All-device responsive layout'],
    icon: Database,
  },
] as const;

const ROLE_CAPABILITIES = [
  {
    role: 'Administrator',
    summary: 'Full financial oversight, staff & salary control, coupon management, approvals, and exports.',
    points: [
      'Dashboard KPIs, Financial & FY (Apr–Mar) reports, CSV/XLSX/PDF exports',
      'Create/manage Staff & Receptionist logins, salary rules, & daily settlements',
      'Generate & control Discount Coupons, review Cash Closings & Edit/Delete requests',
      'Inspect Audit Logs, manage Categories, GPS Geofence & Backups',
    ],
    icon: UserCheck,
  },
  {
    role: 'Receptionist',
    summary: 'Front-desk billing, returning customer service lookup, cash closing, & self-attendance.',
    points: [
      'Record daily Income (with Stylist attribution & Admin Coupons) and Expenses',
      'Share instant WhatsApp bills & 58mm / 80mm thermal PDF receipts right from the confirmation dialog',
      'Auto-fetch returning customers & apply last service preferences in one click',
      'Submit Daily Cash Closings, track Edit/Delete requests, & Clock In/Out',
    ],
    icon: ReceiptText,
  },
  {
    role: 'Staff / Stylist',
    summary: 'Self-service portal for daily GPS attendance, personal earnings, & service attribution.',
    points: [
      'GPS-verified Clock In and Clock Out directly from mobile or desktop',
      'Track daily worked hours, Present / Half-Day / Absent grading',
      'View attributed customer services and daily salary status (Pending / Approved / Paid)',
      'Update personal portal password securely',
    ],
    icon: Globe,
  },
] as const;

export function AboutPage() {
  const { salonSettings } = useAuth();
  const [copiedEmail, setCopiedEmail] = useState(false);

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(COMPANY_INFO.email);
      setCopiedEmail(true);
      toast.success(`Copied ${COMPANY_INFO.email}`);
      setTimeout(() => setCopiedEmail(false), 2000);
    } catch {
      toast.error('Unable to copy email');
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Intro */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            About {COMPANY_INFO.appName}
          </h2>
          <p className="text-sm text-slate-500">
            Complete platform guide, live operational modules, user roles, and creator details.
          </p>
        </div>
        <Badge variant="outline" className="w-fit border-[#E5C97B] bg-[#FCF7E3] text-[#8A6010]">
          <Sparkles className="mr-1.5 h-3.5 w-3.5 text-[#C8931A]" />
          Production Release v{COMPANY_INFO.appVersion}
        </Badge>
      </div>

      {/* App Overview + Built By Exawaves */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="overflow-hidden border-[#E8DFC8] shadow-sm">
          <div className="h-1 w-full bg-gradient-to-r from-[#B88416] via-[#F4D56B] to-[#B88416]" />
          <CardHeader className="pb-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <LovelySalonLogo size="md" />
                <div className="min-w-0">
                  <CardTitle className="text-lg">{COMPANY_INFO.appName}</CardTitle>
                  <CardDescription className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span>Built for</span>
                    <LovelySalonWordmark size="xs" />
                  </CardDescription>
                </div>
              </div>
              <Badge variant="secondary" className="shrink-0">
                v{COMPANY_INFO.appVersion}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-slate-600">
            <p className="leading-relaxed">
              An all-in-one Salon Financial &amp; Operations ERP built to streamline front-desk
              billing, customer retention, controlled coupon discounts, stylist payroll, GPS
              attendance, cash drawer reconciliation, and Indian Financial Year reporting in one
              secure workspace.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-[#EFE7D1] bg-[#FCF9F0] p-3.5 text-xs">
              <div>
                <p className="text-slate-500">Client Workspace</p>
                <p className="mt-0.5 font-semibold text-slate-900 truncate">
                  {salonSettings?.salon_name || COMPANY_INFO.clientName}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Currency &amp; Timezone</p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {salonSettings?.currency || 'INR'} &middot;{' '}
                  {salonSettings?.timezone && salonSettings.timezone !== 'Asia/Kolkata'
                    ? salonSettings.timezone
                    : 'IST (India)'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Accounting Cycle</p>
                <p className="mt-0.5 font-semibold text-slate-900">FY (01 Apr – 31 Mar)</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="overflow-hidden border-[#E8DFC8] shadow-sm">
          <div className="h-1 w-full bg-gradient-to-r from-[#8C600B] via-[#CFA22C] to-[#8C600B]" />
          <CardHeader className="pb-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#B88416] to-[#8C600B] text-white shadow-sm">
                  <Building2 className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <CardTitle className="text-lg break-words">{COMPANY_INFO.name}</CardTitle>
                  <CardDescription className="break-words">{COMPANY_INFO.tagline}</CardDescription>
                </div>
              </div>
              <Badge variant="outline" className="shrink-0 border-[#E5C97B] text-[#8A6010]">
                Product Creator
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-slate-600">
            <p className="leading-relaxed">
              Designed, engineered, and maintained by{' '}
              <strong className="text-slate-900">{COMPANY_INFO.name}</strong> to deliver reliable,
              role-secured daily accounting, staff payroll automation, and operational clarity for
              modern salons.
            </p>

            <div className="flex flex-col gap-3 rounded-xl border border-[#EFE7D1] bg-[#FCF9F0] p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <Mail className="h-4 w-4 shrink-0 text-primary" />
                <div className="min-w-0">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                    Official Contact
                  </p>
                  <a
                    href={`mailto:${COMPANY_INFO.email}`}
                    className="text-sm font-semibold text-slate-900 hover:text-primary truncate block"
                  >
                    {COMPANY_INFO.email}
                  </a>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button type="button" variant="outline" size="sm" onClick={handleCopyEmail}>
                  {copiedEmail ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedEmail ? 'Copied' : 'Copy'}
                </Button>
                <Button asChild size="sm">
                  <a href={`mailto:${COMPANY_INFO.email}`}>Email Us</a>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Complete Live Features Grid */}
      <div className="space-y-3">
        <div>
          <h3 className="text-base sm:text-lg font-bold text-slate-900">
            Platform Features &amp; Capabilities
          </h3>
          <p className="text-xs sm:text-sm text-slate-500">
            Every active module integrated into {COMPANY_INFO.appName} for{' '}
            {salonSettings?.salon_name || COMPANY_INFO.clientName}.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {PLATFORM_FEATURES.map((item) => {
            const Icon = item.icon;
            return (
              <Card key={item.title} className="border-[#E8DFC8] shadow-sm flex flex-col">
                <CardContent className="p-5 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#FCF5DC] text-[#8E6109] border border-[#EAD492]/80">
                        <Icon className="h-4 w-4" />
                      </div>
                      <Badge
                        variant="outline"
                        className="text-[10px] border-[#E8DFC8] bg-[#FCF9F0] text-[#7C5E22]"
                      >
                        {item.badge}
                      </Badge>
                    </div>
                    <h4 className="mt-3 text-sm font-semibold text-slate-900">{item.title}</h4>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                      {item.description}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#F3ECDA]">
                    {item.highlights.map((h) => (
                      <span
                        key={h}
                        className="inline-flex items-center gap-1 rounded-md bg-[#FCF9F0] border border-[#EFE7D1] px-2 py-0.5 text-[11px] font-medium text-[#755719]"
                      >
                        <Check className="h-3 w-3 text-[#B88416]" />
                        {h}
                      </span>
                    ))}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Role-Based Access Overview */}
      <div className="space-y-3">
        <div>
          <h3 className="text-base sm:text-lg font-bold text-slate-900">
            Role-Based Access &amp; Responsibilities
          </h3>
          <p className="text-xs sm:text-sm text-slate-500">
            Enforced at both database (Row-Level Security) and UI route levels.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {ROLE_CAPABILITIES.map((rc) => {
            const Icon = rc.icon;
            return (
              <Card key={rc.role} className="border-[#E8DFC8] shadow-sm">
                <CardHeader className="pb-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#B88416] to-[#8C600B] text-white">
                      <Icon className="h-4 w-4" />
                    </div>
                    <CardTitle className="text-base">{rc.role}</CardTitle>
                  </div>
                  <CardDescription className="text-xs pt-1">{rc.summary}</CardDescription>
                </CardHeader>
                <CardContent className="pt-2">
                  <ul className="space-y-1.5 text-xs text-slate-600">
                    {rc.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2">
                        <Check className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#B88416]" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Copyright Footer */}
      <div className="rounded-xl border border-[#E8DFC8] bg-white px-4 py-3 text-center text-xs text-[#6B5B3E]">
        {getCopyrightText()}
      </div>
    </div>
  );
}
