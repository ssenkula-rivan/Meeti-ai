export type SignOutOutcome = {
  ended: boolean;
  message: string;
};

type ApiError = { response?: { status?: number; data?: { error?: string } } };

const ALREADY_CLOSED = new Set([401, 403]);

function serverMessage(error: unknown): string {
  const data = (error as ApiError)?.response?.data;
  return typeof data?.error === 'string' ? data.error.trim() : '';
}

export function signOutFailure(error: unknown): SignOutOutcome {
  const response = (error as ApiError)?.response;

  if (!response) {
    return {
      ended: false,
      message: 'Meeti could not be reached, so this device is still signed in. Try again once you are connected.',
    };
  }

  if (ALREADY_CLOSED.has(response.status ?? 0)) {
    return { ended: true, message: 'Your session had already ended.' };
  }

  const detail = serverMessage(error);

  if (response.status === 503) {
    return {
      ended: false,
      message: detail || 'Meeti could not record the sign-out, so this device is still signed in. Try again.',
    };
  }

  return {
    ended: false,
    message: detail || 'Meeti did not confirm the sign-out, so this device is still signed in. Try again.',
  };
}
