
export function isAllowedOrigin(
  origin: string | undefined,
  allowedOrigins: string[]
): boolean {
  if (!origin) return true;
  return allowedOrigins.includes(origin);
}

export function corsOriginDelegate(allowedOrigins: string[]) {
  return (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void
  ): void => {
    if (isAllowedOrigin(origin, allowedOrigins)) {
      callback(null, true);
      return;
    }
    callback(new Error('Not allowed by CORS'));
  };
}
