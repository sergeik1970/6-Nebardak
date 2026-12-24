import {
    Check,
    Column,
    CreateDateColumn,
    Entity,
    JoinColumn,
    ManyToOne,
    OneToOne,
    PrimaryGeneratedColumn,
} from "typeorm";
import { User } from "../User/user.entity";
import { PaymentOrder } from "../PaymentOrder/payment-order.entity";

export const PRICE_SEGMENTS = ["economy", "middle", "premium"] as const;
export type PriceSegment = (typeof PRICE_SEGMENTS)[number];

/**
 * The client's brief for a paid professional refinement: one per order.
 * Mirrors migrations/1797000000000-CreatePayments.ts and
 * migrations/1798000000000-AddPaymentFollowUps.ts.
 */
@Entity({ name: "designer_request" })
@Check(
    "CHK_designer_request_segment",
    `"price_segment" IN ('economy', 'middle', 'premium')`,
)
@Check(
    "CHK_designer_request_comment",
    `"comment" IS NULL OR char_length("comment") <= 2000`,
)
export class DesignerRequest {
    @PrimaryGeneratedColumn("uuid")
    id: string;

    @OneToOne(() => PaymentOrder, { nullable: false, onDelete: "CASCADE" })
    @JoinColumn({ name: "order_id" })
    order: PaymentOrder;

    @ManyToOne(() => User, { nullable: true, onDelete: "SET NULL" })
    @JoinColumn({ name: "user_id" })
    user: User | null;

    @Column({ name: "price_segment", type: "varchar", length: 16 })
    priceSegment: PriceSegment;

    @Column({ name: "contact_name", type: "varchar", length: 120 })
    contactName: string;

    @Column({ type: "varchar", length: 120 })
    contact: string;

    @Column({
        name: "contact_time",
        type: "varchar",
        length: 120,
        nullable: true,
    })
    contactTime: string | null;

    @Column({ type: "text", nullable: true })
    comment: string | null;

    @Column({ name: "project_id", type: "uuid", nullable: true })
    projectId: string | null;

    @CreateDateColumn({ name: "created_at", type: "timestamptz" })
    createdAt: Date;

    /** The team's letter with this brief went out. */
    @Column({ name: "team_notified_at", type: "timestamptz", nullable: true })
    teamNotifiedAt: Date | null;
}
