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
} from "typeorm";
import { User } from "../User/user.entity";
import { PaymentProductId } from "../../payments/products";

export const PAYMENT_ORDER_STATUSES = [
    "pending",
    "paid",
    "failed",
    "cancelled",
] as const;
export type PaymentOrderStatus = (typeof PAYMENT_ORDER_STATUSES)[number];

/**
 * One Robokassa invoice. An accounting record: the API never deletes it, and
 * it outlives the account (the buyer's email is kept as a snapshot).
 * Mirrors migrations/1797000000000-CreatePayments.ts and
 * migrations/1798000000000-AddPaymentFollowUps.ts.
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
}
