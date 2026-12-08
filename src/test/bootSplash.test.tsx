import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BootSplashGate } from '@/components/common/BootSplashScreen';

const mockUseAuth = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

describe('BootSplashGate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockUseAuth.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows splash for default 2 seconds on bootup, waits for auth, then never re-appears', () => {
    mockUseAuth.mockReturnValue({ loading: true });

    const { rerender } = render(
      <BootSplashGate>
        <div>App Ready</div>
      </BootSplashGate>,
    );

    expect(screen.getByRole('status', { name: /Loading SalonFlow ERP/i })).toBeInTheDocument();

    // Advance 1700ms while auth is still loading
    act(() => {
      vi.advanceTimersByTime(1700);
    });
    expect(screen.getByRole('status', { name: /Loading SalonFlow ERP/i })).toBeInTheDocument();

    // Auth finishes loading
    mockUseAuth.mockReturnValue({ loading: false });
    rerender(
      <BootSplashGate>
        <div>App Ready</div>
      </BootSplashGate>,
    );

    // 300ms fade-out completes at 2000ms total and splash unmounts
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.queryByRole('status', { name: /Loading SalonFlow ERP/i })).not.toBeInTheDocument();
    expect(screen.getByText('App Ready')).toBeInTheDocument();

    // Even if auth loading flickers later, splash must not reappear after bootup
    mockUseAuth.mockReturnValue({ loading: true });
    rerender(
      <BootSplashGate>
        <div>App Ready</div>
      </BootSplashGate>,
    );
    expect(screen.queryByRole('status', { name: /Loading SalonFlow ERP/i })).not.toBeInTheDocument();
  });
});
