import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import {
    isPaymentsEnabled,
    isRobokassaTestMode,
} from "../config/payments.config";

/**
 * Reads how long an account's «Своя комната» lasts. Shared by the session
 * probe (so the planner knows without another request) and the saved-project
 * lock. While payments are off it answers null without touching the database.
 * A month bought in test mode counts only while the shop is in test mode.
 */
@Injectable()
export class SubscriptionLookup {
    constructor(private readonly dataSource: DataSource) {}

    async activeUntil(userId: number): Promise<Date | null> {
        if (!isPaymentsEnabled()) return null;
        const rows: Array<{ active_until: Date }> = await this.dataSource.query(
            `SELECT "active_until" FROM "subscription"
             WHERE "user_id" = $1 AND (NOT "is_test" OR $2::boolean)`,
            [userId, isRobokassaTestMode()],
        );
        return rows[0]?.active_until ? new Date(rows[0].active_until) : null;
    }

    async isActive(userId: number, now = new Date()): Promise<boolean> {
        const until = await this.activeUntil(userId);
        return until !== null && until.getTime() > now.getTime();
    }
}
