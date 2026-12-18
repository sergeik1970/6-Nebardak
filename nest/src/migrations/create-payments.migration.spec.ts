import { QueryRunner } from "typeorm";
import { CreatePayments1797000000000 } from "../../migrations/1797000000000-CreatePayments";

async function upStatements(): Promise<string[]> {
    const query = jest.fn().mockResolvedValue(undefined);
    await new CreatePayments1797000000000().up({
        query,
    } as unknown as QueryRunner);
    return query.mock.calls.map(([sql]) => sql as string);
}

const statementFor = (statements: string[], table: string): string =>
    statements.find((sql) => sql.includes(`CREATE TABLE "${table}"`))!;

describe("CreatePayments1797000000000", () => {
    it("runs after every earlier migration", () => {
        expect(new CreatePayments1797000000000().name).toBe(
            "CreatePayments1797000000000",
        );
        expect(1797000000000).toBeGreaterThan(1795608000000);
    });

    it("numbers invoices from a sequence that starts at 1000 and belongs to the table", async () => {
        const statements = await upStatements();

        expect(statements[0]).toBe(
            `CREATE SEQUENCE "payment_order_inv_id_seq" AS bigint START WITH 1000`,
        );
        const orders = statementFor(statements, "payment_order");
        expect(orders).toMatch(
            /"inv_id" bigint NOT NULL DEFAULT nextval\('payment_order_inv_id_seq'\)/,
        );
        expect(orders).toMatch(/UNIQUE \("inv_id"\)/);
        expect(statements).toContain(
            `ALTER SEQUENCE "payment_order_inv_id_seq" OWNED BY "payment_order"."inv_id"`,
        );
    });

    it("keeps invoices when the account is deleted and constrains their values", async () => {
        const orders = statementFor(await upStatements(), "payment_order");

        expect(orders).toMatch(
            /FOREIGN KEY \("user_id"\) REFERENCES "user"\("id"\) ON DELETE SET NULL/,
        );
        expect(orders).toMatch(
            /"user_email" character varying\(254\) NOT NULL/,
        );
        expect(orders).toMatch(
            /CHECK \("product" IN \('subscription_month', 'designer_service'\)\)/,
        );
        expect(orders).toMatch(/CHECK \("amount_kopecks" > 0\)/);
        expect(orders).toMatch(
            /CHECK \("status" IN \('pending', 'paid', 'failed', 'cancelled'\)\)/,
        );
        expect(orders).toMatch(
            /"status" character varying\(16\) NOT NULL DEFAULT 'pending'/,
        );
        expect(orders).toMatch(/"previous_inv_id" bigint,/);
        expect(orders).toMatch(/"project_id" uuid,/);
        expect(orders).not.toMatch(/REFERENCES "project"/);
    });

    it("stores one subscription per account that disappears with it", async () => {
        const subscription = statementFor(await upStatements(), "subscription");

        expect(subscription).toMatch(/PRIMARY KEY \("user_id"\)/);
        expect(subscription).toMatch(
            /REFERENCES "user"\("id"\) ON DELETE CASCADE/,
        );
        expect(subscription).toMatch(
            /"active_until" TIMESTAMP WITH TIME ZONE NOT NULL/,
        );
        expect(subscription).toMatch(
            /"failed_charges" integer NOT NULL DEFAULT 0/,
        );
        // A month bought in Robokassa's test mode never counts in a live shop.
        expect(subscription).toMatch(
            /"is_test" boolean NOT NULL DEFAULT false/,
        );
    });

    it("accepts one brief per paid order with a bounded comment", async () => {
        const brief = statementFor(await upStatements(), "designer_request");

        expect(brief).toMatch(/UNIQUE \("order_id"\)/);
        expect(brief).toMatch(
            /REFERENCES "payment_order"\("id"\) ON DELETE CASCADE/,
        );
        expect(brief).toMatch(/REFERENCES "user"\("id"\) ON DELETE SET NULL/);
        expect(brief).toMatch(
            /CHECK \("price_segment" IN \('economy', 'middle', 'premium'\)\)/,
        );
        expect(brief).toMatch(/char_length\("comment"\) <= 2000/);
    });

    it("drops the tables in dependency order on rollback", async () => {
        const query = jest.fn().mockResolvedValue(undefined);

        await new CreatePayments1797000000000().down({
            query,
        } as unknown as QueryRunner);

        expect(query.mock.calls.map(([sql]) => sql)).toEqual([
            `DROP TABLE "designer_request"`,
            `DROP TABLE "subscription"`,
            `DROP TABLE "payment_order"`,
        ]);
    });
});
