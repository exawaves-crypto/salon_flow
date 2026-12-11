import { useEffect, useRef } from 'react';

export const GLOBAL_REFRESH_EVENT = 'salonflow:page-refresh';

export interface GlobalRefreshEventDetail {
  register: (promise: Promise<unknown> | void) => void;
}

export async function dispatchGlobalRefresh(): Promise<void> {
  if (typeof window === 'undefined') return;
  const pending: Promise<unknown>[] = [];
  const event = new CustomEvent<GlobalRefreshEventDetail>(GLOBAL_REFRESH_EVENT, {
    detail: {
      register: (res) => {
        if (res && typeof (res as Promise<unknown>).then === 'function') {
          pending.push(res as Promise<unknown>);
        }
      },
    },
  });
  window.dispatchEvent(event);
  if (pending.length > 0) {
    await Promise.allSettled(pending);
  }
}

export function useRefreshSignal(onRefresh: () => Promise<unknown> | void) {
  const callbackRef = useRef(onRefresh);
  callbackRef.current = onRefresh;

  useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<GlobalRefreshEventDetail>;
      const result = callbackRef.current();
      custom.detail?.register?.(result);
    };
    window.addEventListener(GLOBAL_REFRESH_EVENT, handler);
    return () => {
      window.removeEventListener(GLOBAL_REFRESH_EVENT, handler);
    };
  }, []);
}
