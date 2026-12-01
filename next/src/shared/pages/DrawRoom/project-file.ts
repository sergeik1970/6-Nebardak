import {
    ROOM_KINDS,
    WALL_THICKNESS_RANGE_MM,
    type DrawWallSegment,
    type DoorOpening,
    type WindowOpening,
    type RadiatorObstacle,
    type Room,
    type Rect,
} from "@/shared/lib/furniture-planner";
import { readFurniture, type DrawFurniture } from "./furniture";
import { ensureUniqueOpeningIds } from "./opening-ids";

export interface DrawingKitchen {
    signature: string;
    run: Rect;
    passage: Rect;
}

export interface DrawingProjectScene {
    kitchens?: DrawingKitchen[];
    segments: DrawWallSegment[];
    doors: DoorOpening[];
    windows: WindowOpening[];
    radiators?: RadiatorObstacle[];
    furniture?: DrawFurniture[];
    wallThickness?: Room["wallThickness"];
    regions?: Room["regions"];
}
const record = (v: unknown): v is Record<string, unknown> =>
    Boolean(v && typeof v === "object" && !Array.isArray(v));
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const point = (v: unknown) => record(v) && finite(v.x) && finite(v.y);
const rect = (v: unknown) =>
    record(v) && point(v) && finite(v.width) && v.width > 0 && finite(v.depth) && v.depth > 0;
export const validDrawingKitchens = (value: unknown): value is DrawingKitchen[] =>
    Array.isArray(value) &&
    value.every(
        (v) => record(v) && typeof v.signature === "string" && rect(v.run) && rect(v.passage),
    ) &&
    new Set(value.map((v) => v.signature)).size === value.length;

const optionalLength = (v: unknown) => v === undefined || (finite(v) && v > 0);
/** The wall card takes 50–600 mm; a file must open whatever the card could save. */
const wallThickness = (v: unknown) =>
    finite(v) && v >= WALL_THICKNESS_RANGE_MM.minimum && v <= WALL_THICKNESS_RANGE_MM.maximum;
const optionalEnum = (v: unknown, values: string[]) =>
    v === undefined || (typeof v === "string" && values.includes(v));
const unique = (items: unknown[]) => {
    const ids = items.map((v) => (record(v) ? v.id : null));
    return (
        ids.every((id) => typeof id === "string" && id.length > 0) &&
        new Set(ids).size === ids.length
    );
};
const named = (items: unknown[]) =>
    items.every((v) => record(v) && typeof v.id === "string" && v.id.length > 0);
const opening = (v: unknown) =>
    record(v) &&
    typeof v.id === "string" &&
    ["top", "right", "bottom", "left"].includes(String(v.wall)) &&
    finite(v.offset) &&
    v.offset >= 0 &&
    finite(v.width) &&
    v.width > 0 &&
    ["drawingHostId", "segmentId", "partitionId"].every(
        (key) => v[key] === undefined || typeof v[key] === "string",
    );

export function serializeDrawingProject(scene: DrawingProjectScene): string {
    return JSON.stringify({ format: "stylefinder-drawing", version: 1, scene }, null, 2);
}

/** Reject damaged files as a whole rather than silently dropping user objects. */
export function parseDrawingProject(text: string): DrawingProjectScene {
    const fail = () => {
        throw new Error("Файл чертежа повреждён или имеет неподдерживаемый формат.");
    };
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return fail();
    }
    if (
        !record(value) ||
        value.format !== "stylefinder-drawing" ||
        value.version !== 1 ||
        !record(value.scene)
    )
        return fail();
    const s = value.scene;
    if (!Array.isArray(s.segments) || !Array.isArray(s.doors) || !Array.isArray(s.windows))
        return fail();
    if (!unique(s.segments) || !named(s.doors) || !named(s.windows)) return fail();
    if (
        !s.segments.every(
            (v) =>
                record(v) &&
                point(v.start) &&
                point(v.end) &&
                (v.loadBearing === undefined || typeof v.loadBearing === "boolean") &&
                (v.thickness === undefined || wallThickness(v.thickness)),
        )
    )
        return fail();
    if (
        !s.doors.every(
            (v) =>
                opening(v) &&
                finite(v.clearanceDepth) &&
                v.clearanceDepth >= 0 &&
                optionalEnum(v.doorKind, [
                    "room",
                    "balcony",
                    "swing-double",
                    "sliding-single",
                    "sliding-double",
                ]) &&
                optionalEnum(v.hinge, ["start", "end"]) &&
                optionalEnum(v.swingDirection, ["inward", "outward"]) &&
                optionalEnum(v.slidingMount, ["inward", "outward", "pocket"]) &&
                optionalEnum(v.slidingDirection, ["start", "end"]) &&
                optionalLength(v.height),
        )
    )
        return fail();
    if (
        !s.windows.every(
            (v) =>
                opening(v) &&
                optionalEnum(v.windowKind, ["standard", "floor-to-ceiling"]) &&
                optionalLength(v.height) &&
                (v.sillHeight === undefined || (finite(v.sillHeight) && v.sillHeight >= 0)),
        )
    )
        return fail();
    if (
        s.radiators !== undefined &&
        (!Array.isArray(s.radiators) ||
            !unique(s.radiators) ||
            !s.radiators.every(
                (v) =>
                    opening(v) &&
                    finite(v.depth) &&
                    v.depth > 0 &&
                    finite(v.clearanceDepth) &&
                    v.clearanceDepth >= 0,
            ))
    )
        return fail();
    if (s.wallThickness !== undefined && !wallThickness(s.wallThickness)) return fail();
    if (
        s.regions !== undefined &&
        (!record(s.regions) ||
            s.regions.version !== 1 ||
            !Array.isArray(s.regions.items) ||
            !s.regions.items.every(
                (v) =>
                    record(v) &&
                    typeof v.signature === "string" &&
                    typeof v.name === "string" &&
                    (v.kind === undefined || ROOM_KINDS.some((item) => item.kind === v.kind)),
            ))
    )
        return fail();
    if (s.kitchens !== undefined && !validDrawingKitchens(s.kitchens)) return fail();
    const furniture = readFurniture(s.furniture);
    if (
        s.furniture !== undefined &&
        (!Array.isArray(s.furniture) || furniture.length !== s.furniture.length)
    )
        return fail();
    // A new door or window could once take a number still in use. Rename the
    // repeat instead of refusing: the cloud save and the guest import read the
    // drawing here too, and a refusal there dropped the whole plan.
    return {
        ...s,
        doors: ensureUniqueOpeningIds(s.doors as unknown as DoorOpening[], "door"),
        windows: ensureUniqueOpeningIds(s.windows as unknown as WindowOpening[], "window"),
        furniture,
    } as unknown as DrawingProjectScene;
}
