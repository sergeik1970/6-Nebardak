/**
 * Edition of the personal-data consent. Must match
 * `nest/src/legal/consent.ts`: the API rejects sign-ups for any other value,
 * so a page with an outdated text can never record a consent to it.
 */
export const CURRENT_CONSENT_VERSION = "2026-12-23.1";

/** Human-readable date of the same edition, shown on the legal pages. */
export const CURRENT_CONSENT_DATE = "23 декабря 2026 г.";

/**
 * Edition of the privacy policy. It moves on its own when only the policy text
 * changes (e.g. web analytics, which has a separate consent in the cookie banner).
 */
export const CURRENT_PRIVACY_POLICY_DATE = "23 декабря 2026 г.";

/** Edition of the separate web-analytics consent given in the cookie banner. */
export const CURRENT_ANALYTICS_CONSENT_DATE = "23 декабря 2026 г.";
