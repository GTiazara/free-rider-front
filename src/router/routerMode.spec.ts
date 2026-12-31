import { describe, expect, it } from 'vitest';
import { resolveRouterMode } from './routerMode';

describe('resolveRouterMode', () => {
  it('utilise le routage history par défaut', () => {
    expect(resolveRouterMode(undefined)).toBe('history');
    expect(resolveRouterMode('')).toBe('history');
    expect(resolveRouterMode('history')).toBe('history');
  });

  it('active le routage hash sans sensibilité à la casse ni aux espaces', () => {
    expect(resolveRouterMode('hash')).toBe('hash');
    expect(resolveRouterMode(' HASH ')).toBe('hash');
  });

  it('retombe sur history pour une valeur inconnue', () => {
    expect(resolveRouterMode('memory')).toBe('history');
  });
});
