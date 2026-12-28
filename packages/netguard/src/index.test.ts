import { describe, expect, it } from 'vitest';
import { packageName } from './index.js';

describe('netguard', () => {
  it('exports its package name', () => {
    expect(packageName).toBe('@openhood/netguard');
  });
});
