import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SAMPLE_ROOM_SCENE } from "./sample-room";
import { canonicalJson, sameGeometry, sceneGeometry } from "./scene-geometry";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe("locked scene geometry", () => {
    it("takes walls, openings, radiators and wall thickness only", () => {
        expect(Object.keys(sceneGeometry(SAMPLE_ROOM_SCENE)).sort()).toEqual([
            "doors",
            "radiators",
            "segments",
            "wallThickness",
            "windows",
        ]);
    });

    it("lets furniture, room names and the brief change freely", () => {
        const next = {
            ...clone(SAMPLE_ROOM_SCENE),
            furniture: [{ id: "sofa-1" }],
            regions: { version: 1 as const, items: [] },
            brief: { adults: 2 },
        };
        expect(sameGeometry(next as never, SAMPLE_ROOM_SCENE)).toBe(true);
    });

    it("ignores key order and the editor's link of an opening to its building", () => {
        const next = clone(SAMPLE_ROOM_SCENE);
        next.doors = next.doors.map(({ drawingHostId: _host, ...door }) => {
            const reordered = Object.fromEntries(Object.entries(door).reverse());
            return reordered as unknown as (typeof next.doors)[number];
        });
        expect(sameGeometry(next, SAMPLE_ROOM_SCENE)).toBe(true);
    });

    it("treats a missing radiator list as empty and a missing thickness as a 50 mm draft", () => {
        const base = { segments: [], doors: [], windows: [] };
        expect(sameGeometry(base, { ...base, radiators: [], wallThickness: 50 })).toBe(true);
        expect(sameGeometry(base, { ...base, wallThickness: 100 })).toBe(false);
        expect(sameGeometry(null, base)).toBe(true);
    });

    it.each([
        ["a moved wall", (s: typeof SAMPLE_ROOM_SCENE) => (s.segments[0].start.x += 10)],
        ["a moved door", (s: typeof SAMPLE_ROOM_SCENE) => (s.doors[0].offset += 100)],
        ["a removed window", (s: typeof SAMPLE_ROOM_SCENE) => s.windows.pop()],
        ["a resized radiator", (s: typeof SAMPLE_ROOM_SCENE) => (s.radiators![0].width += 50)],
        ["another wall thickness", (s: typeof SAMPLE_ROOM_SCENE) => (s.wallThickness = 200)],
        [
            "an extra wall",
            (s: typeof SAMPLE_ROOM_SCENE) =>
                s.segments.push({ id: "wall-5", start: { x: 0, y: 0 }, end: { x: 0, y: 100 } }),
        ],
    ])("notices %s", (_label, change) => {
        const next = clone(SAMPLE_ROOM_SCENE);
        change(next);
        expect(sameGeometry(next, SAMPLE_ROOM_SCENE)).toBe(false);
    });

    it("gives the server's canonical form for the sample room", () => {
        // The same digest is pinned in nest/src/payments/scene-geometry.spec.ts,
        // so a rule changed on one side only fails one of the two suites.
        const digest = createHash("sha256")
            .update(canonicalJson(sceneGeometry(SAMPLE_ROOM_SCENE)))
            .digest("hex");
        expect(digest).toBe("1fd3663b6323dcc7e9ec9764f5aca08ae8b28ac11f203c95587729f499e6e59f");
    });

    it("writes canonical JSON with sorted keys at every level", () => {
        expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: undefined, x: 0 }], c: "т" } })).toBe(
            '{"a":{"c":"т","d":[2,{"x":0,"z":1}]},"b":1}',
        );
    });
});
