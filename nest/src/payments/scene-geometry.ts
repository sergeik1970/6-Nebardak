/**
 * The part of a planner drawing that the free plan keeps locked: walls,
 * openings, radiators and the wall thickness. Furniture, room names and the
 * brief stay free.
 *
 * This mirrors next/src/shared/pages/DrawRoom/scene-geometry.ts exactly: the
 * browser locks the same fields the server checks on a saved project, so the
 * field list and the normalisation must change in both files together.
 */
import * as sampleRoom from "./sample-room.json";

export interface SceneGeometry {
    segments: unknown[];
    doors: unknown[];
    windows: unknown[];
    radiators: unknown[];
    wallThickness: number;
}

/** A scene saved before the constructive editor is a 50 mm draft. */
const LEGACY_WALL_THICKNESS_MM = 50;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The editor binds old openings to their building when a drawing opens; that
 * link is bookkeeping, not a change of the room, so it does not count.
 */
const withoutHost = (item: unknown): unknown => {
    if (!isPlainObject(item)) return item;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { drawingHostId: _host, ...rest } = item;
    return rest;
};

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Reads the locked fields of a drawing; anything else counts as an empty sheet. */
export const sceneGeometry = (scene: unknown): SceneGeometry => {
    const source = isPlainObject(scene) ? scene : {};
    const thickness = source.wallThickness;
    return {
        segments: list(source.segments),
        doors: list(source.doors).map(withoutHost),
        windows: list(source.windows).map(withoutHost),
        radiators: list(source.radiators).map(withoutHost),
        wallThickness:
            typeof thickness === "number" && Number.isFinite(thickness)
                ? thickness
                : LEGACY_WALL_THICKNESS_MM,
    };
};

/** JSON with object keys sorted at every level; arrays keep their order. */
export const canonicalJson = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    if (isPlainObject(value)) {
        const entries = Object.entries(value)
            .filter(([, item]) => item !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        return `{${entries
            .map(
                ([key, item]) =>
                    `${JSON.stringify(key)}:${canonicalJson(item)}`,
            )
            .join(",")}}`;
    }
    return JSON.stringify(value) ?? "null";
};

export const sameGeometry = (a: unknown, b: unknown): boolean =>
    canonicalJson(sceneGeometry(a)) === canonicalJson(sceneGeometry(b));

/**
 * The free sample room every visitor may furnish (a byte-identical copy of
 * next/src/shared/pages/DrawRoom/sample-room.json).
 */
export const SAMPLE_ROOM_SCENE: unknown = sampleRoom;

/** True when the drawing keeps the sample room's walls and openings. */
export const isSampleRoomGeometry = (scene: unknown): boolean =>
    sameGeometry(scene, SAMPLE_ROOM_SCENE);
