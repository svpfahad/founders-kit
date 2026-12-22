// An error with a short machine-readable code. The command line and the MCP server print it as one JSON line.
export class RelayError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function describe(e: unknown): { code: string; message: string } {
  if (e instanceof RelayError) return { code: e.code, message: e.message };
  const message = String(e instanceof Error ? e.message : e).split('\n')[0] ?? 'error';
  return { code: 'error', message };
}
