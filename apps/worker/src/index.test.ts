import { describe, expect, it } from 'vitest';
import { packageName } from './index.js';

describe('worker', () => {
  it('exports its package name', () => {
    expect(packageName).toBe('@openhood/worker');
  });
});
