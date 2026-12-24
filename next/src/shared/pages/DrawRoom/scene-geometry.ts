import type { DrawingProjectScene } from "./project-file";

/**
 * The part of a drawing that the free plan keeps locked: walls, openings,
 * radiators and the wall thickness. Furniture, room names and the brief stay
 * free. The server mirrors this exact rule in nest/src/payments/scene-geometry.ts
 * to refuse a saved project with someone's own walls; change both together.
 */
export interface SceneGeometry {
    segments: unknown[];
    doors: unknown[];
    windows: unknown[];
    radiators: unknown[];
    wallThickness: number;
}

/** A scene saved before the constructive editor is a 50 mm draft. */
const LEGACY_WALL_THICKNESS_MM = 50;

type GeometrySource = Partial<
    Pick<DrawingProjectScene, "segments" | "doors" | "windows" | "radiators" | "wallThickness">
>;

/**
 * The editor binds old openings to their building when a drawing opens; that
 * link is bookkeeping, not a change of the room, so it does not count.
 */
const withoutHost = (item: unknown): unknown => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const { drawingHostId: _host, ...rest } = item as Record<string, unknown>;
    return rest;
};

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const sceneGeometry = (scene: GeometrySource | null | undefined): SceneGeometry => ({
    segments: list(scene?.segments),
    doors: list(scene?.doors).map(withoutHost),
    windows: list(scene?.windows).map(withoutHost),
    radiators: list(scene?.radiators).map(withoutHost),
    wallThickness:
        typeof scene?.wallThickness === "number" && Number.isFinite(scene.wallThickness)
            ? scene.wallThickness
            : LEGACY_WALL_THICKNESS_MM,
});

/** JSON with object keys sorted at every level; arrays keep their order. */
export const canonicalJson = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    if (value && typeof value === "object") {
        const entries = Object.entries(value as Record<string, unknown>)
            .filter(([, item]) => item !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        return `{${entries
            .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
            .join(",")}}`;
    }
    return JSON.stringify(value) ?? "null";
};

export const sameGeometry = (
    a: GeometrySource | null | undefined,
    b: GeometrySource | null | undefined,
): boolean => canonicalJson(sceneGeometry(a)) === canonicalJson(sceneGeometry(b));
