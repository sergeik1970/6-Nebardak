import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What still has to happen after a payment:
 * - team_notified_at: the team's letter about an order or a brief went out;
 * - state_asked_at: when Robokassa was last asked about a first payment
 *   without a notification;
 * - access_closed_at: infra/orders.sh ended the order's access after a refund.
 */
export class AddPaymentFollowUps1798000000000 implements MigrationInterface {
    name = "AddPaymentFollowUps1798000000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "payment_order"
                ADD COLUMN "team_notified_at" TIMESTAMP WITH TIME ZONE,
                ADD COLUMN "state_asked_at" TIMESTAMP WITH TIME ZONE,
                ADD COLUMN "access_closed_at" TIMESTAMP WITH TIME ZONE`,
        );
        await queryRunner.query(
            `ALTER TABLE "designer_request" ADD COLUMN "team_notified_at" TIMESTAMP WITH TIME ZONE`,
        );
        // Nobody knows whether the letters about earlier refinements and
        // briefs arrived, so those stay unsent and go out once mail works.
        await queryRunner.query(
            `UPDATE "payment_order" SET "team_notified_at" = now()
             WHERE NOT ("product" = 'designer_service' AND "status" = 'paid')`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "designer_request" DROP COLUMN "team_notified_at"`,
        );
        await queryRunner.query(
            `ALTER TABLE "payment_order"
                DROP COLUMN "access_closed_at",
                DROP COLUMN "state_asked_at",
                DROP COLUMN "team_notified_at"`,
        );
    }
}
