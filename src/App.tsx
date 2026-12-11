import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { BootSplashGate } from '@/components/common/BootSplashScreen';
import { AppLayout } from '@/components/layout/AppLayout';
import { AuthProvider } from '@/hooks/useAuth';
import { AboutPage } from '@/pages/AboutPage';
import { AccountSettingsPage } from '@/pages/AccountSettingsPage';
import { AddExpensePage } from '@/pages/AddExpensePage';
import { AddIncomePage } from '@/pages/AddIncomePage';
import { LoginPage } from '@/pages/LoginPage';
import { ResetPasswordPage } from '@/pages/ResetPasswordPage';
import { TransactionsPage } from '@/pages/TransactionsPage';
import { AdminCashClosingsPage } from '@/pages/admin/AdminCashClosingsPage';
import { AdminDashboardPage } from '@/pages/admin/AdminDashboardPage';
import { ApprovalsPage } from '@/pages/admin/ApprovalsPage';
import { AuditLogsPage } from '@/pages/admin/AuditLogsPage';
import { CustomersPage } from '@/pages/admin/CustomersPage';
import { DailyStaffSalaryPage } from '@/pages/admin/DailyStaffSalaryPage';
import { DiscountCouponsPage } from '@/pages/admin/DiscountCouponsPage';
import { FinancialReportsPage } from '@/pages/admin/FinancialReportsPage';
import { SettingsPage } from '@/pages/admin/SettingsPage';
import { StaffAttendancePage } from '@/pages/admin/StaffAttendancePage';
import { StaffManagementPage } from '@/pages/admin/StaffManagementPage';
import { StaffPerformancePage } from '@/pages/admin/StaffPerformancePage';
import { StaffProfilePage } from '@/pages/admin/StaffProfilePage';
import { CashClosingPage } from '@/pages/receptionist/CashClosingPage';
import { MyRequestsPage } from '@/pages/receptionist/MyRequestsPage';
import { ReceptionistDashboardPage } from '@/pages/receptionist/ReceptionistDashboardPage';
import { StaffPortalDashboardPage } from '@/pages/staff/StaffPortalDashboardPage';
import { ProtectedRoute, RoleRedirect } from '@/routes/ProtectedRoute';

export default function App() {
  return (
    <AuthProvider>
      <BootSplashGate>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/" element={<RoleRedirect />} />

            {/* Persistent Authenticated Shell across all role-guarded routes */}
            <Route element={<ProtectedRoute allowedRoles={['ADMIN', 'RECEPTIONIST', 'STAFF']} />}>
              <Route element={<AppLayout />}>
                <Route path="/about" element={<AboutPage />} />

                {/* Shared Operational Routes (Admin & Receptionist) */}
                <Route element={<ProtectedRoute allowedRoles={['ADMIN', 'RECEPTIONIST']} />}>
                  <Route path="/income/new" element={<AddIncomePage />} />
                  <Route path="/expenses/new" element={<AddExpensePage />} />
                  <Route path="/transactions" element={<TransactionsPage />} />
                </Route>

                {/* Admin-Only Routes */}
                <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
                  <Route path="/admin/dashboard" element={<AdminDashboardPage />} />
                  <Route path="/admin/customers" element={<CustomersPage />} />
                  <Route path="/admin/coupons" element={<DiscountCouponsPage />} />
                  <Route path="/admin/approvals" element={<ApprovalsPage />} />
                  <Route path="/admin/cash-closings" element={<AdminCashClosingsPage />} />
                  <Route path="/admin/reports" element={<FinancialReportsPage />} />
                  <Route path="/admin/staff" element={<StaffManagementPage />} />
                  <Route path="/admin/staff-attendance" element={<StaffAttendancePage />} />
                  <Route path="/admin/staff/:staffId" element={<StaffProfilePage />} />
                  <Route path="/admin/staff-performance" element={<StaffPerformancePage />} />
                  <Route path="/admin/staff-salary" element={<DailyStaffSalaryPage />} />
                  <Route
                    path="/admin/receptionists"
                    element={<Navigate to="/admin/staff?role=Receptionist" replace />}
                  />
                  <Route path="/admin/audit-logs" element={<AuditLogsPage />} />
                  <Route path="/admin/settings" element={<SettingsPage />} />
                </Route>

                {/* Receptionist-Only Routes */}
                <Route element={<ProtectedRoute allowedRoles={['RECEPTIONIST']} />}>
                  <Route path="/receptionist/dashboard" element={<ReceptionistDashboardPage />} />
                  <Route path="/receptionist/attendance" element={<StaffPortalDashboardPage />} />
                  <Route path="/receptionist/requests" element={<MyRequestsPage />} />
                  <Route path="/receptionist/cash-closing" element={<CashClosingPage />} />
                  <Route path="/receptionist/account" element={<AccountSettingsPage />} />
                </Route>

                {/* Employee-Only Portal Route */}
                <Route element={<ProtectedRoute allowedRoles={['STAFF']} />}>
                  <Route path="/staff/dashboard" element={<StaffPortalDashboardPage />} />
                  <Route path="/staff/history" element={<StaffPortalDashboardPage defaultTab="history" />} />
                  <Route path="/staff/account" element={<AccountSettingsPage />} />
                </Route>
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
        <Toaster richColors position="top-right" />
      </BootSplashGate>
    </AuthProvider>
  );
}
