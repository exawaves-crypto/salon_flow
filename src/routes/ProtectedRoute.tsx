import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { FullPageLoader } from '@/components/common/LoadingState';
import { useAuth } from '@/hooks/useAuth';
import type { UserRole } from '@/types/database';

interface ProtectedRouteProps {
  allowedRoles?: UserRole[];
}

export function getDashboardPathForRole(role: UserRole): string {
  if (role === 'ADMIN') return '/admin/dashboard';
  if (role === 'STAFF') return '/staff/dashboard';
  return '/receptionist/dashboard';
}

export function ProtectedRoute({ allowedRoles }: ProtectedRouteProps) {
  const { session, profile, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <FullPageLoader />;
  }

  if (!session || !profile || !profile.is_active) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (allowedRoles && !allowedRoles.includes(profile.role)) {
    return <Navigate to={getDashboardPathForRole(profile.role)} replace />;
  }

  return <Outlet />;
}

export function RoleRedirect() {
  const { session, profile, loading } = useAuth();

  if (loading) {
    return <FullPageLoader />;
  }

  if (!session || !profile || !profile.is_active) {
    return <Navigate to="/login" replace />;
  }

  return <Navigate to={getDashboardPathForRole(profile.role)} replace />;
}
