import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Robokassa payments: invoices, the «Своя комната» subscription and the
 * brief for a paid professional refinement.
 *
 * Invoices and briefs are accounting records: they outlive the account
 * (ON DELETE SET NULL, with the buyer's email kept as a snapshot) and the
 * runtime role may not delete them. The subscription goes with the account.
 */
export class CreatePayments1797000000000 implements MigrationInterface {
    name = "CreatePayments1797000000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE SEQUENCE "payment_order_inv_id_seq" AS bigint START WITH 1000`,
        );
        await queryRunner.query(
            `CREATE TABLE "payment_order" (
                "id" uuid NOT NULL DEFAULT gen_random_uuid(),
                "inv_id" bigint NOT NULL DEFAULT nextval('payment_order_inv_id_seq'),
                "user_id" integer,
                "user_email" character varying(254) NOT NULL,
                "product" character varying(32) NOT NULL,
                "amount_kopecks" integer NOT NULL,
                "status" character varying(16) NOT NULL DEFAULT 'pending',
                "is_test" boolean NOT NULL DEFAULT false,
                "recurring_parent" boolean NOT NULL DEFAULT false,
                "previous_inv_id" bigint,
                "project_id" uuid,
                "payment_method" character varying(64),
                "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                "paid_at" TIMESTAMP WITH TIME ZONE,
                CONSTRAINT "PK_payment_order" PRIMARY KEY ("id"),
                CONSTRAINT "UQ_payment_order_inv_id" UNIQUE ("inv_id"),
                CONSTRAINT "CHK_payment_order_product" CHECK ("product" IN ('subscription_month', 'designer_service')),
                CONSTRAINT "CHK_payment_order_amount" CHECK ("amount_kopecks" > 0),
                CONSTRAINT "CHK_payment_order_status" CHECK ("status" IN ('pending', 'paid', 'failed', 'cancelled')),
                CONSTRAINT "FK_payment_order_user" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE SET NULL
            )`,
        );
        await queryRunner.query(
            `ALTER SEQUENCE "payment_order_inv_id_seq" OWNED BY "payment_order"."inv_id"`,
        );
        await queryRunner.query(
            `CREATE INDEX "IDX_payment_order_user" ON "payment_order" ("user_id")`,
        );
        await queryRunner.query(
            `CREATE INDEX "IDX_payment_order_previous_inv" ON "payment_order" ("previous_inv_id")`,
        );
        await queryRunner.query(
            `CREATE TABLE "subscription" (
                "user_id" integer NOT NULL,
                "active_until" TIMESTAMP WITH TIME ZONE NOT NULL,
                "auto_renew" boolean NOT NULL DEFAULT false,
                "recurring_parent_inv_id" bigint,
                "last_charge_at" TIMESTAMP WITH TIME ZONE,
                "failed_charges" integer NOT NULL DEFAULT 0,
                "reminder_sent_for" TIMESTAMP WITH TIME ZONE,
                "is_test" boolean NOT NULL DEFAULT false,
                "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                CONSTRAINT "PK_subscription" PRIMARY KEY ("user_id"),
                CONSTRAINT "FK_subscription_user" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE
            )`,
        );
        await queryRunner.query(
            `CREATE TABLE "designer_request" (
                "id" uuid NOT NULL DEFAULT gen_random_uuid(),
                "order_id" uuid NOT NULL,
                "user_id" integer,
                "price_segment" character varying(16) NOT NULL,
                "contact_name" character varying(120) NOT NULL,
                "contact" character varying(120) NOT NULL,
                "contact_time" character varying(120),
                "comment" text,
                "project_id" uuid,
                "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                CONSTRAINT "PK_designer_request" PRIMARY KEY ("id"),
                CONSTRAINT "UQ_designer_request_order" UNIQUE ("order_id"),
                CONSTRAINT "CHK_designer_request_segment" CHECK ("price_segment" IN ('economy', 'middle', 'premium')),
                CONSTRAINT "CHK_designer_request_comment" CHECK ("comment" IS NULL OR char_length("comment") <= 2000),
                CONSTRAINT "FK_designer_request_order" FOREIGN KEY ("order_id") REFERENCES "payment_order"("id") ON DELETE CASCADE,
                CONSTRAINT "FK_designer_request_user" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE SET NULL
            )`,
        );
        await queryRunner.query(
            `CREATE INDEX "IDX_designer_request_user" ON "designer_request" ("user_id")`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "designer_request"`);
        await queryRunner.query(`DROP TABLE "subscription"`);
        // The owned sequence goes with the table.
        await queryRunner.query(`DROP TABLE "payment_order"`);
    }
}
