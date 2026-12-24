import {
    Column,
    CreateDateColumn,
    Entity,
    JoinColumn,
    OneToOne,
    PrimaryColumn,
    UpdateDateColumn,
} from "typeorm";
import { User } from "../User/user.entity";

/**
 * «Своя комната»: one row per account. Access lasts until `active_until`;
 * cancelling keeps it until then. The row goes with the account.
 * Mirrors migrations/1797000000000-CreatePayments.ts and
 * migrations/1800000000000-AddSubscriptionCancelledAt.ts.
 */
@Entity({ name: "subscription" })
export class Subscription {
    @PrimaryColumn({ name: "user_id", type: "integer" })
    userId: number;

    @OneToOne(() => User, { onDelete: "CASCADE" })
    @JoinColumn({ name: "user_id" })
    user: User;

    @Column({ name: "active_until", type: "timestamptz" })
    activeUntil: Date;

    @Column({ name: "auto_renew", type: "boolean", default: false })
    autoRenew: boolean;

    /** Cancelled by the client; cleared when they pay again themselves. */
    @Column({ name: "cancelled_at", type: "timestamptz", nullable: true })
    cancelledAt: Date | null;

    /** The paid Recurring=true order every child charge refers to. */
    @Column({ name: "recurring_parent_inv_id", type: "bigint", nullable: true })
    recurringParentInvId: string | null;

    /** The last automatic charge attempt. */
    @Column({ name: "last_charge_at", type: "timestamptz", nullable: true })
    lastChargeAt: Date | null;

    @Column({ name: "failed_charges", type: "integer", default: 0 })
    failedCharges: number;

    /** The `active_until` the expiry reminder was sent for. */
    @Column({ name: "reminder_sent_for", type: "timestamptz", nullable: true })
    reminderSentFor: Date | null;

    /**
     * Bought with Robokassa's test method (no money moved). Such a month only
     * counts while the shop is still in test mode.
     */
    @Column({ name: "is_test", type: "boolean", default: false })
    isTest: boolean;

    @CreateDateColumn({ name: "created_at", type: "timestamptz" })
    createdAt: Date;

    @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
    updatedAt: Date;
}
