import { useEffect, useRef, useState } from 'react';
import { LovelySalonLogo, LovelySalonWordmark } from '@/components/common/LovelySalonLogo';
import { COMPANY_INFO } from '@/config/company';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';

interface BootSplashGateProps {
  children: React.ReactNode;
  minDurationMs?: number;
  fadeDurationMs?: number;
}

/**
 * Displays the Lovely Salon (Shining Gold & White) splash screen strictly once during
 * initial app bootup while authentication initializes, then fades out and unmounts.
 */
export function BootSplashGate({
  children,
  minDurationMs = 400,
  fadeDurationMs = 300,
}: BootSplashGateProps) {
  const { loading } = useAuth();
  const [minElapsed, setMinElapsed] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [hasBooted, setHasBooted] = useState(false);
  const contentWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setMinElapsed(true);
    }, minDurationMs);
    return () => window.clearTimeout(timer);
  }, [minDurationMs]);

  useEffect(() => {
    if (hasBooted || loading || !minElapsed) return;
    setExiting(true);
    const fadeTimer = window.setTimeout(() => {
      setHasBooted(true);
    }, fadeDurationMs);
    return () => window.clearTimeout(fadeTimer);
  }, [hasBooted, loading, minElapsed, fadeDurationMs]);

  useEffect(() => {
    const el = contentWrapperRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (!el) return;
    el.inert = !hasBooted;
  }, [hasBooted]);

  return (
    <>
      <div ref={contentWrapperRef} aria-hidden={!hasBooted}>
        {children}
      </div>
      {!hasBooted && (
        <div
          role="status"
          aria-label="Loading SalonFlow ERP"
          className={cn(
            'fixed inset-0 z-[100] flex h-[100dvh] w-full flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-white via-[#FFFDF7] to-[#F9ECC4] px-6 text-slate-900 transition-opacity ease-out',
            exiting ? 'opacity-0 pointer-events-none' : 'opacity-100',
          )}
          style={{ transitionDuration: `${fadeDurationMs}ms` }}
        >
          <div className="pointer-events-none absolute -top-28 -left-28 h-80 w-80 rounded-full bg-[#F6DC7D]/35 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -right-24 h-96 w-96 rounded-full bg-[#D4AF37]/20 blur-3xl" />

          <div className="relative flex flex-col items-center text-center">
            <LovelySalonLogo size="xl" className="shadow-xl shadow-amber-900/15" />

            <div className="mt-5">
              <LovelySalonWordmark size="lg" />
              <span className="sr-only">{COMPANY_INFO.clientName}</span>
            </div>
            <p className="mt-1.5 text-xs sm:text-sm font-medium text-slate-600 tracking-wide">
              {COMPANY_INFO.appName} &middot; {COMPANY_INFO.poweredByText}
            </p>

            <div className="mt-7 h-1.5 w-44 sm:w-52 overflow-hidden rounded-full bg-[#EFE5C7]">
              <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-[#B88416] via-[#F4D56B] to-[#B88416] animate-boot-progress" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
