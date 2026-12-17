import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { isPaymentsEnabled } from "../config/payments.config";
import {
    canonicalJson,
    isSampleRoomGeometry,
    sameGeometry,
    sceneGeometry,
} from "./scene-geometry";
import { SubscriptionLookup } from "./subscription-lookup.service";

export const SUBSCRIPTION_REQUIRED_MESSAGE =
    "Своя комната доступна по подписке";

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/** The room editor's scene inside a project document, if any. */
export const documentDrawing = (document: unknown): unknown =>
    isPlainObject(document) ? document.drawing : undefined;

/**
 * The legacy planner section's own room. The planner opens it as a drawing
 * when there is none, so it is as locked as the drawing's walls.
 */
export const documentPlannerRoom = (document: unknown): unknown =>
    isPlainObject(document) && isPlainObject(document.planner)
        ? document.planner.room ?? undefined
        : undefined;

/** No walls, openings or radiators: nothing a subscription would unlock. */
const isEmptyGeometry = (scene: unknown): boolean => {
    const geometry = sceneGeometry(scene);
    return (
        geometry.segments.length === 0 &&
        geometry.doors.length === 0 &&
        geometry.windows.length === 0 &&
        geometry.radiators.length === 0
    );
};

/**
 * The server half of the free plan's lock. Without an active subscription a
 * saved drawing may keep only the free sample room or the walls the project
 * already had (an own room drawn before payments stays, but locked).
 * Furniture, room names and the brief are always free.
 */
@Injectable()
export class ProjectGeometryLock {
    constructor(
        private readonly dataSource: DataSource,
        private readonly subscriptions: SubscriptionLookup,
    ) {}

    /**
     * `projectId` is null for a new project. `guestImport` marks a new
     * project that carries this browser's guest draft into the account: a
     * room drawn there before payments is kept (and locked from then on),
     * like a saved project's.
     */
    async assertCanSave(
        ownerId: number,
        projectId: string | null,
        document: unknown,
        options: { guestImport?: boolean } = {},
    ): Promise<void> {
        if (!isPaymentsEnabled()) return;

        const drawing = documentDrawing(document);
        const plannerRoom = documentPlannerRoom(document);
        const drawingFree =
            isEmptyGeometry(drawing) || isSampleRoomGeometry(drawing);
        if (drawingFree && plannerRoom === undefined) return;
        if (!projectId && options.guestImport) return;

        if (projectId) {
            const rows: Array<{ drawing: unknown; room: unknown }> =
                await this.dataSource.query(
                    `SELECT "document"->'drawing' AS "drawing",
                            "document"->'planner'->'room' AS "room"
                     FROM "project"
                     WHERE "id" = $1 AND "owner_user_id" = $2`,
                    [projectId, ownerId],
                );
            // A missing project is the save's own 404, not a paywall.
            if (rows.length === 0) return;
            const keepsDrawing =
                drawingFree ||
                sameGeometry(drawing, rows[0].drawing ?? undefined);
            const keepsRoom =
                plannerRoom === undefined ||
                canonicalJson(plannerRoom) ===
                    canonicalJson(rows[0].room ?? undefined);
            if (keepsDrawing && keepsRoom) return;
        }

        if (await this.subscriptions.isActive(ownerId)) return;

        throw new HttpException(
            {
                statusCode: HttpStatus.PAYMENT_REQUIRED,
                code: "subscription-required",
                message: SUBSCRIPTION_REQUIRED_MESSAGE,
            },
            HttpStatus.PAYMENT_REQUIRED,
        );
    }
}
