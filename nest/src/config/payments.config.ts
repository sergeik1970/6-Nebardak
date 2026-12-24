import { getHashes } from "node:crypto";

/**
 * Payments through Robokassa. Off unless PAYMENTS_ENABLED=true: while off
 * every /api/payments route answers 404, nothing is charged and saved
 * projects are not checked against the subscription.
 *
 * Compose forwards an unset optional variable as an empty string, so a blank
 * value always means "not configured".
 */

export const ROBOKASSA_HASHES = [
    "md5",
    "sha1",
    "sha256",
    "sha384",
    "sha512",
    "ripemd160",
] as const;
export type RobokassaHash = (typeof ROBOKASSA_HASHES)[number];

export const ROBOKASSA_SNO_VALUES = [
    "osn",
    "usn_income",
    "usn_income_outcome",
    "esn",
    "patent",
] as const;
export type RobokassaSno = (typeof ROBOKASSA_SNO_VALUES)[number];

export const ROBOKASSA_TAX_VALUES = [
    "none",
    "vat0",
    "vat5",
    "vat7",
    "vat10",
    "vat20",
    "vat22",
] as const;
export type RobokassaTax = (typeof ROBOKASSA_TAX_VALUES)[number];

/** ROBOKASSA_TAX of a company that prints receipts on its own cash register. */
const TAX_OFF = "off";

export interface ReceiptConfig {
    /** Omitted from the receipt when blank: Robokassa then uses the shop's default. */
    sno?: RobokassaSno;
    tax: RobokassaTax;
}

export interface PaymentsConfig {
    merchantLogin: string;
    /** The active pair: the test passwords while test mode is on. */
    password1: string;
    password2: string;
    testMode: boolean;
    hash: RobokassaHash;
    /**
     * Null when ROBOKASSA_TAX is off (or blank outside a live shop): no
     * Receipt is sent, and Robokassa does not fill one in from the cabinet.
     */
    receipt: ReceiptConfig | null;
    /** Robokassa approved recurring charges for this shop. */
    recurringEnabled: boolean;
    /** Where the team hears about paid professional refinements. */
    notifyEmail?: string;
    /** The TCP relay to auth.robokassa.ru:443; nest has no other way out. */
    relayHost: string;
    relayPort: number;
}

type Environment = Record<string, string | undefined>;

const DEFAULT_RELAY_HOST = "robokassa-relay";
const DEFAULT_RELAY_PORT = 8443;
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function blank(env: Environment, name: string): boolean {
    return !env[name]?.trim();
}

function readBoolean(env: Environment, name: string, fallback: boolean) {
    const value = env[name]?.trim().toLowerCase();
    if (!value) return fallback;
    if (value === "true") return true;
    if (value === "false") return false;
    throw new Error(`${name} must be either true or false`);
}

function readString(
    env: Environment,
    name: string,
    required: boolean,
    maximumLength = 255,
): string | undefined {
    const value = env[name]?.trim();
    if (!value) {
        if (required) {
            throw new Error(`${name} is required when PAYMENTS_ENABLED=true`);
        }
        return undefined;
    }
    if (value.length > maximumLength || /[\u0000-\u001f\u007f]/.test(value)) {
        throw new Error(
            `${name} must be at most ${maximumLength} characters without control characters`,
        );
    }
    return value;
}

function readChoice<T extends string>(
    env: Environment,
    name: string,
    choices: readonly T[],
): T | undefined {
    const value = env[name]?.trim().toLowerCase();
    if (!value) return undefined;
    if (!(choices as readonly string[]).includes(value)) {
        throw new Error(`${name} must be one of ${choices.join(", ")}`);
    }
    return value as T;
}

function readHash(env: Environment): RobokassaHash {
    const hash = readChoice(env, "ROBOKASSA_HASH", ROBOKASSA_HASHES) ?? "md5";
    if (!getHashes().includes(hash)) {
        throw new Error(`ROBOKASSA_HASH=${hash} is not supported by this Node`);
    }
    return hash;
}

function readRelayPort(env: Environment): number {
    const raw = env.ROBOKASSA_RELAY_PORT?.trim();
    if (!raw) return DEFAULT_RELAY_PORT;
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        throw new Error(
            "ROBOKASSA_RELAY_PORT must be an integer between 1 and 65535",
        );
    }
    return port;
}

export function isPaymentsEnabled(env: Environment = process.env): boolean {
    return readBoolean(env, "PAYMENTS_ENABLED", false);
}

/**
 * Whether the shop runs in Robokassa's test mode. Read on its own so that
 * subscription lookups can ignore test months without the full shop config.
 */
export function isRobokassaTestMode(env: Environment = process.env): boolean {
    return readBoolean(env, "ROBOKASSA_TEST_MODE", true);
}

/**
 * Null while payments are off. Throws on a broken configuration, so a
 * misconfigured shop stops the API at startup instead of at the first sale.
 */
export function getPaymentsConfig(
    env: Environment = process.env,
): PaymentsConfig | null {
    if (!isPaymentsEnabled(env)) return null;

    const isProduction = env.NODE_ENV?.trim() === "production";
    if (isProduction && !readBoolean(env, "AUTH_ENABLED", false)) {
        throw new Error("PAYMENTS_ENABLED=true requires AUTH_ENABLED=true");
    }
    // A live shop must never fall into test mode, nor the other way round,
    // because a variable was forgotten.
    if (isProduction && blank(env, "ROBOKASSA_TEST_MODE")) {
        throw new Error(
            "ROBOKASSA_TEST_MODE must be set to true or false in production",
        );
    }
    const testMode = readBoolean(env, "ROBOKASSA_TEST_MODE", true);

    const merchantLogin = readString(env, "ROBOKASSA_MERCHANT_LOGIN", true)!;
    const [first, second] = testMode
        ? ["ROBOKASSA_TEST_PASSWORD1", "ROBOKASSA_TEST_PASSWORD2"]
        : ["ROBOKASSA_PASSWORD1", "ROBOKASSA_PASSWORD2"];
    const password1 = readString(env, first, true)!;
    const password2 = readString(env, second, true)!;
    if (password1 === password2) {
        throw new Error(`${first} and ${second} must be different`);
    }
    if (!testMode) {
        // Test passwords pasted into the live pair: Robokassa would refuse
        // every payment, or the live ones have leaked into the test settings.
        for (const [name, value] of [
            [first, password1],
            [second, password2],
        ]) {
            for (const test of [
                "ROBOKASSA_TEST_PASSWORD1",
                "ROBOKASSA_TEST_PASSWORD2",
            ]) {
                if (value === env[test]?.trim()) {
                    throw new Error(
                        `${name} must differ from ${test}: live payments need the shop's live passwords`,
                    );
                }
            }
        }
    }

    const sno = readChoice(env, "ROBOKASSA_SNO", ROBOKASSA_SNO_VALUES);
    const taxChoice = readChoice(env, "ROBOKASSA_TAX", [
        ...ROBOKASSA_TAX_VALUES,
        TAX_OFF,
    ]);
    const tax = taxChoice === TAX_OFF ? undefined : taxChoice;
    // Selling without a receipt breaks 54-FZ, so a live shop must decide.
    if (isProduction && !testMode) {
        if (!taxChoice) {
            throw new Error(
                "ROBOKASSA_TAX is required for live payments: set the VAT rate for receipts, or off when the company uses its own cash register",
            );
        }
        if (sno && !tax) {
            throw new Error(
                "ROBOKASSA_SNO needs a VAT rate in ROBOKASSA_TAX: leave it blank when ROBOKASSA_TAX=off",
            );
        }
    }

    const notifyEmail = readString(
        env,
        "PAYMENTS_NOTIFY_EMAIL",
        isProduction,
        254,
    );
    if (notifyEmail && !EMAIL_PATTERN.test(notifyEmail)) {
        throw new Error("PAYMENTS_NOTIFY_EMAIL must be an email address");
    }

    const relayHost =
        readString(env, "ROBOKASSA_RELAY_HOST", false, 253) ??
        DEFAULT_RELAY_HOST;
    if (/\s|\//.test(relayHost)) {
        throw new Error("ROBOKASSA_RELAY_HOST must be a hostname");
    }

    return {
        merchantLogin,
        password1,
        password2,
        testMode,
        hash: readHash(env),
        receipt: tax ? { ...(sno ? { sno } : {}), tax } : null,
        recurringEnabled: readBoolean(
            env,
            "ROBOKASSA_RECURRING_ENABLED",
            false,
        ),
        notifyEmail,
        relayHost,
        relayPort: readRelayPort(env),
    };
}
