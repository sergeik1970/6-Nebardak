import { INestApplication } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import request = require("supertest");
import { DataSource } from "typeorm";
import {
    configureBodyParsers,
    configureNoStore,
    configureTrustedProxy,
} from "../src/config/http-runtime";
import { createGlobalValidationPipe } from "../src/config/validation";
import { ProjectsController } from "../src/controllers/ProjectsController/projects.controller";
import { AuthEnabledGuard } from "../src/guards/auth-enabled.guard";
import { AuthGuard } from "../src/guards/auth.guard";
import { CsrfGuard } from "../src/guards/csrf.guard";
import { PaymentsEnabledGuard } from "../src/guards/payments-enabled.guard";
import { PaymentsController } from "../src/payments/payments.controller";
import { PaymentsService } from "../src/payments/payments.service";
import { ProjectGeometryLock } from "../src/payments/project-lock.service";
import { resultSignature } from "../src/payments/robokassa";
import { SAMPLE_ROOM_SCENE } from "../src/payments/scene-geometry";
import { SubscriptionLookup } from "../src/payments/subscription-lookup.service";
import { MailService } from "../src/services/MailService/mail.service";
import { OperationalLogger } from "../src/services/OperationalLogger/operational-logger.service";
import { ProjectService } from "../src/services/ProjectService/project.service";
import { SessionService } from "../src/services/SessionService/session.service";

/**
 * The payments routes and the free plan's wall lock over real HTTP: guards,
 * CSRF exemption of the ResultURL only, the form body parser and the 402.
 * The database is a fake that answers like PostgreSQL through TypeORM.
 */
const SESSION_TOKEN = "q".repeat(43);
const PROJECT_ID = "3f0c2a52-9a43-4c2b-8f3e-2b1d7c9e4a10";

const PAYMENT_ENV = {
    NODE_ENV: "test",
    AUTH_ENABLED: "true",
    PUBLIC_ORIGIN: "http://localhost:3000",
    PAYMENTS_ENABLED: "true",
    PAYMENTS_NOTIFY_EMAIL: "team@example.com",
    ROBOKASSA_MERCHANT_LOGIN: "stilfanya",
    ROBOKASSA_TEST_MODE: "true",
    ROBOKASSA_TEST_PASSWORD1: "e2e-password-one",
    ROBOKASSA_TEST_PASSWORD2: "e2e-password-two",
    ROBOKASSA_HASH: "sha256",
    ROBOKASSA_TAX: "",
    ROBOKASSA_SNO: "",
    ROBOKASSA_RECURRING_ENABLED: "false",
};

type Scene = Record<string, any>;
const sample = (): Scene => JSON.parse(JSON.stringify(SAMPLE_ROOM_SCENE));
const ownRoom = (): Scene => {
    const scene = sample();
    scene.segments[0].end.x += 600;
    return scene;
};

interface FakeState {
    orderStatus: "pending" | "paid";
    subscriptionUntil: Date | null;
    storedDrawing: Scene | null;
}

function fakeDatabase(state: FakeState) {
    const query = jest.fn(async (sql: string) => {
        if (
            sql.includes(`FROM "payment_order"`) &&
            sql.includes("FOR UPDATE")
        ) {
            return [
                {
                    id: "order-uuid",
                    inv_id: "1000",
                    user_id: 7,
                    user_email: "maria@example.com",
                    product: "subscription_month",
                    amount_kopecks: 50000,
                    status: state.orderStatus,
                    is_test: true,
                    recurring_parent: false,
                    previous_inv_id: null,
                    project_id: null,
                },
            ];
        }
        if (sql.includes(`UPDATE "payment_order"`)) {
            state.orderStatus = "paid";
            return [[], 1];
        }
        if (sql.includes(`INSERT INTO "subscription"`)) {
            state.subscriptionUntil = new Date("2027-01-16T10:00:00.000Z");
            return [
                { active_until: state.subscriptionUntil, auto_renew: false },
            ];
        }
        if (sql.includes(`INSERT INTO "payment_order"`)) {
            return [{ inv_id: "1001" }];
        }
        if (sql.includes(`FROM "subscription"`)) {
            return state.subscriptionUntil
                ? [{ active_until: state.subscriptionUntil, auto_renew: false }]
                : [];
        }
        if (sql.includes(`FROM "project"`)) {
            return [{ drawing: state.storedDrawing }];
        }
        if (sql.includes(`FROM "user"`)) {
            return [{ name: "Мария", email: "maria@example.com" }];
        }
        return [];
    });
    return {
        query,
        transaction: jest.fn(async (work: (manager: unknown) => unknown) =>
            work({ query }),
        ),
    };
}

function notification(
    overrides: Record<string, string> = {},
    password2 = "e2e-password-two",
): Record<string, string> {
    const params = {
        OutSum: "500.000000",
        InvId: "1000",
        Shp_product: "subscription_month",
        IsTest: "1",
        ...overrides,
    };
    return {
        ...params,
        SignatureValue: resultSignature("sha256", {
            outSum: params.OutSum,
            invId: params.InvId,
            password2,
            shp: { Shp_product: params.Shp_product },
        }),
    };
}

describe("payments HTTP contract", () => {
    const originalEnvironment = Object.fromEntries(
        Object.keys(PAYMENT_ENV).map((key) => [key, process.env[key]]),
    );
    let app: INestApplication;
    let baseUrl: string;
    let state: FakeState;
    let database: ReturnType<typeof fakeDatabase>;
    let projects: Record<string, jest.Mock>;
    let mail: { send: jest.Mock };
    let logger: { event: jest.Mock };

    beforeEach(async () => {
        Object.assign(process.env, PAYMENT_ENV);
        state = {
            orderStatus: "pending",
            subscriptionUntil: null,
            storedDrawing: sample(),
        };
        database = fakeDatabase(state);
        projects = {
            create: jest.fn().mockResolvedValue({
                project: { id: PROJECT_ID },
                created: true,
            }),
            saveDocument: jest.fn().mockResolvedValue({
                revision: 2,
                updatedAt: new Date("2026-12-16T10:01:00Z"),
            }),
        };
        mail = { send: jest.fn().mockResolvedValue(undefined) };
        logger = { event: jest.fn() };
        const user = {
            id: 7,
            name: "Мария",
            email: "maria@example.com",
            role: "designer",
        };

        const moduleRef = await Test.createTestingModule({
            imports: [
                ThrottlerModule.forRoot([
                    { ttl: 60_000, limit: 1_000, blockDuration: 60_000 },
                ]),
            ],
            controllers: [PaymentsController, ProjectsController],
            providers: [
                PaymentsService,
                PaymentsEnabledGuard,
                ProjectGeometryLock,
                SubscriptionLookup,
                AuthGuard,
                AuthEnabledGuard,
                { provide: DataSource, useValue: database },
                { provide: MailService, useValue: mail },
                { provide: OperationalLogger, useValue: logger },
                { provide: ProjectService, useValue: projects },
                {
                    provide: SessionService,
                    useValue: {
                        authenticate: jest.fn(async (token?: string) =>
                            token === SESSION_TOKEN
                                ? { user, session: { id: "session-7" } }
                                : null,
                        ),
                    },
                },
                { provide: APP_GUARD, useClass: CsrfGuard },
                { provide: APP_GUARD, useClass: ThrottlerGuard },
            ],
        }).compile();

        app = moduleRef.createNestApplication({ bodyParser: false });
        configureBodyParsers(app);
        configureNoStore(app);
        app.setGlobalPrefix("api");
        app.useGlobalPipes(createGlobalValidationPipe());
        configureTrustedProxy(app.getHttpAdapter().getInstance(), 0);
        await app.listen(0, "127.0.0.1");
        const { port } = app.getHttpServer().address() as { port: number };
        baseUrl = `http://127.0.0.1:${port}`;
    });

    afterEach(async () => {
        await app.close();
    });

    afterAll(() => {
        for (const [key, value] of Object.entries(originalEnvironment)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    const signedIn = (method: "get" | "post" | "put", path: string) =>
        request(baseUrl)
            [method](path)
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .set("X-Requested-With", "stylefinder");

    describe("while payments are off", () => {
        beforeEach(() => {
            process.env.PAYMENTS_ENABLED = "false";
        });

        it("answers 404 on every payments route", async () => {
            await request(baseUrl).get("/api/payments/products").expect(404);
            await signedIn("get", "/api/payments/subscription").expect(404);
            await signedIn("post", "/api/payments/checkout")
                .send({ product: "designer_service", offerConsent: true })
                .expect(404);
            await request(baseUrl)
                .post("/api/payments/robokassa/result")
                .type("form")
                .send(notification())
                .expect(404);
            expect(database.query).not.toHaveBeenCalled();
        });

        it("saves any drawing without looking at subscriptions", async () => {
            await signedIn("put", `/api/projects/${PROJECT_ID}/document`)
                .send({
                    document: { version: 5, drawing: ownRoom() },
                    baseRevision: 1,
                })
                .expect(200);
            expect(database.query).not.toHaveBeenCalled();
        });
    });

    it("lists the products publicly", async () => {
        const response = await request(baseUrl)
            .get("/api/payments/products")
            .expect(200);

        expect(response.body).toEqual([
            {
                id: "subscription_month",
                title: "Своя комната",
                priceRub: 500,
                period: "month",
            },
            {
                id: "designer_service",
                title: "Доработка плана профессионалом",
                priceRub: 3000,
            },
        ]);
    });

    it("needs a session and the CSRF marker to start a checkout", async () => {
        await request(baseUrl)
            .post("/api/payments/checkout")
            .set("X-Requested-With", "stylefinder")
            .send({ product: "designer_service", offerConsent: true })
            .expect(401);
        await request(baseUrl)
            .post("/api/payments/checkout")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .send({ product: "designer_service", offerConsent: true })
            .expect(403);

        const response = await signedIn("post", "/api/payments/checkout")
            .send({ product: "designer_service", offerConsent: true })
            .expect(200);
        expect(response.body.invId).toBe(1001);
        const url = new URL(response.body.url);
        expect(url.origin).toBe("https://auth.robokassa.ru");
        expect(url.searchParams.get("InvId")).toBe("1001");
        expect(url.searchParams.get("OutSum")).toBe("3000.00");
        expect(url.searchParams.get("IsTest")).toBe("1");
    });

    it("refuses a checkout without the offer consent", async () => {
        await signedIn("post", "/api/payments/checkout")
            .send({ product: "designer_service" })
            .expect(400);
    });

    it("accepts Robokassa's form POST without the CSRF marker and answers OK{InvId}", async () => {
        const response = await request(baseUrl)
            .post("/api/payments/robokassa/result")
            .set("Origin", "https://auth.robokassa.ru")
            .type("form")
            .send(notification({ EMail: "maria@example.com", Fee: "0.00" }))
            .expect(200);

        expect(response.headers["content-type"]).toMatch(/^text\/plain/);
        expect(response.text).toBe("OK1000");
        expect(state.orderStatus).toBe("paid");
        expect(state.subscriptionUntil).not.toBeNull();

        // A repeated notification is answered the same, nothing granted twice.
        const repeated = await request(baseUrl)
            .post("/api/payments/robokassa/result")
            .type("form")
            .send(notification())
            .expect(200);
        expect(repeated.text).toBe("OK1000");
        const extensions = database.query.mock.calls.filter(([sql]) =>
            sql.includes(`INSERT INTO "subscription"`),
        );
        expect(extensions).toHaveLength(1);
    });

    it("also accepts the notification as GET", async () => {
        const response = await request(baseUrl)
            .get("/api/payments/robokassa/result")
            .query(notification())
            .expect(200);
        expect(response.text).toBe("OK1000");
    });

    it("refuses a wrong signature with 400 and logs no secret", async () => {
        const response = await request(baseUrl)
            .post("/api/payments/robokassa/result")
            .type("form")
            .send(notification({}, "not-the-password"))
            .expect(400);

        expect(response.text).toBe("bad sign");
        expect(state.orderStatus).toBe("pending");
        const logged = JSON.stringify(logger.event.mock.calls);
        expect(logged).toContain("bad-signature");
        expect(logged).not.toContain("e2e-password");
        expect(logged).not.toContain(notification().SignatureValue);
    });

    it("refuses a repeated form field as malformed", async () => {
        const response = await request(baseUrl)
            .post("/api/payments/robokassa/result")
            .type("form")
            .send("InvId=1000&InvId=1001&OutSum=500.00&SignatureValue=x")
            .expect(400);
        expect(response.text).toBe("bad request");
    });

    it("keeps CSRF on every other payments write", async () => {
        await request(baseUrl)
            .post("/api/payments/subscription/cancel")
            .set("Cookie", `sf_session=${SESSION_TOKEN}`)
            .expect(403);
        await signedIn("post", "/api/payments/subscription/cancel").expect(204);
    });

    describe("wall lock on saved projects", () => {
        it("refuses changed walls without a subscription with 402", async () => {
            const response = await signedIn(
                "put",
                `/api/projects/${PROJECT_ID}/document`,
            )
                .send({
                    document: { version: 5, drawing: ownRoom() },
                    baseRevision: 1,
                })
                .expect(402);

            expect(response.body).toMatchObject({
                statusCode: 402,
                code: "subscription-required",
                message: "Своя комната доступна по подписке",
            });
            expect(projects.saveDocument).not.toHaveBeenCalled();
        });

        it("refuses a new project with an own room without a subscription", async () => {
            await signedIn("post", "/api/projects")
                .send({ document: { version: 5, drawing: ownRoom() } })
                .expect(402);
            expect(projects.create).not.toHaveBeenCalled();
        });

        it("saves the furnished sample room for free", async () => {
            const furnished = sample();
            furnished.furniture = [{ id: "sofa-1", x: 1000, y: 1000 }];

            await signedIn("put", `/api/projects/${PROJECT_ID}/document`)
                .send({
                    document: { version: 5, drawing: furnished },
                    baseRevision: 1,
                })
                .expect(200);
            expect(projects.saveDocument).toHaveBeenCalledTimes(1);
        });

        it("keeps an own room drawn before payments, with the same walls", async () => {
            state.storedDrawing = ownRoom();

            await signedIn("put", `/api/projects/${PROJECT_ID}/document`)
                .send({
                    document: { version: 5, drawing: ownRoom() },
                    baseRevision: 1,
                })
                .expect(200);
        });

        it("lets a subscriber change the walls", async () => {
            state.subscriptionUntil = new Date(Date.now() + 86_400_000);

            await signedIn("put", `/api/projects/${PROJECT_ID}/document`)
                .send({
                    document: { version: 5, drawing: ownRoom() },
                    baseRevision: 1,
                })
                .expect(200);
        });
    });
});
