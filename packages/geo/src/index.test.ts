import { describe, expect, it } from 'vitest';
import { packageName } from './index.js';

describe('geo', () => {
  it('exports its package name', () => {
    expect(packageName).toBe('@xray/geo');
  });
});
