export type AppRouterMode = 'history' | 'hash';

export function resolveRouterMode(raw: string | undefined): AppRouterMode {
  return raw?.trim().toLowerCase() === 'hash' ? 'hash' : 'history';
}
