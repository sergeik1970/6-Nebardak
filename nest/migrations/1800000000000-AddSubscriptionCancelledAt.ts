import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * When the client cancelled «Своя комната» in the account page. The paid month
 * stays; the client's own next payment clears the mark.
 */
export class AddSubscriptionCancelledAt1800000000000
    implements MigrationInterface
{
    name = "AddSubscriptionCancelledAt1800000000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "subscription"
                ADD COLUMN "cancelled_at" TIMESTAMP WITH TIME ZONE`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "subscription" DROP COLUMN "cancelled_at"`,
        );
    }
}
