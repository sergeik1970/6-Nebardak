import { Inject, Injectable, Optional } from "@nestjs/common";
import { DataSource } from "typeorm";
import { PaymentsConfig } from "../config/payments.config";
import { getRuntimeConfig } from "../config/runtime.config";
import { FinalReceiptStatus } from "../entities/PaymentOrder/payment-order.entity";
import { OperationalLogger } from "../services/OperationalLogger/operational-logger.service";
import { PAYMENT_PRODUCTS, PaymentProductId } from "./products";
import {
    buildFinalReceipt,
    buildReceiptQuestion,
    parseAttachAnswer,
    parseStatusAnswer,
    ReceiptAnswer,
    ROBOFISCAL_ATTACH_PATH,
    ROBOFISCAL_STATUS_PATH,
} from "./robofiscal";
import {
    RECEIPT_TRANSPORT,
    ReceiptTransport,
    RelayReceiptTransport,
    wasNotSent,
} from "./robokassa-transport";

const RECEIPTS_PER_RUN = 20;
/** Robokassa registers a receipt within minutes. */
const ASK_AGAIN_AFTER = "30 minutes";

interface DueReceipt {
    inv_id: string;
    final_receipt_id: string;
    final_receipt_status: FinalReceiptStatus;
    user_email: string;
    product: PaymentProductId;
    amount_kopecks: number;
}

const DUE_COLUMNS = `"inv_id", "final_receipt_id", "final_receipt_status",
    "user_email", "product", "amount_kopecks"`;

/** TypeORM returns [rows, affectedCount] for UPDATE on PostgreSQL. */
function mutationRows<T>(result: unknown): T[] {
    if (Array.isArray(result) && Array.isArray(result[0]))
        return result[0] as T[];
    return Array.isArray(result) ? (result as T[]) : [];
}

/**
 * The second receipt of a prepaid order. infra/orders.sh marks the work as
 * handed over ("waiting"); this sends the receipt to Robokassa and then asks
 * until it is registered.
 *
 * A receipt must not be printed twice, so an order becomes "unknown" before
 * its request leaves, and only an answer changes that. A request that may
 * have arrived is never repeated on its own: the owner looks in Robokassa's
 * cabinet and queues it again with the same number.
 */
@Injectable()
export class FinalReceiptsService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly logger: OperationalLogger,
        @Optional()
        @Inject(RECEIPT_TRANSPORT)
        private readonly transport: ReceiptTransport = new RelayReceiptTransport(),
    ) {}

    /** Live shop only: Robokassa prints no receipts for test payments. */
    async run(now: Date, config: PaymentsConfig): Promise<void> {
        if (config.testMode) return;
        await this.sendWaiting(config);
        await this.askUnconfirmed(now, config);
    }

    private async sendWaiting(config: PaymentsConfig): Promise<void> {
        if (!config.receipt) return;
        const siteUrl = `${getRuntimeConfig().publicOrigin}/`;
        // One at a time: a stop in between leaves the others waiting.
        for (let sent = 0; sent < RECEIPTS_PER_RUN; sent += 1) {
            const [order] = mutationRows<DueReceipt>(
                await this.dataSource.query(
                    `UPDATE "payment_order"
                     SET "final_receipt_status" = 'unknown',
                         "final_receipt_note" = NULL,
                         "final_receipt_checked_at" = now()
                     WHERE "id" = (
                         SELECT "id" FROM "payment_order"
                         WHERE "final_receipt_status" = 'waiting'
                           AND NOT "is_test"
                         ORDER BY "completed_at", "inv_id"
                         LIMIT 1
                         FOR UPDATE SKIP LOCKED
                     )
                     RETURNING ${DUE_COLUMNS}`,
                ),
            );
            if (!order) return;

            const token = buildFinalReceipt({
                algorithm: config.hash,
                merchantLogin: config.merchantLogin,
                password1: config.password1,
                receiptId: String(order.final_receipt_id),
                invId: String(order.inv_id),
                siteUrl,
                email: order.user_email,
                name: PAYMENT_PRODUCTS[order.product].description,
                kopecks: order.amount_kopecks,
                config: config.receipt,
            });
            let answer: ReceiptAnswer;
            try {
                answer = parseAttachAnswer(
                    await this.transport.postToken(
                        ROBOFISCAL_ATTACH_PATH,
                        token,
                    ),
                );
            } catch (error) {
                const reason = errorCode(error);
                if (wasNotSent(error)) {
                    await this.save(order, "waiting", reason);
                    this.logger.event(
                        "payment.final_receipt_not_sent",
                        { invId: String(order.inv_id), reason },
                        "warn",
                    );
                    // The others would not get through either.
                    return;
                }
                answer = { state: "unknown", reason };
            }
            await this.settle(order, answer);
        }
    }

    /** Receipts Robokassa has taken, or may have taken, but not confirmed. */
    private async askUnconfirmed(
        now: Date,
        config: PaymentsConfig,
    ): Promise<void> {
        const orders = mutationRows<DueReceipt>(
            await this.dataSource.query(
                `UPDATE "payment_order" SET "final_receipt_checked_at" = $1
                 WHERE "id" = ANY (ARRAY(
                     SELECT "id" FROM "payment_order"
                     WHERE "final_receipt_status" IN ('unknown', 'sent')
                       AND NOT "is_test"
                       AND "final_receipt_checked_at" <=
                           $1::timestamptz - interval '${ASK_AGAIN_AFTER}'
                     ORDER BY "final_receipt_checked_at", "inv_id"
                     LIMIT ${RECEIPTS_PER_RUN}
                     FOR UPDATE SKIP LOCKED
                 ))
                 RETURNING ${DUE_COLUMNS}`,
                [now],
            ),
        );
        for (const order of orders) {
            let answer: ReceiptAnswer;
            try {
                answer = parseStatusAnswer(
                    await this.transport.postToken(
                        ROBOFISCAL_STATUS_PATH,
                        buildReceiptQuestion({
                            algorithm: config.hash,
                            merchantLogin: config.merchantLogin,
                            password1: config.password1,
                            receiptId: String(order.final_receipt_id),
                        }),
                    ),
                );
            } catch (error) {
                answer = { state: "unknown", reason: errorCode(error) };
            }
            // No news: a receipt Robokassa has taken stays taken.
            if (answer.state === "unknown") {
                await this.save(
                    order,
                    order.final_receipt_status,
                    answer.reason,
                );
                this.logger.event(
                    "payment.final_receipt_unconfirmed",
                    { invId: String(order.inv_id), reason: answer.reason },
                    "warn",
                );
                continue;
            }
            await this.settle(order, answer);
        }
    }

    private async settle(
        order: DueReceipt,
        answer: ReceiptAnswer,
    ): Promise<void> {
        const invId = String(order.inv_id);
        if (answer.state === "refused" || answer.state === "unknown") {
            await this.save(order, answer.state, answer.reason);
            this.logger.event(
                `payment.final_receipt_${answer.state}`,
                { invId, reason: answer.reason },
                answer.state === "refused" ? "error" : "warn",
            );
            return;
        }
        await this.save(order, answer.state, null);
        if (answer.state !== order.final_receipt_status) {
            this.logger.event(`payment.final_receipt_${answer.state}`, {
                invId,
            });
        }
    }

    /** Only if nobody has changed the order since it was taken. */
    private async save(
        order: DueReceipt,
        status: FinalReceiptStatus,
        note: string | null,
    ): Promise<void> {
        await this.dataSource.query(
            `UPDATE "payment_order"
             SET "final_receipt_status" = $2, "final_receipt_note" = $3
             WHERE "inv_id" = $1 AND "final_receipt_status" = $4`,
            [
                String(order.inv_id),
                status,
                note?.slice(0, 64) ?? null,
                order.final_receipt_status,
            ],
        );
    }
}

/** The code only: a message may carry an address or a part of the request. */
const errorCode = (error: unknown): string =>
    (error as NodeJS.ErrnoException | undefined)?.code ??
    (error instanceof Error ? error.name : "unknown");
