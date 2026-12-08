import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
  // jsdom throws "Not implemented: window.scrollTo" unless mocked
  window.scrollTo = vi.fn();
} else if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'scrollTo', {
    value: vi.fn(),
    writable: true,
    configurable: true,
  });
}
