import { describe, expect, it } from 'vitest';
import { packageName } from './index.js';

describe('analyzers', () => {
  it('exports its package name', () => {
    expect(packageName).toBe('@openhood/analyzers');
  });
});
