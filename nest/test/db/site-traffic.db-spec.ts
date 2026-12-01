import { join } from "node:path";
import { Request, Response } from "express";
import { DataSource } from "typeorm";
import { SiteTrafficController } from "../../src/controllers/SiteTrafficController/site-traffic.controller";

describe("daily site traffic on PostgreSQL", () => {
    let db: DataSource;
    let controller: SiteTrafficController;

    beforeAll(async () => {
        db = await new DataSource({
            type: "postgres",
            host: process.env.TEST_DB_HOST,
            port: Number(process.env.TEST_DB_PORT),
            username: "postgres",
            password: process.env.TEST_DB_PASSWORD,
            database: "stylefinder_test",
            migrations: [join(__dirname, "../../migrations/*.ts")],
        }).initialize();
        await db.runMigrations();
        await db.query("TRUNCATE site_traffic_day");
        controller = new SiteTrafficController(db);
    });
    afterAll(async () => db?.destroy());

    function visit(ip: string, headers: Record<string, string> = {}) {
        const requestHeaders = {
            "user-agent": "Mozilla/5.0",
            "sec-fetch-site": "same-origin",
            "sec-fetch-dest": "image",
            ...headers,
        };
        return controller.visit(
            {
                method: "GET",
                ip,
                get: (name: string) => requestHeaders[name],
            } as Request,
            { type: () => ({ send: jest.fn() }) } as unknown as Response,
        );
    }

    it("counts an address once across concurrent requests, restarts and banner choices", async () => {
        await Promise.all([visit("192.0.2.1"), visit("192.0.2.1")]);
        controller = new SiteTrafficController(db);
        await visit("192.0.2.1", { cookie: "choice=denied" });
        await visit("192.0.2.1", { cookie: "choice=granted" });
        await visit("192.0.2.2", { "sec-fetch-site": "cross-site" });
        await visit("192.0.2.3", { "user-agent": "ExampleBot" });
        const [today, yesterday] = await controller.report();
        expect(today.visitors).toBe(1);
        expect(yesterday.visitors).toBeNull();
    });

    it("keeps committed sign-ups after deletion and excludes staff creation and rolled-back inserts", async () => {
        const insert = `INSERT INTO "user" (email, name, password, "consentAt") VALUES ($1, 'QA', 'unused', $2)`;
        const email = "site-traffic@example.test";
        await db.query(insert, [email, new Date()]);
        await expect(db.query(insert, [email, new Date()])).rejects.toThrow();
        await db.query('DELETE FROM "user" WHERE email = $1', [email]);
        await db.query(insert, [email, null]);
        await db.query('DELETE FROM "user" WHERE email = $1', [email]);
        expect((await controller.report())[0].registrations).toBe(1);
    });
});
