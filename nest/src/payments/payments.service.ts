import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { getPaymentsConfig, PaymentsConfig } from "../config/payments.config";
import { getRuntimeConfig } from "../config/runtime.config";
import { PriceSegment } from "../entities/DesignerRequest/designer-request.entity";
import { PaymentOrderStatus } from "../entities/PaymentOrder/payment-order.entity";
import { User } from "../entities/User/user.entity";
import { mailErrorDetails } from "../services/MailService/mail-error";
import { MailService } from "../services/MailService/mail.service";
import { MailMessage } from "../services/MailService/mail-templates";
import { OperationalLogger } from "../services/OperationalLogger/operational-logger.service";
import {
    designerOrderClientEmail,
    designerOrderTeamEmail,
    designerRequestTeamEmail,
    subscriptionPaidEmail,
} from "./payment-mails";
import { CheckoutDto, DesignerRequestDto } from "./payments.dto";
import {
    PAYMENT_PRODUCTS,
    PaymentProductId,
    PublicProduct,
    publicProducts,
    ReceiptMethod,
} from "./products";
import {
    buildPaymentUrl,
    buildReceipt,
    parseOutSum,
    pickShp,
    resultSignature,
    signaturesMatch,
} from "./robokassa";

export const SHP_PRODUCT = "Shp_product";
const INV_ID_PATTERN = /^[1-9]\d{0,17}$/;
/** Younger letters may still be on their way from the request that wrote them. */
const TEAM_LETTER_DELAY = "5 minutes";
/** After two weeks the client has long been answered some other way. */
const TEAM_LETTER_MAX_AGE = "14 days";
const TEAM_LETTERS_PER_RUN = 20;
/** How far Robokassa's clock may be behind ours. */
const CLOCK_DIFFERENCE_MS = 60 * 60_000;

/** Why a ResultURL notification was refused; logged, never echoed. */
export type ResultRejection =
    | "malformed"
    | "bad-signature"
    | "unknown-order"
    | "amount-mismatch"
    | "product-mismatch"
    | "mode-mismatch"
    | "date-mismatch";

export class ResultRejectedError extends Error {
    constructor(readonly reason: ResultRejection) {
        super(reason);
    }
}

export interface CheckoutResult {
    url: string;
    invId: number;
}

export interface OrderView {
    invId: number;
    product: PaymentProductId;
    status: PaymentOrderStatus;
    amountRub: number;
    paidAt: string | null;
    needsDesignerForm: boolean;
}

export interface SubscriptionView {
    active: boolean;
    activeUntil: string | null;
    autoRenew: boolean;
    /** The client has cancelled it; access still lasts until `activeUntil`. */
    cancelled: boolean;
    recurringAvailable: boolean;
}

interface OrderRow {
    id: string;
    inv_id: string;
    user_id: number | null;
    user_email: string;
    product: PaymentProductId;
    amount_kopecks: number;
    status: PaymentOrderStatus;
    is_test: boolean;
    recurring_parent: boolean;
    previous_inv_id: string | null;
    project_id: string | null;
    receipt_method: ReceiptMethod | null;
    created_at: Date;
}

type TeamLetter = "designer_order_team" | "designer_request_team";

interface DesignerRequestRow {
    inv_id: string;
    is_test: boolean;
    client_email: string;
    price_segment: PriceSegment;
    contact_name: string;
    contact: string;
    contact_time: string | null;
    comment: string | null;
    project_id: string | null;
}

interface PaidSubscription {
    activeUntil: Date;
    autoRenew: boolean;
}

/** TypeORM returns [rows, affectedCount] for UPDATE on PostgreSQL. */
function mutationRows<T>(result: unknown): T[] {
    if (Array.isArray(result) && Array.isArray(result[0]))
        return result[0] as T[];
    return Array.isArray(result) ? (result as T[]) : [];
}

const ORDER_COLUMNS = `"id", "inv_id", "user_id", "user_email", "product", "amount_kopecks",
    "status", "is_test", "recurring_parent", "previous_inv_id", "project_id",
    "receipt_method", "created_at"`;

/**
 * Orders, Robokassa's payment confirmation and what a payment unlocks. Only
 * a signed ResultURL notification changes an order; the browser's return to
 * the site never grants anything.
 */
@Injectable()
export class PaymentsService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly mail: MailService,
        private readonly logger: OperationalLogger,
    ) {}

    products(): PublicProduct[] {
        return publicProducts();
    }

    async checkout(user: User, dto: CheckoutDto): Promise<CheckoutResult> {
        const config = this.config();
        const product = PAYMENT_PRODUCTS[dto.product];
        const recurringParent =
            product.id === "subscription_month" && config.recurringEnabled;
        if (recurringParent && dto.recurringConsent !== true) {
            throw new BadRequestException(
                "Подтвердите согласие на ежемесячное автосписание",
            );
        }

        // A project is kept on the order only when it is the buyer's own.
        const rows: Array<{ inv_id: string }> = await this.dataSource.query(
            `INSERT INTO "payment_order"
                ("user_id", "user_email", "product", "amount_kopecks", "is_test", "recurring_parent", "project_id", "receipt_method")
             VALUES ($1, $2, $3, $4, $5, $6,
                (SELECT p."id" FROM "project" p WHERE p."id" = $7::uuid AND p."owner_user_id" = $1), $8)
             RETURNING "inv_id"`,
            [
                user.id,
                user.email,
                product.id,
                product.amountKopecks,
                config.testMode,
                recurringParent,
                dto.projectId ?? null,
                config.receipt ? product.receiptMethod : null,
            ],
        );
        const invId = String(rows[0].inv_id);

        const url = buildPaymentUrl({
            algorithm: config.hash,
            merchantLogin: config.merchantLogin,
            password1: config.password1,
            kopecks: product.amountKopecks,
            invId,
            description: product.description,
            email: user.email,
            testMode: config.testMode,
            receiptJson: buildReceipt(config.receipt, {
                name: product.description,
                kopecks: product.amountKopecks,
                method: product.receiptMethod,
            }),
            recurring: recurringParent,
            shp: { [SHP_PRODUCT]: product.id },
        });
        this.logger.event("payment.checkout", {
            invId,
            product: product.id,
            userId: user.id,
            isTest: config.testMode,
            recurring: recurringParent,
        });
        return { url, invId: Number(invId) };
    }

    /**
     * Robokassa's ResultURL. Idempotent: a repeated notification for a paid
     * order is answered OK again without granting anything twice.
     */
    async handleResult(params: Record<string, string>): Promise<string> {
        const config = this.config();
        const outSum = params.OutSum ?? "";
        const invId = params.InvId ?? "";
        const signature = params.SignatureValue ?? "";
        if (!outSum || !INV_ID_PATTERN.test(invId) || !signature) {
            throw new ResultRejectedError("malformed");
        }

        const shp = pickShp(params);
        const expected = resultSignature(config.hash, {
            outSum,
            invId,
            password2: config.password2,
            shp,
        });
        if (!signaturesMatch(expected, signature)) {
            throw new ResultRejectedError("bad-signature");
        }

        await this.settle(
            invId,
            config,
            this.paymentMethod(params),
            (order) => {
                if (parseOutSum(outSum) !== order.amount_kopecks) {
                    throw new ResultRejectedError("amount-mismatch");
                }
                if (shp[SHP_PRODUCT] !== order.product) {
                    throw new ResultRejectedError("product-mismatch");
                }
                // A test notification never pays a live order, nor the reverse.
                if (
                    order.is_test !== config.testMode ||
                    (params.IsTest === "1" && !order.is_test)
                ) {
                    throw new ResultRejectedError("mode-mismatch");
                }
            },
        );
        return invId;
    }

    /**
     * A child charge whose ResultURL never came, but which OpStateExt
     * reports as paid (Password#2-signed answer from Robokassa itself).
     */
    async settleConfirmedCharge(
        invId: string,
        paymentMethod: string | null,
    ): Promise<void> {
        const config = this.config();
        await this.settle(invId, config, paymentMethod, (order) => {
            if (
                order.previous_inv_id === null ||
                order.is_test !== config.testMode
            ) {
                throw new ResultRejectedError("mode-mismatch");
            }
        });
    }

    /**
     * A first payment whose ResultURL never came, but which OpStateExt
     * reports as paid. Live shop only: OpStateExt does not know test
     * payments. False when a notification has settled the order meanwhile.
     *
     * A database restored from a copy gives out some invoice numbers again,
     * and Robokassa then reports the old payment. One made before the order
     * is not the payment for it; without a readable date it is accepted.
     */
    async settleMissedNotice(
        invId: string,
        amounts: number[],
        paymentMethod: string | null,
        paidAt: Date | null,
    ): Promise<boolean> {
        const config = this.config();
        return this.settle(invId, config, paymentMethod, (order) => {
            if (
                order.previous_inv_id !== null ||
                order.is_test ||
                config.testMode
            ) {
                throw new ResultRejectedError("mode-mismatch");
            }
            if (
                paidAt &&
                paidAt.getTime() <
                    new Date(order.created_at).getTime() - CLOCK_DIFFERENCE_MS
            ) {
                throw new ResultRejectedError("date-mismatch");
            }
            if (!amounts.includes(order.amount_kopecks)) {
                throw new ResultRejectedError("amount-mismatch");
            }
        });
    }

    /**
     * Marks an order paid once and grants what it bought. False when it was
     * paid already.
     */
    private async settle(
        invId: string,
        config: PaymentsConfig,
        paymentMethod: string | null,
        check: (order: OrderRow) => void,
    ): Promise<boolean> {
        const paid = await this.dataSource.transaction(async (manager) => {
            const orders: OrderRow[] = await manager.query(
                `SELECT ${ORDER_COLUMNS} FROM "payment_order"
                 WHERE "inv_id" = $1 FOR UPDATE`,
                [invId],
            );
            const order = orders[0];
            if (!order) throw new ResultRejectedError("unknown-order");
            check(order);
            if (order.status === "paid") return null;

            // Robokassa's confirmation is the truth: even a child charge we
            // had given up on as failed becomes paid once it arrives. The
            // team has not heard of it yet, even if the migration marked the
            // unpaid order as notified.
            await manager.query(
                `UPDATE "payment_order"
                 SET "status" = 'paid', "paid_at" = now(), "payment_method" = $2,
                     "team_notified_at" = NULL
                 WHERE "id" = $1 AND "status" <> 'paid'`,
                [order.id, paymentMethod],
            );
            const subscription =
                order.product === "subscription_month" && order.user_id
                    ? await this.extendSubscription(manager, order, config)
                    : null;
            return { order, subscription };
        });

        if (!paid) {
            this.logger.event("payment.result_repeated", { invId });
            return false;
        }
        this.logger.event("payment.paid", {
            invId,
            product: paid.order.product,
            userId: paid.order.user_id,
            isTest: paid.order.is_test,
            child: paid.order.previous_inv_id !== null,
        });
        // Letters must not delay Robokassa's answer or undo the payment.
        void this.notifyPaid(paid.order, paid.subscription, config);
        return true;
    }

    async getOrder(userId: number, invId: string): Promise<OrderView> {
        if (!INV_ID_PATTERN.test(invId)) throw this.orderNotFound();
        const rows: Array<{
            inv_id: string;
            product: PaymentProductId;
            status: PaymentOrderStatus;
            amount_kopecks: number;
            paid_at: Date | null;
            has_request: boolean;
        }> = await this.dataSource.query(
            `SELECT o."inv_id", o."product", o."status", o."amount_kopecks", o."paid_at",
                    EXISTS (SELECT 1 FROM "designer_request" r WHERE r."order_id" = o."id") AS "has_request"
             FROM "payment_order" o
             WHERE o."inv_id" = $1 AND o."user_id" = $2`,
            [invId, userId],
        );
        const row = rows[0];
        if (!row) throw this.orderNotFound();
        return {
            invId: Number(row.inv_id),
            product: row.product,
            status: row.status,
            amountRub: row.amount_kopecks / 100,
            paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
            needsDesignerForm:
                row.product === "designer_service" &&
                row.status === "paid" &&
                !row.has_request,
        };
    }

    async getSubscription(
        userId: number,
        now = new Date(),
    ): Promise<SubscriptionView> {
        const config = this.config();
        // A month bought in test mode does not count once the shop is live.
        const rows: Array<{
            active_until: Date;
            auto_renew: boolean;
            cancelled_at: Date | null;
        }> = await this.dataSource.query(
            `SELECT "active_until", "auto_renew", "cancelled_at" FROM "subscription"
             WHERE "user_id" = $1 AND (NOT "is_test" OR $2::boolean)`,
            [userId, config.testMode],
        );
        const until = rows[0] ? new Date(rows[0].active_until) : null;
        const active = until !== null && until.getTime() > now.getTime();
        return {
            active,
            activeUntil: until ? until.toISOString() : null,
            autoRenew: active && Boolean(rows[0]?.auto_renew),
            cancelled: active && Boolean(rows[0]?.cancelled_at),
            recurringAvailable: config.recurringEnabled,
        };
    }

    /**
     * Access stays until `active_until` and no money goes back; only future
     * charges stop. The mark lasts until the client's next payment.
     */
    async cancelSubscription(userId: number): Promise<void> {
        this.config();
        await this.dataSource.query(
            `UPDATE "subscription"
             SET "auto_renew" = false,
                 "cancelled_at" = COALESCE("cancelled_at", now()),
                 "updated_at" = now()
             WHERE "user_id" = $1`,
            [userId],
        );
        this.logger.event("payment.subscription_cancelled", { userId });
    }

    /** The brief for a paid refinement: the order's owner, once. */
    async createDesignerRequest(
        user: User,
        dto: DesignerRequestDto,
    ): Promise<void> {
        const config = this.config();
        const invId = String(dto.invId);
        const result: unknown = await this.dataSource.query(
            `INSERT INTO "designer_request"
                ("order_id", "user_id", "price_segment", "contact_name", "contact", "contact_time", "comment", "project_id")
             SELECT o."id", o."user_id", $3, $4, $5, $6, $7,
                    COALESCE(
                        (SELECT p."id" FROM "project" p WHERE p."id" = $8::uuid AND p."owner_user_id" = $2),
                        o."project_id"
                    )
             FROM "payment_order" o
             WHERE o."inv_id" = $1 AND o."user_id" = $2
               AND o."product" = 'designer_service' AND o."status" = 'paid'
               AND (NOT o."is_test" OR $9::boolean)
             ON CONFLICT ("order_id") DO NOTHING
             RETURNING "id"`,
            [
                invId,
                user.id,
                dto.priceSegment,
                dto.contactName,
                dto.contact,
                dto.contactTime ?? null,
                dto.comment ?? null,
                dto.projectId ?? null,
                config.testMode,
            ],
        );
        const inserted = mutationRows<{ id: string }>(result);
        if (inserted.length === 0) {
            const orders: Array<{
                is_test: boolean;
                request_id: string | null;
            }> = await this.dataSource.query(
                `SELECT o."is_test", r."id" AS "request_id"
                 FROM "payment_order" o
                 LEFT JOIN "designer_request" r ON r."order_id" = o."id"
                 WHERE o."inv_id" = $1 AND o."user_id" = $2
                   AND o."product" = 'designer_service' AND o."status" = 'paid'`,
                [invId, user.id],
            );
            if (orders[0]?.request_id) {
                throw new ConflictException(
                    "Анкета по этому заказу уже отправлена",
                );
            }
            // No money came for a test order, so nobody works on it.
            if (orders[0]?.is_test && !config.testMode) {
                throw new ConflictException(
                    "Это тестовый заказ: денег за него не брали, поэтому анкету по нему мы не примем. Чтобы заказать доработку, оплатите её заново.",
                );
            }
            throw new NotFoundException("Оплаченный заказ не найден");
        }

        this.logger.event("payment.designer_request", {
            invId,
            userId: user.id,
        });
        await this.notifyTeam("designer_request_team", inserted[0].id, config);
    }

    /**
     * Letters to the team that did not go out when the order was paid or the
     * brief was sent, e.g. while SMTP was down.
     */
    async resendTeamLetters(now: Date): Promise<void> {
        const config = this.config();
        const missing: Array<{ kind: TeamLetter; id: string }> =
            await this.dataSource.query(
                `(SELECT 'designer_order_team' AS "kind", "id" FROM "payment_order"
                  WHERE "product" = 'designer_service' AND "status" = 'paid'
                    AND "team_notified_at" IS NULL
                    AND "paid_at" < $1::timestamptz - interval '${TEAM_LETTER_DELAY}'
                    AND "paid_at" > $1::timestamptz - interval '${TEAM_LETTER_MAX_AGE}'
                  ORDER BY "paid_at" LIMIT ${TEAM_LETTERS_PER_RUN})
                 UNION ALL
                 (SELECT 'designer_request_team' AS "kind", "id" FROM "designer_request"
                  WHERE "team_notified_at" IS NULL
                    AND "created_at" < $1::timestamptz - interval '${TEAM_LETTER_DELAY}'
                    AND "created_at" > $1::timestamptz - interval '${TEAM_LETTER_MAX_AGE}'
                  ORDER BY "created_at" LIMIT ${TEAM_LETTERS_PER_RUN})`,
                [now],
            );
        for (const letter of missing) {
            await this.notifyTeam(letter.kind, letter.id, config);
        }
    }

    /**
     * One letter to the team about a paid order or a brief, marked as sent
     * only after the mail server took it. The advisory lock keeps two runs
     * from sending the same letter at once; unlike a row lock it does not
     * hold up Robokassa's notification or the client's form meanwhile.
     */
    private async notifyTeam(
        kind: TeamLetter,
        id: string,
        config: PaymentsConfig,
    ): Promise<void> {
        const to = config.notifyEmail;
        if (!to) return;
        try {
            await this.dataSource.transaction(async (manager) => {
                const lock: Array<{ locked: boolean }> = await manager.query(
                    `SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS "locked"`,
                    [`${kind}:${id}`],
                );
                if (!lock[0]?.locked) return;
                // Read after the lock: the previous holder may have sent it.
                const letter =
                    kind === "designer_order_team"
                        ? await this.orderTeamLetter(manager, id, to)
                        : await this.requestTeamLetter(manager, id, to);
                if (!letter) return;
                if (!(await this.send(letter.message, kind, letter.invId))) {
                    return;
                }
                const table =
                    kind === "designer_order_team"
                        ? "payment_order"
                        : "designer_request";
                await manager.query(
                    `UPDATE "${table}" SET "team_notified_at" = now() WHERE "id" = $1`,
                    [id],
                );
            });
        } catch (error) {
            this.logger.event(
                "payment.notify_failed",
                { kind, ...mailErrorDetails(error) },
                "error",
            );
        }
    }

    private async orderTeamLetter(
        manager: EntityManager,
        id: string,
        to: string,
    ): Promise<{ message: MailMessage; invId: string } | null> {
        const rows: OrderRow[] = await manager.query(
            `SELECT ${ORDER_COLUMNS} FROM "payment_order" o
             WHERE o."id" = $1 AND o."team_notified_at" IS NULL`,
            [id],
        );
        const order = rows[0];
        if (!order) return null;
        const invId = String(order.inv_id);
        return {
            invId,
            message: designerOrderTeamEmail({
                to,
                invId,
                amountRub: order.amount_kopecks / 100,
                clientEmail: order.user_email,
                projectId: order.project_id,
                isTest: order.is_test,
                needsFinalReceipt:
                    !order.is_test &&
                    order.receipt_method === "full_prepayment",
            }),
        };
    }

    private async requestTeamLetter(
        manager: EntityManager,
        id: string,
        to: string,
    ): Promise<{ message: MailMessage; invId: string } | null> {
        const rows: DesignerRequestRow[] = await manager.query(
            `SELECT o."inv_id", o."is_test",
                    COALESCE(u."email", o."user_email") AS "client_email",
                    r."price_segment", r."contact_name", r."contact",
                    r."contact_time", r."comment", r."project_id"
             FROM "designer_request" r
             JOIN "payment_order" o ON o."id" = r."order_id"
             LEFT JOIN "user" u ON u."id" = r."user_id"
             WHERE r."id" = $1 AND r."team_notified_at" IS NULL`,
            [id],
        );
        const request = rows[0];
        if (!request) return null;
        const invId = String(request.inv_id);
        return {
            invId,
            message: designerRequestTeamEmail({
                to,
                invId,
                clientEmail: request.client_email,
                priceSegment: request.price_segment,
                contactName: request.contact_name,
                contact: request.contact,
                contactTime: request.contact_time,
                comment: request.comment,
                projectId: request.project_id,
                isTest: request.is_test,
            }),
        };
    }

    private async extendSubscription(
        manager: EntityManager,
        order: OrderRow,
        config: PaymentsConfig,
    ): Promise<PaidSubscription> {
        const isChild = order.previous_inv_id !== null;
        const autoRenew = isChild
            ? true
            : order.recurring_parent && config.recurringEnabled;
        const parentInvId = isChild
            ? order.previous_inv_id
            : order.recurring_parent
              ? order.inv_id
              : null;
        // A calendar month from today, or from the current end if later.
        // Test months (no money moved) and live months never add up:
        // - "fresh": a live payment over a test row, or a test payment over
        //   an expired live row, starts over from today with its own parent;
        // - "kept": a test payment over a running live month changes nothing.
        const fresh = `(s."is_test" <> $5::boolean AND (s."is_test" OR s."active_until" <= now()))`;
        const kept = `(NOT s."is_test" AND $5::boolean AND s."active_until" > now())`;
        const rows: Array<{ active_until: Date; auto_renew: boolean }> =
            await manager.query(
                `INSERT INTO "subscription" AS s
                    ("user_id", "active_until", "auto_renew", "recurring_parent_inv_id", "failed_charges", "reminder_sent_for", "is_test", "updated_at")
                 VALUES ($1, now() + interval '1 month', $2, $3, 0, NULL, $5, now())
                 ON CONFLICT ("user_id") DO UPDATE SET
                    "active_until" = CASE
                        WHEN ${kept} THEN s."active_until"
                        WHEN ${fresh} THEN now() + interval '1 month'
                        ELSE GREATEST(s."active_until", now()) + interval '1 month' END,
                    "auto_renew" = CASE
                        WHEN ${kept} OR $4::boolean THEN s."auto_renew"
                        ELSE EXCLUDED."auto_renew" END,
                    "cancelled_at" = CASE
                        WHEN ${kept} OR $4::boolean THEN s."cancelled_at"
                        ELSE NULL END,
                    "recurring_parent_inv_id" = CASE
                        WHEN ${kept} THEN s."recurring_parent_inv_id"
                        WHEN ${fresh} THEN EXCLUDED."recurring_parent_inv_id"
                        ELSE COALESCE(EXCLUDED."recurring_parent_inv_id", s."recurring_parent_inv_id") END,
                    "last_charge_at" = CASE WHEN ${fresh} THEN NULL ELSE s."last_charge_at" END,
                    "failed_charges" = CASE WHEN ${kept} THEN s."failed_charges" ELSE 0 END,
                    "reminder_sent_for" = CASE WHEN ${kept} THEN s."reminder_sent_for" ELSE NULL END,
                    "is_test" = CASE WHEN ${kept} THEN s."is_test" ELSE EXCLUDED."is_test" END,
                    "updated_at" = now()
                 RETURNING "active_until", "auto_renew"`,
                [order.user_id, autoRenew, parentInvId, isChild, order.is_test],
            );
        return {
            activeUntil: new Date(rows[0].active_until),
            autoRenew: rows[0].auto_renew,
        };
    }

    private async notifyPaid(
        order: OrderRow,
        subscription: PaidSubscription | null,
        config: PaymentsConfig,
    ): Promise<void> {
        try {
            const origin = getRuntimeConfig().publicOrigin;
            const users: Array<{ name: string; email: string }> =
                order.user_id === null
                    ? []
                    : await this.dataSource.query(
                          `SELECT "name", "email" FROM "user" WHERE "id" = $1`,
                          [order.user_id],
                      );
            const user = users[0];

            if (order.product === "designer_service") {
                await this.notifyTeam("designer_order_team", order.id, config);
                if (user) {
                    await this.send(
                        designerOrderClientEmail({
                            to: user.email,
                            name: user.name,
                            invId: order.inv_id,
                            prepaid: order.receipt_method === "full_prepayment",
                            link: `${origin}/payment/success?InvId=${order.inv_id}`,
                        }),
                        "designer_order_client",
                        order.inv_id,
                    );
                }
                return;
            }

            if (user && subscription) {
                await this.send(
                    subscriptionPaidEmail({
                        to: user.email,
                        name: user.name,
                        activeUntil: subscription.activeUntil,
                        autoRenew: subscription.autoRenew,
                        link: `${origin}/planner`,
                    }),
                    "subscription_paid",
                    order.inv_id,
                );
            }
        } catch (error) {
            this.logger.event(
                "payment.notify_failed",
                { invId: order.inv_id, ...mailErrorDetails(error) },
                "error",
            );
        }
    }

    /** False when the mail server did not take the letter. */
    private async send(
        message: MailMessage,
        kind: string,
        invId: string,
    ): Promise<boolean> {
        try {
            await this.mail.send(message);
        } catch (error) {
            this.logger.event(
                "payment.mail_failed",
                { kind, invId, ...mailErrorDetails(error) },
                "error",
            );
            return false;
        }
        this.logger.event("payment.mail_sent", { kind, invId });
        return true;
    }

    private paymentMethod(params: Record<string, string>): string | null {
        const value = (
            params.PaymentMethod ||
            params.IncCurrLabel ||
            ""
        ).trim();
        return value ? value.slice(0, 64) : null;
    }

    private config(): PaymentsConfig {
        const config = getPaymentsConfig();
        if (!config) throw new NotFoundException("Маршрут не найден");
        return config;
    }

    private orderNotFound(): NotFoundException {
        return new NotFoundException("Заказ не найден");
    }
}
