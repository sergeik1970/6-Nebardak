import { SetMetadata } from "@nestjs/common";

export const SKIP_CSRF_KEY = "skipCsrf";

/**
 * For a server-to-server callback only (Robokassa's ResultURL): it carries
 * no session cookie and cannot send our marker header, so its own signature
 * must be the proof instead. Never put this on a cookie-authenticated route.
 */
export const SkipCsrf = () => SetMetadata(SKIP_CSRF_KEY, true);
