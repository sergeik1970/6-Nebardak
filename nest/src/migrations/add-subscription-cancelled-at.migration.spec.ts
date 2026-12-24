import { QueryRunner } from "typeorm";
import { AddSubscriptionCancelledAt1800000000000 } from "../../migrations/1800000000000-AddSubscriptionCancelledAt";

async function statement(direction: "up" | "down"): Promise<string> {
    const query = jest.fn().mockResolvedValue(undefined);
    await new AddSubscriptionCancelledAt1800000000000()[direction]({
        query,
    } as unknown as QueryRunner);
    return query.mock.calls.map(([sql]) => sql as string).join("\n");
}

describe("AddSubscriptionCancelledAt1800000000000", () => {
    it("adds one nullable column, so the running API keeps working", async () => {
        const up = await statement("up");

        expect(up).toMatch(
            /ALTER TABLE "subscription"\s+ADD COLUMN "cancelled_at" TIMESTAMP WITH TIME ZONE/,
        );
        expect(up).not.toMatch(/NOT NULL|DEFAULT|UPDATE|DROP/);
    });

    it("drops only that column on rollback", async () => {
        const down = await statement("down");

        expect(down).toContain(`DROP COLUMN "cancelled_at"`);
        expect(down).not.toMatch(/DROP TABLE|DELETE/);
    });
});
