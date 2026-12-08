import { describe, expect, it } from 'vitest';
import { sanitizeSearchTerm } from '@/services/transactionService';

describe('sanitizeSearchTerm', () => {
  it('strips PostgREST filter delimiters and wildcards', () => {
    expect(sanitizeSearchTerm('  Priya,(test)*%  ')).toBe('Priyatest');
    expect(sanitizeSearchTerm('INC-20261130-0001')).toBe('INC-20261130-0001');
  });
});
