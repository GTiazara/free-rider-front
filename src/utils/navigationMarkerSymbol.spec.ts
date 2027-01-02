import { describe, expect, it } from 'vitest';
import { createNavigationMarkerSymbol } from './navigationMarkerSymbol';

describe('createNavigationMarkerSymbol', () => {
  it.each(['classic', 'car', 'motorcycle', 'cyclist', 'pedestrian'] as const)(
    'creates an accessible static SVG for %s',
    style => {
      const symbol = createNavigationMarkerSymbol(style, document);
      expect(symbol.tagName.toLowerCase()).toBe('svg');
      expect(symbol.getAttribute('aria-hidden')).toBe('true');
      expect(symbol.querySelector('path, circle')).not.toBeNull();
    },
  );
});
