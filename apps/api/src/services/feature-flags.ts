
export type FlagName =
  | 'RECORDING_CONSENT'
  | 'TOKEN_ROTATION'
  | 'CONFIDENCE_HIGHLIGHT'
  | 'AUTH_DEV_ECHO';

const TRUTHY = new Set(['true', '1']);

export function flagEnabled(name: FlagName, env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env[`FEATURE_${name}`];
  return typeof value === 'string' && TRUTHY.has(value.trim().toLowerCase());
}
