import {
    Check,
    Column,
    CreateDateColumn,
    Entity,
    Generated,
    Index,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    Unique,
} from "typeorm";
import { User } from "../User/user.entity";
import { PaymentProductId, ReceiptMethod } from "../../payments/products";

export const PAYMENT_ORDER_STATUSES = [
    "pending",
    "paid",
    "failed",
    "cancelled",
] as const;
export type PaymentOrderStatus = (typeof PAYMENT_ORDER_STATUSES)[number];

/**
 * The second receipt of a prepaid order:
 * - waiting: the work is handed over, the receipt is to be sent;
 * - unknown: sent, or being sent, without an answer: it may exist;
 * - sent: Robokassa took it and is registering it;
 * - done: registered; refused: Robokassa will not register it.
 */
export const FINAL_RECEIPT_STATUSES = [
    "waiting",
    "unknown",
    "sent",
    "done",
    "refused",
] as const;
export type FinalReceiptStatus = (typeof FINAL_RECEIPT_STATUSES)[number];

/**
 * One Robokassa invoice. An accounting record: the API never deletes it, and
 * it outlives the account (the buyer's email is kept as a snapshot).
 * Mirrors migrations/1797000000000-CreatePayments.ts,
 * migrations/1798000000000-AddPaymentFollowUps.ts and
 * migrations/1799000000000-AddFinalReceipts.ts.
 */
@Entity({ name: "payment_order" })
@Check(
    "CHK_payment_order_product",
    `"product" IN ('subscription_month', 'designer_service')`,
)
@Check("CHK_payment_order_amount", `"amount_kopecks" > 0`)
@Check(
    "CHK_payment_order_status",
    `"status" IN ('pending', 'paid', 'failed', 'cancelled')`,
)
@Check(
    "CHK_payment_order_receipt_method",
    `"receipt_method" IN ('full_payment', 'full_prepayment')`,
)
@Check(
    "CHK_payment_order_final_receipt",
    `"final_receipt_status" IN ('waiting', 'unknown', 'sent', 'done', 'refused')`,
)
@Unique("UQ_payment_order_final_receipt", ["finalReceiptId"])
@Index("IDX_payment_order_user", ["user"])
@Index("IDX_payment_order_previous_inv", ["previousInvId"])
export class PaymentOrder {
    @PrimaryGeneratedColumn("uuid")
    id: string;

    /** Robokassa's InvId, from payment_order_inv_id_seq (starts at 1000). */
    @Column({ name: "inv_id", type: "bigint", unique: true })
    @Generated("increment")
    invId: string;

    @ManyToOne(() => User, { nullable: true, onDelete: "SET NULL" })
    @JoinColumn({ name: "user_id" })
    user: User | null;

    @Column({ name: "user_email", type: "varchar", length: 254 })
    userEmail: string;

    @Column({ type: "varchar", length: 32 })
    product: PaymentProductId;

    @Column({ name: "amount_kopecks", type: "integer" })
    amountKopecks: number;

    @Column({ type: "varchar", length: 16, default: "pending" })
    status: PaymentOrderStatus;

    @Column({ name: "is_test", type: "boolean", default: false })
    isTest: boolean;

    /** The first subscription payment, sent with Recurring=true. */
    @Column({ name: "recurring_parent", type: "boolean", default: false })
    recurringParent: boolean;

    /** Set on a child charge: the paid parent's InvId. */
    @Column({ name: "previous_inv_id", type: "bigint", nullable: true })
    previousInvId: string | null;

    /** Informational only; the project may be deleted later. */
    @Column({ name: "project_id", type: "uuid", nullable: true })
    projectId: string | null;

    @Column({
        name: "payment_method",
        type: "varchar",
        length: 64,
        nullable: true,
    })
    paymentMethod: string | null;

    @CreateDateColumn({ name: "created_at", type: "timestamptz" })
    createdAt: Date;

    @Column({ name: "paid_at", type: "timestamptz", nullable: true })
    paidAt: Date | null;

    /** The team's letter about a paid refinement went out. */
    @Column({ name: "team_notified_at", type: "timestamptz", nullable: true })
    teamNotifiedAt: Date | null;

    /** When Robokassa was last asked about a first payment without a notification. */
    @Column({ name: "state_asked_at", type: "timestamptz", nullable: true })
    stateAskedAt: Date | null;

    /**
     * infra/orders.sh ended this month after a refund. The order itself stays
     * paid: it is an accounting record.
     */
    @Column({ name: "access_closed_at", type: "timestamptz", nullable: true })
    accessClosedAt: Date | null;

    /** What the receipt sent with the payment says; null when none was sent. */
    @Column({
        name: "receipt_method",
        type: "varchar",
        length: 16,
        nullable: true,
    })
    receiptMethod: ReceiptMethod | null;

    /** infra/orders.sh: the result of a refinement went to the client. */
    @Column({ name: "completed_at", type: "timestamptz", nullable: true })
    completedAt: Date | null;

    /** The second receipt's number, from payment_order_inv_id_seq as well. */
    @Column({ name: "final_receipt_id", type: "bigint", nullable: true })
    finalReceiptId: string | null;

    @Column({
        name: "final_receipt_status",
        type: "varchar",
        length: 16,
        nullable: true,
    })
    finalReceiptStatus: FinalReceiptStatus | null;

    /** Why the second receipt is not registered: a code, never an answer. */
    @Column({
        name: "final_receipt_note",
        type: "varchar",
        length: 64,
        nullable: true,
    })
    finalReceiptNote: string | null;

    /** The last request about the second receipt. */
    @Column({
        name: "final_receipt_checked_at",
        type: "timestamptz",
        nullable: true,
    })
    finalReceiptCheckedAt: Date | null;
}
