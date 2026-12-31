export const APP_VERSION: string = __APP_VERSION__;

export function formatAppVersion(version: string = APP_VERSION): string {
  const normalized = version.trim().replace(/^v/i, '');
  return `v${normalized}`;
}
