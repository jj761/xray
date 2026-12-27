import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const production = {
  NODE_ENV: 'production',
  TRUST_PROXY: 'true',
  DATABASE_URL: 'postgres://openhood:a-real-password@postgres:5432/openhood',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
};

describe('API configuration in production', () => {
  it('starts with real credentials behind the proxy', () => {
    expect(loadConfig(production).NODE_ENV).toBe('production');
  });

  it('refuses the dev database password and dev storage keys', () => {
    expect(() => loadConfig({ ...production, DATABASE_URL: undefined })).toThrow(
      /DATABASE_URL uses the dev password/,
    );
    expect(() => loadConfig({ ...production, S3_ACCESS_KEY_ID: undefined })).toThrow(
      /S3 credentials are the dev ones/,
    );
  });

  it('refuses to run without trusting the reverse proxy', () => {
    expect(() => loadConfig({ ...production, TRUST_PROXY: 'false' })).toThrow(/TRUST_PROXY/);
  });

  it('accepts the dev defaults outside production', () => {
    expect(loadConfig({}).NODE_ENV).toBe('development');
  });
});
