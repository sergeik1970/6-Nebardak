import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { getPaymentsConfig, PaymentsConfig } from "../config/payments.config";
import { getRuntimeConfig } from "../config/runtime.config";
import { PaymentOrderStatus } from "../entities/PaymentOrder/payment-order.entity";
import { User } from "../entities/User/user.entity";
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

/** Why a ResultURL notification was refused; logged, never echoed. */
export type ResultRejection =
    | "malformed"
    | "bad-signature"
    | "unknown-order"
    | "amount-mismatch"
    | "product-mismatch"
    | "mode-mismatch";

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
    "status", "is_test", "recurring_parent", "previous_inv_id", "project_id"`;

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
                ("user_id", "user_email", "product", "amount_kopecks", "is_test", "recurring_parent", "project_id")
             VALUES ($1, $2, $3, $4, $5, $6,
                (SELECT p."id" FROM "project" p WHERE p."id" = $7::uuid AND p."owner_user_id" = $1))
             RETURNING "inv_id"`,
            [
                user.id,
                user.email,
                product.id,
                product.amountKopecks,
                config.testMode,
                recurringParent,
                dto.projectId ?? null,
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
                name: product.title,
                kopecks: product.amountKopecks,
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

    /** Marks an order paid once and grants what it bought. */
    private async settle(
        invId: string,
        config: PaymentsConfig,
        paymentMethod: string | null,
        check: (order: OrderRow) => void,
    ): Promise<void> {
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
            // had given up on as failed becomes paid once it arrives.
            await manager.query(
                `UPDATE "payment_order"
                 SET "status" = 'paid', "paid_at" = now(), "payment_method" = $2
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
            return;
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
        const rows: Array<{ active_until: Date; auto_renew: boolean }> =
            await this.dataSource.query(
                `SELECT "active_until", "auto_renew" FROM "subscription"
                 WHERE "user_id" = $1 AND (NOT "is_test" OR $2::boolean)`,
                [userId, config.testMode],
            );
        const until = rows[0] ? new Date(rows[0].active_until) : null;
        const active = until !== null && until.getTime() > now.getTime();
        return {
            active,
            activeUntil: until ? until.toISOString() : null,
            autoRenew: active && Boolean(rows[0]?.auto_renew),
            recurringAvailable: config.recurringEnabled,
        };
    }

    /** Access stays until `active_until`; only future charges stop. */
    async cancelAutoRenew(userId: number): Promise<void> {
        this.config();
        await this.dataSource.query(
            `UPDATE "subscription" SET "auto_renew" = false, "updated_at" = now()
             WHERE "user_id" = $1`,
            [userId],
        );
        this.logger.event("payment.auto_renew_cancelled", { userId });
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
             ON CONFLICT ("order_id") DO NOTHING
             RETURNING "project_id"`,
            [
                invId,
                user.id,
                dto.priceSegment,
                dto.contactName,
                dto.contact,
                dto.contactTime ?? null,
                dto.comment ?? null,
                dto.projectId ?? null,
            ],
        );
        const inserted = mutationRows<{ project_id: string | null }>(result);
        if (inserted.length === 0) {
            const existing: Array<{ id: string }> = await this.dataSource.query(
                `SELECT r."id" FROM "designer_request" r
                 JOIN "payment_order" o ON o."id" = r."order_id"
                 WHERE o."inv_id" = $1 AND o."user_id" = $2`,
                [invId, user.id],
            );
            if (existing.length > 0) {
                throw new ConflictException(
                    "Анкета по этому заказу уже отправлена",
                );
            }
            throw new NotFoundException("Оплаченный заказ не найден");
        }

        this.logger.event("payment.designer_request", {
            invId,
            userId: user.id,
        });
        if (config.notifyEmail) {
            await this.send(
                designerRequestTeamEmail({
                    to: config.notifyEmail,
                    invId,
                    clientEmail: user.email,
                    priceSegment: dto.priceSegment,
                    contactName: dto.contactName,
                    contact: dto.contact,
                    contactTime: dto.contactTime ?? null,
                    comment: dto.comment ?? null,
                    projectId: inserted[0].project_id,
                }),
                "designer_request_team",
                invId,
            );
        }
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
                if (config.notifyEmail) {
                    await this.send(
                        designerOrderTeamEmail({
                            to: config.notifyEmail,
                            invId: order.inv_id,
                            amountRub: order.amount_kopecks / 100,
                            clientEmail: order.user_email,
                            projectId: order.project_id,
                            isTest: order.is_test,
                        }),
                        "designer_order_team",
                        order.inv_id,
                    );
                }
                if (user) {
                    await this.send(
                        designerOrderClientEmail({
                            to: user.email,
                            name: user.name,
                            invId: order.inv_id,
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
                {
                    invId: order.inv_id,
                    reason: error instanceof Error ? error.name : "unknown",
                },
                "error",
            );
        }
    }

    private async send(
        message: MailMessage,
        kind: string,
        invId: string,
    ): Promise<void> {
        try {
            await this.mail.send(message);
        } catch (error) {
            this.logger.event(
                "payment.mail_failed",
                {
                    kind,
                    invId,
                    reason: error instanceof Error ? error.name : "unknown",
                },
                "error",
            );
        }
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
