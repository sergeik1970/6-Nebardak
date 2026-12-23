import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The second receipt of an order paid before the work is done:
 * - receipt_method: what the receipt sent with the payment says;
 * - completed_at: infra/orders.sh marked the result as handed over;
 * - final_receipt_*: the closing receipt, its number, how far it got, why it
 *   is stuck and when Robokassa was last asked.
 *
 * Earlier orders keep a null receipt_method, so they never get a second one:
 * they were test orders, without money and without receipts.
 */
export class AddFinalReceipts1799000000000 implements MigrationInterface {
    name = "AddFinalReceipts1799000000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "payment_order"
                ADD COLUMN "receipt_method" character varying(16),
                ADD COLUMN "completed_at" TIMESTAMP WITH TIME ZONE,
                ADD COLUMN "final_receipt_id" bigint,
                ADD COLUMN "final_receipt_status" character varying(16),
                ADD COLUMN "final_receipt_note" character varying(64),
                ADD COLUMN "final_receipt_checked_at" TIMESTAMP WITH TIME ZONE,
                ADD CONSTRAINT "UQ_payment_order_final_receipt"
                    UNIQUE ("final_receipt_id"),
                ADD CONSTRAINT "CHK_payment_order_receipt_method"
                    CHECK ("receipt_method" IN ('full_payment', 'full_prepayment')),
                ADD CONSTRAINT "CHK_payment_order_final_receipt"
                    CHECK ("final_receipt_status" IN ('waiting', 'unknown', 'sent', 'done', 'refused'))`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "payment_order"
                DROP COLUMN "final_receipt_checked_at",
                DROP COLUMN "final_receipt_note",
                DROP COLUMN "final_receipt_status",
                DROP COLUMN "final_receipt_id",
                DROP COLUMN "completed_at",
                DROP COLUMN "receipt_method"`,
        );
    }
}
