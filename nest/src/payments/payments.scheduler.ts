import {
    Inject,
    Injectable,
    OnApplicationBootstrap,
    OnApplicationShutdown,
    Optional,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import { getPaymentsConfig, PaymentsConfig } from "../config/payments.config";
import { getRuntimeConfig } from "../config/runtime.config";
import { mailErrorDetails } from "../services/MailService/mail-error";
import { MailService } from "../services/MailService/mail.service";
import { MailMessage } from "../services/MailService/mail-templates";
import { OperationalLogger } from "../services/OperationalLogger/operational-logger.service";
import { FinalReceiptsService } from "./final-receipts.service";
import { renewalFailedEmail, subscriptionReminderEmail } from "./payment-mails";
import {
    PaymentsService,
    ResultRejectedError,
    SHP_PRODUCT,
} from "./payments.service";
import { PAYMENT_PRODUCTS } from "./products";
import {
    buildOpStateForm,
    buildReceipt,
    buildRecurringForm,
    OpState,
    parseOpState,
    ROBOKASSA_OP_STATE_PATH,
    ROBOKASSA_RECURRING_PATH,
} from "./robokassa";
import {
    RelayRobokassaTransport,
    ROBOKASSA_TRANSPORT,
    RobokassaTransport,
} from "./robokassa-transport";

const RUN_INTERVAL_MS = 60 * 60_000;
const FIRST_RUN_DELAY_MS = 2 * 60_000;
/** More often than the upkeep: somebody has paid and is waiting. */
const RECOVERY_INTERVAL_MS = 10 * 60_000;
/** Most unpaid orders are abandoned checkouts, so the questions are rationed. */
const STATE_QUESTIONS_PER_RUN = 20;
/** Of these, so that one account cannot use up all the questions. */
const STATE_QUESTIONS_PER_ACCOUNT = 3;
/** Three daily attempts in a row, then auto-renewal is switched off. */
export const MAX_FAILED_CHARGES = 3;
const CHARGES_PER_RUN = 100;
/**
 * A subscription that ran out longer ago than this is never charged, e.g.
 * after recurring charges were switched off and on again.
 */
const CHARGE_GRACE = "3 days";
/** The relay refused the connection: the charge never left the server. */
const NOT_SENT_CODES = new Set([
    "ECONNREFUSED",
    "ENOTFOUND",
    "EAI_AGAIN",
    "EHOSTUNREACH",
    "ENETUNREACH",
]);

interface UserLetterRow {
    user_id: number;
    active_until: Date;
    email: string;
    name: string;
}

/** TypeORM returns [rows, affectedCount] for UPDATE on PostgreSQL. */
function mutationRows<T>(result: unknown): T[] {
    if (Array.isArray(result) && Array.isArray(result[0]))
        return result[0] as T[];
    return Array.isArray(result) ? (result as T[]) : [];
}

/**
 * Hourly subscription upkeep for the single API instance: automatic monthly
 * charges (when Robokassa approved recurring payments), giving up after
 * three failed days, and a reminder three days before a subscription that
 * does not renew itself runs out. A no-op while payments are off.
 *
 * A charge only asks Robokassa to debit the card; the month is added when
 * the signed ResultURL notification arrives (PaymentsService.handleResult).
 * A charge whose outcome is unknown (no notification, a lost answer) is
 * asked about through OpStateExt and never repeated before Robokassa says
 * it failed, so a late notification cannot lead to a second debit.
 *
 * Every ten minutes it also looks after customers who have already paid: a
 * first payment whose notification was lost, letters to the team that did not
 * go out, and the second receipt of finished work (FinalReceiptsService). That
 * part does not depend on auto-renewal.
 */
@Injectable()
export class PaymentsScheduler
    implements OnApplicationBootstrap, OnApplicationShutdown
{
    private timers: NodeJS.Timeout[] = [];

    constructor(
        private readonly dataSource: DataSource,
        private readonly mail: MailService,
        private readonly logger: OperationalLogger,
        private readonly payments: PaymentsService,
        private readonly finalReceipts: FinalReceiptsService,
        @Optional()
        @Inject(ROBOKASSA_TRANSPORT)
        private transport?: RobokassaTransport,
    ) {}

    onApplicationBootstrap(): void {
        if (!getPaymentsConfig() || getRuntimeConfig().nodeEnv === "test") {
            return;
        }

        const run = () => void this.runOnce();
        const recover = () => void this.recoverOnce();
        this.timers = [
            setTimeout(run, FIRST_RUN_DELAY_MS),
            setInterval(run, RUN_INTERVAL_MS),
            setTimeout(recover, FIRST_RUN_DELAY_MS),
            setInterval(recover, RECOVERY_INTERVAL_MS),
        ];
        this.timers.forEach((timer) => timer.unref());
    }

    onApplicationShutdown(): void {
        this.timers.forEach((timer) => clearTimeout(timer));
        this.timers = [];
    }

    async runOnce(now = new Date()): Promise<void> {
        const config = getPaymentsConfig();
        if (!config) return;

        await this.guard(async () => {
            if (config.recurringEnabled) {
                await this.resolveUnconfirmedCharges(now, config);
                await this.stopFailedRenewals(now);
                await this.chargeDueSubscriptions(now, config);
            }
            await this.sendReminders(now, config);
        });
    }

    async recoverOnce(now = new Date()): Promise<void> {
        const config = getPaymentsConfig();
        if (!config) return;

        await this.guard(async () => {
            // OpStateExt knows nothing of test payments.
            if (!config.testMode) await this.settleMissedNotices(now, config);
            await this.payments.resendTeamLetters(now);
        });
        // On its own: trouble above must not hold up a receipt.
        await this.guard(() => this.finalReceipts.run(now, config));
    }

    private async guard(work: () => Promise<void>): Promise<void> {
        try {
            await work();
        } catch (error) {
            this.logger.event(
                "payment.scheduler_failed",
                { reason: error instanceof Error ? error.name : "unknown" },
                "error",
            );
        }
    }

    /**
     * First payments still pending after ten minutes: when Robokassa says one
     * is paid, its notification was lost and the order is settled now. Any
     * other answer changes nothing, because the client may still pay or the
     * notification may still come. When Robokassa could not be asked, one
     * warning a run says so: a client who has paid may be waiting.
     *
     * An order is asked about again once its age has grown by half, but at
     * least every 6 hours, up to 3 days: about 20 questions in all. Only the
     * newest unpaid orders of an account count; those of deleted accounts
     * belong to nobody and all count. Noting the time before asking keeps two
     * runs from asking the same question. ARRAY makes the locking subquery run
     * once, so the limit really holds. The lock is on "o" alone: PostgreSQL
     * does not lock rows that a window function has numbered.
     */
    private async settleMissedNotices(
        now: Date,
        config: PaymentsConfig,
    ): Promise<void> {
        const asked = mutationRows<{ inv_id: string }>(
            await this.dataSource.query(
                `UPDATE "payment_order" SET "state_asked_at" = $1
                 WHERE "id" = ANY (ARRAY(
                     SELECT o."id" FROM "payment_order" o
                     JOIN (
                         SELECT "id", "user_id", row_number() OVER (
                             PARTITION BY "user_id"
                             ORDER BY "created_at" DESC, "inv_id" DESC
                         ) AS "place"
                         FROM "payment_order"
                         WHERE "previous_inv_id" IS NULL AND "status" = 'pending'
                           AND NOT "is_test"
                           AND "created_at" < $1::timestamptz - interval '10 minutes'
                           AND "created_at" > $1::timestamptz - interval '3 days'
                     ) recent ON recent."id" = o."id"
                     WHERE (recent."user_id" IS NULL OR recent."place" <= ${STATE_QUESTIONS_PER_ACCOUNT})
                       AND o."status" = 'pending'
                       AND (o."state_asked_at" IS NULL OR
                            $1::timestamptz - o."state_asked_at" >=
                                LEAST(($1::timestamptz - o."created_at") / 3, interval '6 hours'))
                     ORDER BY o."state_asked_at" NULLS FIRST, o."created_at"
                     LIMIT ${STATE_QUESTIONS_PER_RUN}
                     FOR UPDATE OF o SKIP LOCKED
                 ))
                 RETURNING "inv_id"`,
                [now],
            ),
        );

        const unanswered: string[] = [];
        for (const order of asked) {
            const invId = String(order.inv_id);
            const state = await this.opState(config, invId);
            if (state.kind === "unanswered") unanswered.push(state.reason);
            if (state.kind !== "paid") continue;
            try {
                const recovered = await this.payments.settleMissedNotice(
                    invId,
                    state.amounts,
                    state.paymentMethod,
                    state.stateDate,
                );
                if (recovered) {
                    this.logger.event(
                        "payment.missed_notice_recovered",
                        { invId },
                        "warn",
                    );
                }
            } catch (error) {
                this.logger.event(
                    "payment.missed_notice_failed",
                    {
                        invId,
                        reason:
                            error instanceof ResultRejectedError
                                ? error.reason
                                : error instanceof Error
                                  ? error.name
                                  : "unknown",
                    },
                    "error",
                );
            }
        }
        if (unanswered.length > 0) {
            this.logger.event(
                "payment.state_check_failed",
                {
                    orders: unanswered.length,
                    reason: [...new Set(unanswered)].join(", "),
                },
                "warn",
            );
        }
    }

    /**
     * A child charge without a notification for most of a day: Robokassa's
     * OpStateExt tells whether it was paid (the month is added now), refused
     * (a failed attempt) or is still unknown (it stays pending, which keeps
     * the next charge for that account on hold).
     */
    async resolveUnconfirmedCharges(
        now: Date,
        config: PaymentsConfig,
    ): Promise<void> {
        const pending: Array<{ inv_id: string; user_id: number | null }> =
            await this.dataSource.query(
                `SELECT "inv_id", "user_id" FROM "payment_order"
                 WHERE "previous_inv_id" IS NOT NULL AND "status" = 'pending'
                   AND "is_test" = $2::boolean
                   AND "created_at" < $1::timestamptz - interval '23 hours'
                 ORDER BY "created_at"
                 LIMIT ${CHARGES_PER_RUN}`,
                [now, config.testMode],
            );

        for (const order of pending) {
            const invId = String(order.inv_id);
            const state = await this.opState(config, invId);
            if (state.kind === "paid") {
                await this.payments
                    .settleConfirmedCharge(invId, state.paymentMethod)
                    .catch((error: unknown) =>
                        this.logger.event(
                            "payment.recurring_settle_failed",
                            {
                                invId,
                                reason:
                                    error instanceof Error
                                        ? error.message
                                        : "unknown",
                            },
                            "error",
                        ),
                    );
            } else if (state.kind === "refused") {
                await this.failCharge(now, invId, order.user_id);
            } else {
                this.logger.event(
                    "payment.recurring_state_unknown",
                    { invId, userId: order.user_id },
                    "warn",
                );
            }
        }
    }

    async stopFailedRenewals(now: Date): Promise<void> {
        const result: unknown = await this.dataSource.query(
            `UPDATE "subscription" s
             SET "auto_renew" = false, "updated_at" = $1
             FROM "user" u
             WHERE u."id" = s."user_id" AND s."auto_renew"
               AND s."failed_charges" >= $2
             RETURNING s."user_id", s."active_until", u."email", u."name"`,
            [now, MAX_FAILED_CHARGES],
        );
        const origin = getRuntimeConfig().publicOrigin;
        for (const row of mutationRows<UserLetterRow>(result)) {
            this.logger.event("payment.auto_renew_stopped", {
                userId: row.user_id,
            });
            await this.send(
                renewalFailedEmail({
                    to: row.email,
                    name: row.name,
                    activeUntil: new Date(row.active_until),
                    link: `${origin}/pricing`,
                }),
                "renewal_failed",
                row.user_id,
            );
        }
    }

    /** Subscriptions ending within a day, at most one attempt a day each. */
    async chargeDueSubscriptions(
        now: Date,
        config: PaymentsConfig,
    ): Promise<void> {
        const due: Array<{
            user_id: number;
            recurring_parent_inv_id: string;
            email: string;
        }> = await this.dataSource.query(
            `SELECT s."user_id", s."recurring_parent_inv_id", u."email"
             FROM "subscription" s
             JOIN "user" u ON u."id" = s."user_id"
             WHERE s."auto_renew" AND s."recurring_parent_inv_id" IS NOT NULL
               AND s."is_test" = $3::boolean
               AND s."failed_charges" < $2
               AND s."active_until" < $1::timestamptz + interval '24 hours'
               AND s."active_until" > $1::timestamptz - interval '${CHARGE_GRACE}'
               AND (s."last_charge_at" IS NULL OR s."last_charge_at" < $1::timestamptz - interval '23 hours')
               AND NOT EXISTS (
                   SELECT 1 FROM "payment_order" o
                   WHERE o."user_id" = s."user_id"
                     AND o."previous_inv_id" IS NOT NULL
                     AND o."status" = 'pending'
               )
             ORDER BY s."active_until"
             LIMIT ${CHARGES_PER_RUN}`,
            [now, MAX_FAILED_CHARGES, config.testMode],
        );

        for (const subscription of due) {
            await this.chargeOne(now, config, subscription);
        }
    }

    async sendReminders(now: Date, config: PaymentsConfig): Promise<void> {
        const result: unknown = await this.dataSource.query(
            `UPDATE "subscription" s
             SET "reminder_sent_for" = s."active_until", "updated_at" = $1
             FROM "user" u
             WHERE u."id" = s."user_id"
               AND (NOT s."auto_renew" OR NOT $2::boolean)
               AND (NOT s."is_test" OR $3::boolean)
               AND s."active_until" > $1
               AND s."active_until" <= $1::timestamptz + interval '3 days'
               AND s."reminder_sent_for" IS DISTINCT FROM s."active_until"
             RETURNING s."user_id", s."active_until", u."email", u."name"`,
            [now, config.recurringEnabled, config.testMode],
        );
        const origin = getRuntimeConfig().publicOrigin;
        for (const row of mutationRows<UserLetterRow>(result)) {
            const sent = await this.send(
                subscriptionReminderEmail({
                    to: row.email,
                    name: row.name,
                    activeUntil: new Date(row.active_until),
                    link: `${origin}/pricing`,
                }),
                "subscription_reminder",
                row.user_id,
            );
            if (sent) continue;
            // The next run tries again, unless the end date has moved since.
            try {
                await this.dataSource.query(
                    `UPDATE "subscription" SET "reminder_sent_for" = NULL, "updated_at" = $2
                     WHERE "user_id" = $1 AND "reminder_sent_for" = "active_until"`,
                    [row.user_id, now],
                );
            } catch (error) {
                // This client gets no reminder; the others still do.
                this.logger.event(
                    "payment.reminder_release_failed",
                    {
                        userId: row.user_id,
                        reason: error instanceof Error ? error.name : "unknown",
                    },
                    "error",
                );
            }
        }
    }

    private async chargeOne(
        now: Date,
        config: PaymentsConfig,
        subscription: {
            user_id: number;
            recurring_parent_inv_id: string;
            email: string;
        },
    ): Promise<void> {
        const userId = subscription.user_id;
        const claimed = mutationRows<{ user_id: number }>(
            await this.dataSource.query(
                `UPDATE "subscription" SET "last_charge_at" = $2, "updated_at" = $2
                 WHERE "user_id" = $1 AND "auto_renew"
                   AND ("last_charge_at" IS NULL OR "last_charge_at" < $2::timestamptz - interval '23 hours')
                 RETURNING "user_id"`,
                [userId, now],
            ),
        );
        if (claimed.length === 0) return;

        const product = PAYMENT_PRODUCTS.subscription_month;
        const previousInvId = String(subscription.recurring_parent_inv_id);
        const orders: Array<{ inv_id: string }> = await this.dataSource.query(
            `INSERT INTO "payment_order"
                ("user_id", "user_email", "product", "amount_kopecks", "is_test", "recurring_parent", "previous_inv_id", "receipt_method")
             VALUES ($1, $2, $3, $4, $5, false, $6, $7)
             RETURNING "inv_id"`,
            [
                userId,
                subscription.email,
                product.id,
                product.amountKopecks,
                config.testMode,
                previousInvId,
                config.receipt ? product.receiptMethod : null,
            ],
        );
        const invId = String(orders[0].inv_id);

        const body = buildRecurringForm({
            algorithm: config.hash,
            merchantLogin: config.merchantLogin,
            password1: config.password1,
            kopecks: product.amountKopecks,
            invoiceId: invId,
            previousInvoiceId: previousInvId,
            description: product.description,
            receiptJson: buildReceipt(config.receipt, {
                name: product.description,
                kopecks: product.amountKopecks,
                method: product.receiptMethod,
            }),
            shp: { [SHP_PRODUCT]: product.id },
        });

        let outcome: "accepted" | "refused" | "unknown";
        let status = 0;
        try {
            const response = await this.getTransport(config).postForm(
                ROBOKASSA_RECURRING_PATH,
                body,
            );
            status = response.status;
            // "OK{InvoiceID}" only means the charge was created.
            outcome =
                response.status === 200 && response.body.trim() === `OK${invId}`
                    ? "accepted"
                    : "refused";
        } catch (error) {
            // A dropped connection or a timeout may come after Robokassa got
            // the request: the order stays pending until OpStateExt knows.
            outcome = NOT_SENT_CODES.has(
                (error as NodeJS.ErrnoException | undefined)?.code ?? "",
            )
                ? "refused"
                : "unknown";
        }

        if (outcome === "accepted") {
            this.logger.event("payment.recurring_requested", { invId, userId });
            return;
        }
        if (outcome === "unknown") {
            this.logger.event(
                "payment.recurring_unconfirmed",
                { invId, userId },
                "warn",
            );
            return;
        }

        await this.failCharge(now, invId, userId);
        this.logger.event(
            "payment.recurring_refused",
            { invId, userId, status },
            "warn",
        );
    }

    /** One failed attempt: the order and the account's failure count. */
    private async failCharge(
        now: Date,
        invId: string,
        userId: number | null,
    ): Promise<void> {
        const failed = mutationRows<{ inv_id: string }>(
            await this.dataSource.query(
                `UPDATE "payment_order" SET "status" = 'failed'
                 WHERE "inv_id" = $1 AND "status" = 'pending'
                 RETURNING "inv_id"`,
                [invId],
            ),
        );
        if (failed.length === 0 || userId === null) return;
        await this.dataSource.query(
            `UPDATE "subscription"
             SET "failed_charges" = "failed_charges" + 1, "updated_at" = $2
             WHERE "user_id" = $1`,
            [userId, now],
        );
    }

    /** Robokassa's own record of an invoice; any trouble reads as unanswered. */
    private async opState(
        config: PaymentsConfig,
        invId: string,
    ): Promise<OpState> {
        try {
            const response = await this.getTransport(config).postForm(
                ROBOKASSA_OP_STATE_PATH,
                buildOpStateForm({
                    algorithm: config.hash,
                    merchantLogin: config.merchantLogin,
                    password2: config.password2,
                    invoiceId: invId,
                }),
            );
            return response.status === 200
                ? parseOpState(response.body)
                : { kind: "unanswered", reason: `HTTP ${response.status}` };
        } catch (error) {
            return {
                kind: "unanswered",
                reason:
                    (error as NodeJS.ErrnoException | undefined)?.code ??
                    (error instanceof Error ? error.name : "unknown"),
            };
        }
    }

    private getTransport(config: PaymentsConfig): RobokassaTransport {
        if (!this.transport) {
            this.transport = new RelayRobokassaTransport(
                config.relayHost,
                config.relayPort,
            );
        }
        return this.transport;
    }

    /** False when the mail server did not take the letter. */
    private async send(
        message: MailMessage,
        kind: string,
        userId: number,
    ): Promise<boolean> {
        try {
            await this.mail.send(message);
        } catch (error) {
            this.logger.event(
                "payment.mail_failed",
                { kind, ...mailErrorDetails(error) },
                "error",
            );
            return false;
        }
        this.logger.event("payment.mail_sent", { kind, userId });
        return true;
    }
}
