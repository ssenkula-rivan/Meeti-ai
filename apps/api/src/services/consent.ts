import { flagEnabled } from './feature-flags';


export function recordingConsentRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return flagEnabled('RECORDING_CONSENT', env);
}

export interface ConsentState {
  consent_confirmed?: boolean;
}

export function consentMissing(
  meeting: ConsentState | null | undefined,
  required: boolean,
): boolean {
  return required && !meeting?.consent_confirmed;
}
