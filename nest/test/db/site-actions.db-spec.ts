import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DataSource } from "typeorm";
import { SiteTrafficController } from "../../src/controllers/SiteTrafficController/site-traffic.controller";

describe("anonymous actions on PostgreSQL", () => {
    let db: DataSource;
    let api: SiteTrafficController;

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
        api = new SiteTrafficController(db);
    });
    afterAll(async () => db?.destroy());

    it("counts retries once and independent completions separately", async () => {
        const [today, yesterday] = await api.report();
        expect(today.finishes).toBe(0);
        expect(yesterday.finishes).toBeNull();
        const event = { id: randomUUID(), action: "test_complete" };
        await Promise.all([api.action(event), api.action(event)]);
        await api.action({ ...event, id: randomUUID() });
        await api.action({ action: "test_start", id: randomUUID() });
        expect((await api.report())[0]).toMatchObject({
            starts: 1,
            finishes: 2,
        });
        await expect(
            api.action({ action: "other", id: randomUUID() }),
        ).rejects.toThrow();
    });
});
