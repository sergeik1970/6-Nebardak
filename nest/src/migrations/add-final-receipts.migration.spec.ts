import { QueryRunner } from "typeorm";
import { AddFinalReceipts1799000000000 } from "../../migrations/1799000000000-AddFinalReceipts";
import {
    FINAL_RECEIPT_STATUSES,
    PaymentOrder,
} from "../entities/PaymentOrder/payment-order.entity";
import { RECEIPT_METHODS } from "../payments/products";
import { getMetadataArgsStorage } from "typeorm";

async function statement(direction: "up" | "down"): Promise<string> {
    const query = jest.fn().mockResolvedValue(undefined);
    await new AddFinalReceipts1799000000000()[direction]({
        query,
    } as unknown as QueryRunner);
    return query.mock.calls.map(([sql]) => sql as string).join("\n");
}

const COLUMNS = [
    "receipt_method",
    "completed_at",
    "final_receipt_id",
    "final_receipt_status",
    "final_receipt_note",
    "final_receipt_checked_at",
];

describe("AddFinalReceipts1799000000000", () => {
    it("adds only nullable columns, so the running API keeps working", async () => {
        const up = await statement("up");

        for (const column of COLUMNS) {
            expect(up).toContain(`ADD COLUMN "${column}"`);
        }
        expect(up).not.toMatch(/NOT NULL|DEFAULT|UPDATE|DROP/);
    });

    it("allows exactly the values the code uses", async () => {
        const up = await statement("up");
        const list = (values: readonly string[]) =>
            values.map((value) => `'${value}'`).join(", ");
        const checks = [
            `"receipt_method" IN (${list(RECEIPT_METHODS)})`,
            `"final_receipt_status" IN (${list(FINAL_RECEIPT_STATUSES)})`,
        ];
        const entityChecks = getMetadataArgsStorage()
            .checks.filter(({ target }) => target === PaymentOrder)
            .map(({ expression }) => expression);

        for (const check of checks) {
            expect(up).toContain(`CHECK (${check})`);
            expect(entityChecks).toContain(check);
        }
    });

    it("drops the columns on rollback", async () => {
        const down = await statement("down");

        for (const column of COLUMNS) {
            expect(down).toContain(`DROP COLUMN "${column}"`);
        }
        expect(down).not.toMatch(/DROP TABLE|DELETE/);
    });
});
