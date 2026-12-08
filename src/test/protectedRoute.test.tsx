import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ProtectedRoute } from '@/routes/ProtectedRoute';

const mockUseAuth = vi.fn();
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

function renderWithRoute(allowedRoles: Array<'ADMIN' | 'RECEPTIONIST'>, initialPath = '/protected') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/login" element={<div>Login Page</div>} />
        <Route path="/admin/dashboard" element={<div>Admin Dashboard</div>} />
        <Route path="/receptionist/dashboard" element={<div>Receptionist Dashboard</div>} />
        <Route element={<ProtectedRoute allowedRoles={allowedRoles} />}>
          <Route path="/protected" element={<div>Protected Content</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProtectedRoute role & active account enforcement', () => {
  it('redirects unauthenticated users to login', () => {
    mockUseAuth.mockReturnValue({ session: null, profile: null, loading: false });
    renderWithRoute(['ADMIN']);
    expect(screen.getByText('Login Page')).toBeInTheDocument();
  });

  it('blocks deactivated users from protected routes', () => {
    mockUseAuth.mockReturnValue({
      session: { access_token: 'tok' },
      profile: { id: '1', role: 'RECEPTIONIST', is_active: false },
      loading: false,
    });
    renderWithRoute(['RECEPTIONIST']);
    expect(screen.getByText('Login Page')).toBeInTheDocument();
  });

  it('redirects receptionist away from admin-only routes', () => {
    mockUseAuth.mockReturnValue({
      session: { access_token: 'tok' },
      profile: { id: '2', role: 'RECEPTIONIST', is_active: true },
      loading: false,
    });
    renderWithRoute(['ADMIN']);
    expect(screen.getByText('Receptionist Dashboard')).toBeInTheDocument();
  });

  it('allows active admin into admin routes', () => {
    mockUseAuth.mockReturnValue({
      session: { access_token: 'tok' },
      profile: { id: '3', role: 'ADMIN', is_active: true },
      loading: false,
    });
    renderWithRoute(['ADMIN']);
    expect(screen.getByText('Protected Content')).toBeInTheDocument();
  });
});
