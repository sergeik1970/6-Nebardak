import { getPaymentsConfig, isPaymentsEnabled } from "./payments.config";

const base = {
    PAYMENTS_ENABLED: "true",
    ROBOKASSA_MERCHANT_LOGIN: "stilfanya",
    ROBOKASSA_TEST_PASSWORD1: "test-one",
    ROBOKASSA_TEST_PASSWORD2: "test-two",
};

const production = {
    ...base,
    NODE_ENV: "production",
    AUTH_ENABLED: "true",
    ROBOKASSA_TEST_MODE: "false",
    ROBOKASSA_PASSWORD1: "live-one",
    ROBOKASSA_PASSWORD2: "live-two",
    PAYMENTS_NOTIFY_EMAIL: "team@example.com",
    ROBOKASSA_TAX: "none",
};

describe("payments config", () => {
    it.each([{}, { PAYMENTS_ENABLED: "" }, { PAYMENTS_ENABLED: "false" }])(
        "is off by default (%p)",
        (env) => {
            expect(isPaymentsEnabled(env)).toBe(false);
            expect(getPaymentsConfig(env)).toBeNull();
        },
    );

    it("rejects a flag that is neither true nor false", () => {
        expect(() => isPaymentsEnabled({ PAYMENTS_ENABLED: "yes" })).toThrow(
            /PAYMENTS_ENABLED/,
        );
    });

    it("starts locally in test mode with the test passwords and md5", () => {
        expect(getPaymentsConfig(base)).toEqual({
            merchantLogin: "stilfanya",
            password1: "test-one",
            password2: "test-two",
            testMode: true,
            hash: "md5",
            receipt: null,
            recurringEnabled: false,
            notifyEmail: undefined,
            relayHost: "robokassa-relay",
            relayPort: 8443,
        });
    });

    it("uses the live passwords outside test mode", () => {
        const config = getPaymentsConfig(production)!;

        expect(config.testMode).toBe(false);
        expect(config.password1).toBe("live-one");
        expect(config.password2).toBe("live-two");
        expect(config.notifyEmail).toBe("team@example.com");
    });

    it("builds the receipt settings only when a tax rate is set", () => {
        expect(
            getPaymentsConfig({ ...base, ROBOKASSA_SNO: "usn_income" })!
                .receipt,
        ).toBeNull();
        expect(
            getPaymentsConfig({ ...base, ROBOKASSA_TAX: "none" })!.receipt,
        ).toEqual({ tax: "none" });
        expect(
            getPaymentsConfig({
                ...base,
                ROBOKASSA_SNO: "USN_INCOME",
                ROBOKASSA_TAX: "vat22",
            })!.receipt,
        ).toEqual({ sno: "usn_income", tax: "vat22" });
    });

    it("refuses live production payments until the receipt is decided", () => {
        for (const env of [
            { ...production, ROBOKASSA_TAX: "" },
            { ...production, ROBOKASSA_TAX: " " },
            { ...production, ROBOKASSA_TAX: "", ROBOKASSA_SNO: "usn_income" },
        ]) {
            expect(() => getPaymentsConfig(env)).toThrow(/^ROBOKASSA_TAX /);
        }
    });

    it("sends no receipt when the company has its own cash register", () => {
        expect(
            getPaymentsConfig({ ...production, ROBOKASSA_TAX: "off" })!.receipt,
        ).toBeNull();
        // The same .env.server must work while the shop is still in test mode.
        expect(
            getPaymentsConfig({ ...base, ROBOKASSA_TAX: "OFF" })!.receipt,
        ).toBeNull();
        expect(() =>
            getPaymentsConfig({
                ...production,
                ROBOKASSA_TAX: "off",
                ROBOKASSA_SNO: "usn_income",
            }),
        ).toThrow(/^ROBOKASSA_SNO /);
    });

    it("does not ask for a tax rate in test mode", () => {
        expect(
            getPaymentsConfig({
                ...production,
                ROBOKASSA_TEST_MODE: "true",
                ROBOKASSA_TAX: "",
                ROBOKASSA_SNO: "usn_income",
            })!.receipt,
        ).toBeNull();
    });

    it.each([
        ["ROBOKASSA_SNO", "envd"],
        ["ROBOKASSA_TAX", "vat18"],
        ["ROBOKASSA_HASH", "sha3"],
        ["ROBOKASSA_RELAY_PORT", "70000"],
        ["ROBOKASSA_RELAY_HOST", "relay/x"],
        ["ROBOKASSA_RECURRING_ENABLED", "1"],
        ["PAYMENTS_NOTIFY_EMAIL", "not-an-address"],
    ])("rejects %s=%s", (name, value) => {
        expect(() => getPaymentsConfig({ ...base, [name]: value })).toThrow(
            name,
        );
    });

    it.each(["md5", "sha1", "sha256", "sha384", "sha512", "ripemd160"])(
        "accepts the %s signature algorithm",
        (hash) => {
            expect(
                getPaymentsConfig({ ...base, ROBOKASSA_HASH: hash })!.hash,
            ).toBe(hash);
        },
    );

    it.each([
        "ROBOKASSA_MERCHANT_LOGIN",
        "ROBOKASSA_TEST_PASSWORD1",
        "ROBOKASSA_TEST_PASSWORD2",
    ])("requires %s in test mode", (name) => {
        expect(() => getPaymentsConfig({ ...base, [name]: " " })).toThrow(name);
    });

    it("refuses the same value for both passwords", () => {
        expect(() =>
            getPaymentsConfig({
                ...base,
                ROBOKASSA_TEST_PASSWORD2: "test-one",
            }),
        ).toThrow(/must be different/);
    });

    it.each([
        ["ROBOKASSA_PASSWORD1", "ROBOKASSA_TEST_PASSWORD1"],
        ["ROBOKASSA_PASSWORD1", "ROBOKASSA_TEST_PASSWORD2"],
        ["ROBOKASSA_PASSWORD2", "ROBOKASSA_TEST_PASSWORD1"],
        ["ROBOKASSA_PASSWORD2", "ROBOKASSA_TEST_PASSWORD2"],
    ])("refuses %s equal to %s in live mode only", (live, test) => {
        const env = { ...production, [live]: "copied-secret" };
        env[test] = " copied-secret ";
        let message = "";
        try {
            getPaymentsConfig(env);
        } catch (error) {
            message = String(error);
        }

        expect(message).toContain(live);
        expect(message).toContain(test);
        expect(message).not.toContain("copied-secret");
        expect(
            getPaymentsConfig({ ...env, ROBOKASSA_TEST_MODE: "true" }),
        ).not.toBeNull();
    });

    it("starts in live mode without any test passwords", () => {
        expect(
            getPaymentsConfig({
                ...production,
                ROBOKASSA_TEST_PASSWORD1: "",
                ROBOKASSA_TEST_PASSWORD2: undefined,
            }),
        ).not.toBeNull();
    });

    it("requires accounts, an explicit mode and a team address in production", () => {
        expect(() =>
            getPaymentsConfig({ ...production, AUTH_ENABLED: "false" }),
        ).toThrow(/AUTH_ENABLED/);
        expect(() =>
            getPaymentsConfig({ ...production, ROBOKASSA_TEST_MODE: "" }),
        ).toThrow(/ROBOKASSA_TEST_MODE/);
        expect(() =>
            getPaymentsConfig({ ...production, ROBOKASSA_PASSWORD2: "" }),
        ).toThrow(/ROBOKASSA_PASSWORD2/);
        expect(() =>
            getPaymentsConfig({ ...production, PAYMENTS_NOTIFY_EMAIL: "" }),
        ).toThrow(/PAYMENTS_NOTIFY_EMAIL/);
    });

    it("never puts a password into an error message", () => {
        try {
            getPaymentsConfig({
                ...base,
                ROBOKASSA_TEST_PASSWORD2: "test-one",
            });
        } catch (error) {
            expect(String(error)).not.toContain("test-one");
        }
    });
});
