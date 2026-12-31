import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { APP_VERSION, formatAppVersion } from './appVersion';

describe('appVersion', () => {
  it('expose la version déclarée dans package.json', () => {
    expect(APP_VERSION).toBe(pkg.version);
  });

  it('formate la version avec un préfixe v sans le dupliquer', () => {
    expect(formatAppVersion('0.1.0')).toBe('v0.1.0');
    expect(formatAppVersion('v0.2.0')).toBe('v0.2.0');
    expect(formatAppVersion()).toBe(`v${pkg.version}`);
  });
});
