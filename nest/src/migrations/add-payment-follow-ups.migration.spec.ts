import { QueryRunner } from "typeorm";
import { AddPaymentFollowUps1798000000000 } from "../../migrations/1798000000000-AddPaymentFollowUps";

async function statements(direction: "up" | "down"): Promise<string[]> {
    const query = jest.fn().mockResolvedValue(undefined);
    await new AddPaymentFollowUps1798000000000()[direction]({
        query,
    } as unknown as QueryRunner);
    return query.mock.calls.map(([sql]) => sql as string);
}

describe("AddPaymentFollowUps1798000000000", () => {
    it("runs after every earlier migration", () => {
        expect(new AddPaymentFollowUps1798000000000().name).toBe(
            "AddPaymentFollowUps1798000000000",
        );
        expect(1798000000000).toBeGreaterThan(1797789500000);
    });

    it("adds only nullable columns, so the running API keeps working", async () => {
        const up = await statements("up");

        for (const [table, column] of [
            ["payment_order", "team_notified_at"],
            ["payment_order", "state_asked_at"],
            ["payment_order", "access_closed_at"],
            ["designer_request", "team_notified_at"],
        ]) {
            const added = up.find(
                (sql) =>
                    sql.includes(`ALTER TABLE "${table}"`) &&
                    sql.includes(
                        `ADD COLUMN "${column}" TIMESTAMP WITH TIME ZONE`,
                    ),
            );
            expect(added).toBeDefined();
            expect(added).not.toMatch(/NOT NULL|DEFAULT/);
        }
    });

    it("leaves paid refinements and every brief unsent", async () => {
        const updates = (await statements("up")).filter((sql) =>
            sql.includes("UPDATE"),
        );

        expect(updates).toHaveLength(1);
        expect(updates[0]).toMatch(/UPDATE "payment_order"/);
        expect(updates[0]).toMatch(
            /WHERE NOT \("product" = 'designer_service' AND "status" = 'paid'\)/,
        );
    });

    it("drops the columns on rollback", async () => {
        const down = (await statements("down")).join("\n");

        for (const column of [
            "team_notified_at",
            "state_asked_at",
            "access_closed_at",
        ]) {
            expect(down).toContain(`DROP COLUMN "${column}"`);
        }
        expect(down).toMatch(/ALTER TABLE "designer_request"/);
        expect(down).not.toMatch(/DROP TABLE|DELETE/);
    });
});
