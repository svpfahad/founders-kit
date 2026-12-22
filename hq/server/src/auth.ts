/**
 * Who may talk to the server: only HQ itself, on this Mac.
 *
 * Every request must (1) name this server in its Host header, which stops a
 * website that points its own domain at 127.0.0.1; (2) come from this origin
 * when the browser says where it comes from, which stops other websites; and
 * (3) carry the secret token, as the session cookie or a Bearer header.
 * Requests that change something must also carry the header "X-HQ: 1", which
 * a plain web form cannot send.
 */
import fs from 'node:fs';
import { randomBytes, timingSafeEqual, createHash, createHmac } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { HQ_COOKIE } from '../../shared/types.ts';
import { DATA_DIR, PATHS, PORT } from './config.ts';

/** HQ's data folder, readable by this user only. Called before anything is written into it. */
export function prepareDataDir(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(DATA_DIR, 0o700);
  } catch {
    // Not ours to change: the token file itself is still private.
  }
}

/**
 * The secret for this run of the server. A new one every start: a token that got out
 * stops working as soon as the server that knew it stops.
 */
export function newToken(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Saves the token where the HQ app reads it, readable by this user only. Called once the port is
 * ours: a second copy of the server that fails to start must not replace the running one's token.
 */
export function saveToken(token: string): void {
  prepareDataDir();
  const temp = `${PATHS.token}.${process.pid}.tmp`;
  try {
    fs.unlinkSync(temp);
  } catch {
    // No leftover.
  }
  // "wx": never write through something another program put in the way.
  fs.writeFileSync(temp, `${token}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temp, PATHS.token);
}

/** The one path that needs no token: it is how the HQ app checks who answers before it sends the token. */
export const HELLO_PATH = '/api/hello';
const HELLO_PREFIX = 'hq-hello-v1:';
const NONCE_FORMAT = /^[a-f0-9]{32,128}$/;

/**
 * Proof that this server holds the token, without sending it: a keyed hash of a value the asker
 * picked. Only a program that could read the private token file can give the right answer, so a
 * program that merely sits on HQ's port is found out before it is sent anything. null for a
 * value that is not plain hex.
 */
export function helloProof(token: string, nonce: string): string | null {
  if (!NONCE_FORMAT.test(nonce)) return null;
  return createHmac('sha256', token).update(HELLO_PREFIX + nonce).digest('hex');
}

function sameSecret(given: string, expected: string): boolean {
  // Hash both so the comparison takes the same time whatever the lengths.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
export const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

export function plainError(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

export interface GuardOptions {
  token: string;
  /** Paths that need no token (the one-time sign-in used while developing). Host and origin are still checked. */
  open?: (path: string) => boolean;
}

export function guard(options: GuardOptions): MiddlewareHandler {
  return async (c, next) => {
    const host = c.req.header('host') ?? '';
    if (!ALLOWED_HOSTS.has(host)) {
      return c.json(plainError('wrong_host', 'HQ only answers on this Mac.'), 403);
    }
    const origin = c.req.header('origin');
    if (origin !== undefined && !ALLOWED_ORIGINS.has(origin)) {
      return c.json(plainError('wrong_origin', 'This request did not come from HQ.'), 403);
    }
    const path = c.req.path;
    const open = options.open?.(path) === true;
    // The one-time sign-in link is opened from outside HQ (a terminal, another program), so it is the
    // one place where the browser may say the request started elsewhere. Its code is the secret.
    const site = c.req.header('sec-fetch-site');
    if (!open && site !== undefined && site !== 'same-origin' && site !== 'none') {
      return c.json(plainError('wrong_site', 'This request did not come from HQ.'), 403);
    }

    if (!open && path !== HELLO_PATH) {
      const bearer = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1];
      const given = bearer ?? getCookie(c, HQ_COOKIE) ?? '';
      if (given === '' || !sameSecret(given, options.token)) {
        return c.json(plainError('not_signed_in', 'HQ is private. Open it from the HQ app.'), 401);
      }
    }

    const method = c.req.method;
    if (method !== 'GET' && method !== 'HEAD') {
      if (c.req.header('x-hq') !== '1') {
        return c.json(plainError('missing_header', 'This request did not come from HQ.'), 403);
      }
      const type = (c.req.header('content-type') ?? '').toLowerCase();
      if (!type.startsWith('application/json')) {
        return c.json(plainError('wrong_type', 'HQ expects JSON.'), 415);
      }
    }
    await next();
  };
}

const PAGE_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  // WebKit draws a PDF with a plug-in, and holds it to this line of the page around it: the briefs.
  "object-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

/** Headers that tell the browser to run nothing but HQ's own files and to send nothing elsewhere. */
export const secureHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  const headers = c.res.headers;
  if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', PAGE_POLICY);
  headers.set('X-Content-Type-Options', 'nosniff');
  if (!headers.has('X-Frame-Options')) headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store');
};
