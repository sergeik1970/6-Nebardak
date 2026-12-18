import { INestApplication, UnauthorizedException } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import request = require("supertest");
import { DataSource } from "typeorm";
import { configureTrustedProxy } from "../src/config/http-runtime";
import { createGlobalValidationPipe } from "../src/config/validation";
import { AuthController } from "../src/controllers/AuthController/auth.controller";
import { AccountController } from "../src/controllers/AccountController/account.controller";
import { EmailTokenService } from "../src/services/EmailTokenService/email-token.service";
import { CURRENT_CONSENT_VERSION } from "../src/legal/consent";
import { HealthController } from "../src/controllers/HealthController/health.controller";
import { AuthEnabledGuard } from "../src/guards/auth-enabled.guard";
import { AuthGuard } from "../src/guards/auth.guard";
import { RegistrationEnabledGuard } from "../src/guards/registration-enabled.guard";
import { CsrfGuard } from "../src/guards/csrf.guard";
import { AuthService } from "../src/services/AuthService/auth.service";
import { SessionService } from "../src/services/SessionService/session.service";
import { AccountRecoveryService } from "../src/services/AccountRecoveryService/account-recovery.service";
import { AdminLoginCodeService } from "../src/services/AdminLoginCodeService/admin-login-code.service";
import { TrustedDeviceService } from "../src/services/TrustedDeviceService/trusted-device.service";
import { OperationalLogger } from "../src/services/OperationalLogger/operational-logger.service";

interface HarnessOptions {
    authEnabled?: boolean;
    registrationEnabled?: boolean;
    databaseQuery?: jest.Mock;
    trustProxyHops?: number;
    role?: "designer" | "admin";
}

interface Harness {
    app: INestApplication;
    baseUrl: string;
    authService: {
        register: jest.Mock;
        login: jest.Mock;
        verifyPassword: jest.Mock;
        setPassword: jest.Mock;
        updateName: jest.Mock;
        deleteUser: jest.Mock;
        getUserById: jest.Mock;
    };
    sessionService: {
        create: jest.Mock;
        authenticate: jest.Mock;
        revoke: jest.Mock;
        revokeAll: jest.Mock;
        revokeOthers: jest.Mock;
    };
    recovery: {
        sendVerification: jest.Mock;
        verifyEmail: jest.Mock;
        requestPasswordReset: jest.Mock;
        resetPassword: jest.Mock;
    };
    loginCodes: {
        start: jest.Mock;
        confirm: jest.Mock;
    };
    trustedDevices: {
        issue: jest.Mock;
        isTrusted: jest.Mock;
        revokeAll: jest.Mock;
    };
    databaseQuery: jest.Mock;
}

const activeApps: INestApplication[] = [];
const SESSION_TOKEN = "s".repeat(43);
const VALID_LINK_TOKEN = "v".repeat(43);
const CHALLENGE_TOKEN = "c".repeat(43);
const DEVICE_TOKEN = "d".repeat(43);
const originalEnvironment = {
    NODE_ENV: process.env.NODE_ENV,
    AUTH_ENABLED: process.env.AUTH_ENABLED,
    AUTH_REGISTRATION_ENABLED: process.env.AUTH_REGISTRATION_ENABLED,
    PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN,
};

describe("Nest 11 / Express 5 security HTTP behavior", () => {
    afterEach(async () => {
        await Promise.all(activeApps.splice(0).map((app) => app.close()));
    });

    afterAll(() => {
        restoreEnvironment("NODE_ENV", originalEnvironment.NODE_ENV);
        restoreEnvironment("AUTH_ENABLED", originalEnvironment.AUTH_ENABLED);
        restoreEnvironment(
            "AUTH_REGISTRATION_ENABLED",
            originalEnvironment.AUTH_REGISTRATION_ENABLED,
        );
        restoreEnvironment("PUBLIC_ORIGIN", originalEnvironment.PUBLIC_ORIGIN);
    });

    it("does not expose a legacy API root endpoint", async () => {
        const harness = await createHarness();

        await request(harness.baseUrl).get("/api").expect(404);
    });

    it("returns 404 for login, registration and profile while auth is disabled", async () => {
        const harness = await createHarness({ authEnabled: false });

        await request(harness.baseUrl)
            .post("/api/auth/login")
            .set("X-Requested-With", "stylefinder")
            .send({ email: "maria@example.com", password: "safe-password" })
            .expect(404);
        await request(harness.baseUrl)
            .post("/api/auth/register")
            .set("X-Requested-With", "stylefinder")
            .send({
                name: "Мария",
                email: "maria@example.com",
                password: "safe-password",
                consentVersion: CURRENT_CONSENT_VERSION,
            })
            .expect(404);
        await request(harness.baseUrl).get("/api/auth/me").expect(404);

        expect(harness.authService.login).not.toHaveBeenCalled();
        expect(harness.authService.register).not.toHaveBeenCalled();
        expect(harness.sessionService.authenticate).not.toHaveBeenCalled();
    });

    it("applies global DTO validation without echoing rejected passwords", async () => {
        const harness = await createHarness({
            authEnabled: true,
            registrationEnabled: true,
        });

        const unknownProperty = await request(harness.baseUrl)
            .post("/api/auth/register")
            .set("X-Requested-With", "stylefinder")
            .send({
                name: "Мария",
                email: "maria@example.com",
                password: "private-password",
                role: "admin",
            })
            .expect(400);
        const oversizedPassword = "я".repeat(37);
        const oversized = await request(harness.baseUrl)
            .post("/api/auth/login")
            .set("X-Requested-With", "stylefinder")
            .send({
                email: "maria@example.com",
                password: oversizedPassword,
            })
            .expect(400);

        expect(JSON.stringify(unknownProperty.body)).not.toContain(
            "private-password",
        );
        expect(JSON.stringify(oversized.body)).not.toContain(oversizedPassword);
        expect(harness.authService.register).not.toHaveBeenCalled();
        expect(harness.authService.login).not.toHaveBeenCalled();
    });

    it("enforces the strict registration throttle on the fourth request", async () => {
        const harness = await createHarness({
            authEnabled: true,
            registrationEnabled: true,
        });
        const payload = {
            name: "Мария",
            email: "maria@example.com",
            password: "safe-password",
            consentVersion: CURRENT_CONSENT_VERSION,
        };

        for (let index = 0; index < 3; index += 1) {
            await request(harness.baseUrl)
                .post("/api/auth/register")
                .set("X-Requested-With", "stylefinder")
                .send(payload)
                .expect(201);
        }
        await request(harness.baseUrl)
            .post("/api/auth/register")
            .set("X-Requested-With", "stylefinder")
            .send(payload)
            .expect(429);

        expect(harness.authService.register).toHaveBeenCalledTimes(3);
    });

    it("does not let direct clients bypass throttling with spoofed forwarding headers", async () => {
        const harness = await createHarness({
            authEnabled: true,
            registrationEnabled: true,
            trustProxyHops: 0,
        });
        const payload = {
            name: "Мария",
            email: "maria@example.com",
            password: "safe-password",
            consentVersion: CURRENT_CONSENT_VERSION,
        };

        for (let index = 0; index < 3; index += 1) {
            await request(harness.baseUrl)
                .post("/api/auth/register")
                .set("X-Requested-With", "stylefinder")
                .set("X-Forwarded-For", `198.51.100.${index + 1}`)
                .send(payload)
                .expect(201);
        }
        await request(harness.baseUrl)
            .post("/api/auth/register")
            .set("X-Requested-With", "stylefinder")
            .set("X-Forwarded-For", "203.0.113.200")
            .send(payload)
            .expect(429);

        expect(harness.authService.register).toHaveBeenCalledTimes(3);
    });

    it("uses the single trusted reverse-proxy hop as the throttling client identity", async () => {
        const harness = await createHarness({
            authEnabled: true,
            registrationEnabled: true,
            trustProxyHops: 1,
        });
        const payload = {
            name: "Мария",
            email: "maria@example.com",
            password: "safe-password",
            consentVersion: CURRENT_CONSENT_VERSION,
        };

        for (let index = 0; index < 3; index += 1) {
            await request(harness.baseUrl)
                .post("/api/auth/register")
                .set("X-Requested-With", "stylefinder")
                .set("X-Forwarded-For", "198.51.100.70")
                .send(payload)
                .expect(201);
        }
        await request(harness.baseUrl)
            .post("/api/auth/register")
            .set("X-Requested-With", "stylefinder")
            .set("X-Forwarded-For", "198.51.100.70")
            .send(payload)
            .expect(429);

        await request(harness.baseUrl)
            .post("/api/auth/register")
            .set("X-Requested-With", "stylefinder")
            .set("X-Forwarded-For", "203.0.113.80")
            .send(payload)
            .expect(201);

        expect(harness.authService.register).toHaveBeenCalledTimes(4);
    });

    it("rejects state changes without the same-origin marker before any auth work", async () => {
        const harness = await createHarness({ authEnabled: true });

        await request(harness.baseUrl)
            .post("/api/auth/login")
            .send({ email: "maria@example.com", password: "safe-password" })
            .expect(403);
        await request(harness.baseUrl)
            .post("/api/auth/login")
            .set("X-Requested-With", "stylefinder")
            .set("Origin", "https://evil.example")
            .send({ email: "maria@example.com", password: "safe-password" })
            .expect(403);

        expect(harness.authService.login).not.toHaveBeenCalled();
    });

    it("signs in with an HttpOnly SameSite cookie and never returns a token", async () => {
        const harness = await createHarness({ authEnabled: true });

        const response = await request(harness.baseUrl)
            .post("/api/auth/login")
            .set("X-Requested-With", "stylefinder")
            .set("Origin", "http://localhost:3000")
            .send({ email: "maria@example.com", password: "safe-password" })
            .expect(200);

        const cookie = String(response.headers["set-cookie"]);
        expect(cookie).toContain(`sf_session=${SESSION_TOKEN}`);
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/SameSite=Lax/);
        expect(cookie).toMatch(/Path=\//);
        expect(response.body).toEqual({
            user: {
                id: 1,
                name: "Мария",
                email: "maria@example.com",
                role: "designer",
                emailVerified: false,
                // Payments are off in this harness: no subscription to report.
                subscriptionActiveUntil: null,
            },
        });
        expect(JSON.stringify(response.body)).not.toContain(SESSION_TOKEN);
    });

    it("asks an administrator for the emailed code instead of opening a session", async () => {
        const harness = await createHarness({
            authEnabled: true,
            role: "admin",
        });

        const response = await request(harness.baseUrl)
            .post("/api/auth/login")
            .set("X-Requested-With", "stylefinder")
            .send({ email: "maria@example.com", password: "safe-password" })
            .expect(200);

        expect(response.headers["set-cookie"]).toBeUndefined();
        expect(response.body).toEqual({
            user: null,
            secondFactor: {
                challenge: CHALLENGE_TOKEN,
                expiresAt: "2026-10-23T12:10:00.000Z",
            },
        });
        expect(harness.sessionService.create).not.toHaveBeenCalled();
    });

    it("answers 503 when the code letter cannot be sent", async () => {
        const harness = await createHarness({
            authEnabled: true,
            role: "admin",
        });
        harness.loginCodes.start.mockRejectedValue(new Error("smtp down"));

        const response = await request(harness.baseUrl)
            .post("/api/auth/login")
            .set("X-Requested-With", "stylefinder")
            .send({ email: "maria@example.com", password: "safe-password" })
            .expect(503);

        expect(JSON.stringify(response.body)).not.toContain("smtp");
        expect(harness.sessionService.create).not.toHaveBeenCalled();
    });

    it("opens a second-factor session only for the right code", async () => {
        const harness = await createHarness({
            authEnabled: true,
            role: "admin",
        });
        const confirm = (challenge: string, code: string) =>
            request(harness.baseUrl)
                .post("/api/auth/login/code")
                .set("X-Requested-With", "stylefinder")
                .send({ challenge, code });

        await confirm(CHALLENGE_TOKEN, "12a456").expect(400);
        const wrong = await confirm(CHALLENGE_TOKEN, "000000").expect(400);
        expect(wrong.body.message).toContain("Осталось попыток: 4");
        await confirm("x".repeat(43), "123456").expect(410);
        expect(harness.sessionService.create).not.toHaveBeenCalled();

        expect(harness.trustedDevices.issue).not.toHaveBeenCalled();

        const accepted = await confirm(CHALLENGE_TOKEN, "123 456").expect(200);
        const cookies = String(accepted.headers["set-cookie"]);
        expect(cookies).toContain(`sf_session=${SESSION_TOKEN}`);
        expect(cookies).toMatch(
            new RegExp(
                `sf_trusted_device=${DEVICE_TOKEN}; Path=/; Expires=Sun, 22 Nov 2026 12:00:00 GMT; HttpOnly; SameSite=Lax`,
            ),
        );
        expect(harness.trustedDevices.issue).toHaveBeenCalledWith(1);
        expect(accepted.body.user).toMatchObject({ id: 1, role: "admin" });
        expect(harness.sessionService.create).toHaveBeenCalledWith(
            expect.objectContaining({ id: 1 }),
            undefined,
            expect.any(Date),
            { secondFactor: true },
        );
    });

    it("lets a remembered device skip the code but not the password", async () => {
        const harness = await createHarness({
            authEnabled: true,
            role: "admin",
        });
        const login = (cookie: string) =>
            request(harness.baseUrl)
                .post("/api/auth/login")
                .set("X-Requested-With", "stylefinder")
                .set("Cookie", cookie)
                .send({
                    email: "maria@example.com",
                    password: "safe-password",
                });

        const unknown = await login(`sf_trusted_device=${"x".repeat(43)}`);
        expect(unknown.body.secondFactor).toBeDefined();
        expect(harness.sessionService.create).not.toHaveBeenCalled();

        const remembered = await login(
            `sf_trusted_device=${DEVICE_TOKEN}`,
        ).expect(200);
        expect(remembered.body.user).toMatchObject({ id: 1, role: "admin" });
        expect(harness.trustedDevices.isTrusted).toHaveBeenLastCalledWith(
            1,
            DEVICE_TOKEN,
        );
        expect(harness.loginCodes.start).toHaveBeenCalledTimes(1);
        expect(harness.sessionService.create).toHaveBeenCalledWith(
            expect.objectContaining({ id: 1 }),
            undefined,
            expect.any(Date),
            { secondFactor: true },
        );

        harness.authService.login.mockRejectedValueOnce(
            new UnauthorizedException("Неверный email или пароль"),
        );
        await login(`sf_trusted_device=${DEVICE_TOKEN}`).expect(401);
        expect(harness.sessionService.create).toHaveBeenCalledTimes(1);
    });

    it("never asks a designer for a code or checks devices", async () => {
        const harness = await createHarness({ authEnabled: true });

        await request(harness.baseUrl)
            .post("/api/auth/login")
            .set("X-Requested-With", "stylefinder")
            .set("Cookie", `sf_trusted_device=${DEVICE_TOKEN}`)
            .send({ email: "maria@example.com", password: "safe-password" })
            .expect(200);

        expect(harness.trustedDevices.isTrusted).not.toHaveBeenCalled();
        expect(harness.sessionService.create).toHaveBeenCalledWith(
            expect.objectContaining({ id: 1 }),
            undefined,
            expect.any(Date),
            { secondFactor: false },
        );
    });

    it("forgets remembered devices when signing out everywhere", async () => {
        const harness = await createHarness({
            authEnabled: true,
            role: "admin",
        });

        const response = await request(harness.baseUrl)
            .post("/api/auth/logout-all")
            .set("X-Requested-With", "stylefinder")
            .set(
                "Cookie",
                `sf_session=${SESSION_TOKEN}; sf_trusted_device=${DEVICE_TOKEN}`,
            )
            .expect(204);

        expect(harness.sessionService.revokeAll).toHaveBeenCalledWith(1);
        expect(harness.trustedDevices.revokeAll).toHaveBeenCalledWith(1);
        expect(String(response.headers["set-cookie"])).toMatch(
            /sf_trusted_device=;[^,]*Expires=Thu, 01 Jan 1970/,
        );
    });

    it("does not let a password-reset link skip an administrator's code", async () => {
        const harness = await createHarness({
            authEnabled: true,
            role: "admin",
        });

        const reset = await request(harness.baseUrl)
            .post("/api/auth/reset-password")
            .set("X-Requested-With", "stylefinder")
            .send({ token: VALID_LINK_TOKEN, password: "new-password-1" })
            .expect(200);

        expect(reset.body).toEqual({ user: null });
        expect(reset.headers["set-cookie"]).toBeUndefined();
        expect(harness.sessionService.create).not.toHaveBeenCalled();
    });

    it("resolves the profile only from the session cookie", async () => {
        const harness = await createHarness({ authEnabled: true });

        await request(harness.baseUrl)
            .get("/api/auth/me")
            .set("Authorization", `Bearer ${SESSION_TOKEN}`)
            .expect(401);
        const profile = await request(harness.baseUrl)
            .get("/api/auth/me")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .expect(200);

        expect(profile.body.user).toMatchObject({ id: 1, role: "designer" });
        expect(profile.body.user.password).toBeUndefined();
    });

    it("answers the page-load probe without an error for guests", async () => {
        const harness = await createHarness({ authEnabled: true });

        await request(harness.baseUrl)
            .get("/api/auth/session")
            .expect(200, { user: null });
        const signedIn = await request(harness.baseUrl)
            .get("/api/auth/session")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .expect(200);

        expect(signedIn.body.user).toMatchObject({ id: 1, role: "designer" });
    });

    it("revokes the session and expires the cookie on logout", async () => {
        const harness = await createHarness({ authEnabled: true });

        const response = await request(harness.baseUrl)
            .post("/api/auth/logout")
            .set("X-Requested-With", "stylefinder")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .expect(204);

        expect(harness.sessionService.revoke).toHaveBeenCalledWith(
            SESSION_TOKEN,
        );
        expect(String(response.headers["set-cookie"])).toMatch(
            /sf_session=;.*Expires=Thu, 01 Jan 1970/,
        );
    });

    it("sends the verification letter after sign-up without blocking it", async () => {
        const harness = await createHarness({
            authEnabled: true,
            registrationEnabled: true,
        });

        await request(harness.baseUrl)
            .post("/api/auth/register")
            .set("X-Requested-With", "stylefinder")
            .send({
                name: "Мария",
                email: "maria@example.com",
                password: "safe-password",
                consentVersion: CURRENT_CONSENT_VERSION,
            })
            .expect(201);

        expect(harness.recovery.sendVerification).toHaveBeenCalledTimes(1);
    });

    it("answers forgot-password identically for known and unknown addresses", async () => {
        const harness = await createHarness({ authEnabled: true });

        const responses = [];
        for (const email of ["maria@example.com", "nobody@example.com"]) {
            responses.push(
                await request(harness.baseUrl)
                    .post("/api/auth/forgot-password")
                    .set("X-Requested-With", "stylefinder")
                    .send({ email })
                    .expect(202),
            );
        }

        expect(responses[0].body).toEqual({ accepted: true });
        expect(responses[1].body).toEqual(responses[0].body);
        expect(responses[0].headers["set-cookie"]).toBeUndefined();
        expect(harness.recovery.requestPasswordReset).toHaveBeenCalledTimes(2);
    });

    it("rejects an unknown verification link with a generic 400", async () => {
        const harness = await createHarness({ authEnabled: true });

        const rejected = await request(harness.baseUrl)
            .post("/api/auth/verify-email")
            .set("X-Requested-With", "stylefinder")
            .send({ token: "u".repeat(43) })
            .expect(400);
        const accepted = await request(harness.baseUrl)
            .post("/api/auth/verify-email")
            .set("X-Requested-With", "stylefinder")
            .send({ token: VALID_LINK_TOKEN })
            .expect(200);

        expect(rejected.body.message).toMatch(/Ссылка недействительна/);
        expect(accepted.body.user.emailVerified).toBe(true);
    });

    it("signs in with a fresh session after a successful password reset", async () => {
        const harness = await createHarness({ authEnabled: true });

        await request(harness.baseUrl)
            .post("/api/auth/reset-password")
            .set("X-Requested-With", "stylefinder")
            .send({ token: "u".repeat(43), password: "new-password-1" })
            .expect(400);
        const reset = await request(harness.baseUrl)
            .post("/api/auth/reset-password")
            .set("X-Requested-With", "stylefinder")
            .send({ token: VALID_LINK_TOKEN, password: "new-password-1" })
            .expect(200);

        expect(String(reset.headers["set-cookie"])).toContain(
            `sf_session=${SESSION_TOKEN}`,
        );
        expect(JSON.stringify(reset.body)).not.toContain("new-password-1");
    });

    it("lets only a signed-in user request another verification letter", async () => {
        const harness = await createHarness({ authEnabled: true });

        await request(harness.baseUrl)
            .post("/api/auth/resend-verification")
            .set("X-Requested-With", "stylefinder")
            .expect(401);
        await request(harness.baseUrl)
            .post("/api/auth/resend-verification")
            .set("X-Requested-With", "stylefinder")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .expect(204);

        expect(harness.recovery.sendVerification).toHaveBeenCalledTimes(1);
    });

    it("rejects sign-up without the current personal-data consent", async () => {
        const harness = await createHarness({
            authEnabled: true,
            registrationEnabled: true,
        });

        const response = await request(harness.baseUrl)
            .post("/api/auth/register")
            .set("X-Requested-With", "stylefinder")
            .send({
                name: "Мария",
                email: "maria@example.com",
                password: "safe-password",
                consentVersion: "2000-01-01",
            })
            .expect(400);

        expect(JSON.stringify(response.body)).toContain("согласие");
        expect(harness.authService.register).not.toHaveBeenCalled();
    });

    it("keeps every account action behind the session cookie", async () => {
        const harness = await createHarness({ authEnabled: true });

        await request(harness.baseUrl)
            .patch("/api/account/profile")
            .set("X-Requested-With", "stylefinder")
            .send({ name: "Мария" })
            .expect(401);
        await request(harness.baseUrl)
            .post("/api/account/delete")
            .set("X-Requested-With", "stylefinder")
            .send({ password: "safe-password" })
            .expect(401);
        await request(harness.baseUrl)
            .post("/api/account/delete")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .send({ password: "safe-password" })
            .expect(403);

        expect(harness.authService.deleteUser).not.toHaveBeenCalled();
    });

    it("renames the account with the same rules as sign-up", async () => {
        const harness = await createHarness({ authEnabled: true });

        await request(harness.baseUrl)
            .patch("/api/account/profile")
            .set("X-Requested-With", "stylefinder")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .send({ name: "М" })
            .expect(400);
        const renamed = await request(harness.baseUrl)
            .patch("/api/account/profile")
            .set("X-Requested-With", "stylefinder")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .send({ name: "  Мария Иванова " })
            .expect(200);

        expect(renamed.body.user.name).toBe("Мария Иванова");
    });

    it("changes the password only with the current one and ends other sessions", async () => {
        const harness = await createHarness({ authEnabled: true });
        const send = (currentPassword: string) =>
            request(harness.baseUrl)
                .post("/api/account/password")
                .set("X-Requested-With", "stylefinder")
                .set("Cookie", `sf_session=${SESSION_TOKEN}`)
                .send({ currentPassword, newPassword: "brand-new-password" });

        await send("wrong-password").expect(403);
        expect(harness.authService.setPassword).not.toHaveBeenCalled();

        await send("safe-password").expect(204);
        expect(harness.authService.setPassword).toHaveBeenCalledWith(
            1,
            "brand-new-password",
        );
        expect(harness.sessionService.revokeOthers).toHaveBeenCalledWith(
            1,
            "session-1",
        );
        expect(harness.trustedDevices.revokeAll).toHaveBeenCalledWith(1);
    });

    it("deletes the account only with the password and clears the cookie", async () => {
        const harness = await createHarness({ authEnabled: true });

        await request(harness.baseUrl)
            .post("/api/account/delete")
            .set("X-Requested-With", "stylefinder")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .send({ password: "wrong-password" })
            .expect(403);
        expect(harness.authService.deleteUser).not.toHaveBeenCalled();

        const deleted = await request(harness.baseUrl)
            .post("/api/account/delete")
            .set("X-Requested-With", "stylefinder")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .send({ password: "safe-password" })
            .expect(204);

        expect(harness.authService.deleteUser).toHaveBeenCalledWith(1);
        expect(String(deleted.headers["set-cookie"])).toMatch(
            /sf_session=;.*Expires=Thu, 01 Jan 1970/,
        );
    });

    it("serves live/ready and maps database failures to a bounded 503", async () => {
        const query = jest.fn().mockResolvedValue([{ ok: 1 }]);
        const harness = await createHarness({ databaseQuery: query });

        await request(harness.baseUrl)
            .get("/api/health/live")
            .expect(200, { status: "ok", service: "stylefinder-api" });
        await request(harness.baseUrl)
            .get("/api/health/ready")
            .expect(200, {
                status: "ok",
                service: "stylefinder-api",
                checks: { database: "up" },
            });

        query.mockRejectedValueOnce(new Error("secret database failure"));
        const failure = await request(harness.baseUrl)
            .get("/api/health/ready")
            .expect(503);
        expect(JSON.stringify(failure.body)).not.toContain(
            "secret database failure",
        );
    });
});

async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
    process.env.NODE_ENV = "test";
    process.env.AUTH_ENABLED = String(options.authEnabled ?? false);
    process.env.AUTH_REGISTRATION_ENABLED = String(
        options.registrationEnabled ?? false,
    );
    process.env.PUBLIC_ORIGIN = "http://localhost:3000";

    const user = {
        id: 1,
        name: "Мария",
        email: "maria@example.com",
        role: options.role ?? "designer",
        password: "$2b$12$never-returned",
        emailVerifiedAt: null,
    };
    const recovery = {
        sendVerification: jest.fn().mockResolvedValue(true),
        verifyEmail: jest.fn(async (token: string) =>
            token === VALID_LINK_TOKEN
                ? { ...user, emailVerifiedAt: new Date() }
                : null,
        ),
        requestPasswordReset: jest.fn().mockResolvedValue(undefined),
        resetPassword: jest.fn(async (token: string) =>
            token === VALID_LINK_TOKEN ? user : null,
        ),
    };
    const authService = {
        register: jest.fn().mockResolvedValue(user),
        login: jest.fn().mockResolvedValue(user),
        verifyPassword: jest.fn(
            async (_userId: number, password: string) =>
                password === "safe-password",
        ),
        setPassword: jest.fn().mockResolvedValue(undefined),
        updateName: jest.fn(async (_userId: number, name: string) => ({
            ...user,
            name,
        })),
        deleteUser: jest.fn().mockResolvedValue(undefined),
        getUserById: jest.fn().mockResolvedValue(user),
    };
    const sessionService = {
        create: jest.fn().mockResolvedValue({
            token: SESSION_TOKEN,
            session: { id: "session-1" },
        }),
        authenticate: jest.fn(async (token?: string) =>
            token === SESSION_TOKEN
                ? { user, session: { id: "session-1" } }
                : null,
        ),
        revoke: jest.fn().mockResolvedValue(undefined),
        revokeAll: jest.fn().mockResolvedValue(undefined),
        revokeOthers: jest.fn().mockResolvedValue(undefined),
    };
    const loginCodes = {
        start: jest.fn().mockResolvedValue({
            challenge: CHALLENGE_TOKEN,
            expiresAt: new Date("2026-10-23T12:10:00.000Z"),
        }),
        confirm: jest.fn(async (challenge: string, code: string) => {
            if (challenge !== CHALLENGE_TOKEN) return { status: "expired" };
            return code === "123456"
                ? { status: "ok", userId: 1 }
                : { status: "wrong", attemptsLeft: 4 };
        }),
    };
    const trustedDevices = {
        issue: jest.fn().mockResolvedValue({
            token: DEVICE_TOKEN,
            expiresAt: new Date("2026-11-22T12:00:00.000Z"),
        }),
        isTrusted: jest.fn(
            async (_userId: number, token?: string) => token === DEVICE_TOKEN,
        ),
        revokeAll: jest.fn().mockResolvedValue(undefined),
    };
    const databaseQuery =
        options.databaseQuery ?? jest.fn().mockResolvedValue([{ ok: 1 }]);
    const dataSource = {
        isInitialized: true,
        query: databaseQuery,
    };
    const operationalLogger = {
        health: jest.fn(),
        event: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
        imports: [
            ThrottlerModule.forRoot([
                { ttl: 60_000, limit: 120, blockDuration: 60_000 },
            ]),
        ],
        controllers: [AuthController, AccountController, HealthController],
        providers: [
            AuthEnabledGuard,
            AuthGuard,
            RegistrationEnabledGuard,
            { provide: AuthService, useValue: authService },
            { provide: SessionService, useValue: sessionService },
            { provide: AccountRecoveryService, useValue: recovery },
            { provide: AdminLoginCodeService, useValue: loginCodes },
            { provide: TrustedDeviceService, useValue: trustedDevices },
            {
                provide: EmailTokenService,
                useValue: { revoke: jest.fn() },
            },
            { provide: DataSource, useValue: dataSource },
            { provide: OperationalLogger, useValue: operationalLogger },
            { provide: APP_GUARD, useClass: CsrfGuard },
            { provide: APP_GUARD, useClass: ThrottlerGuard },
        ],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(createGlobalValidationPipe());
    configureTrustedProxy(
        app.getHttpAdapter().getInstance(),
        options.trustProxyHops ?? 0,
    );
    await app.listen(0, "127.0.0.1");
    activeApps.push(app);

    const address = app.getHttpServer().address() as { port: number };
    return {
        app,
        baseUrl: `http://127.0.0.1:${address.port}`,
        authService,
        sessionService,
        recovery,
        loginCodes,
        trustedDevices,
        databaseQuery,
    };
}

function restoreEnvironment(name: string, value: string | undefined): void {
    if (value === undefined) {
        delete process.env[name];
    } else {
        process.env[name] = value;
    }
}
