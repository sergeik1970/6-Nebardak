import { createHash } from "node:crypto";
import {
    SAMPLE_ROOM_SCENE,
    canonicalJson,
    isSampleRoomGeometry,
    sameGeometry,
    sceneGeometry,
} from "./scene-geometry";

type Item = Record<string, any>;
type Scene = {
    segments: Item[];
    doors: Item[];
    windows: Item[];
    radiators: Item[];
    wallThickness?: number;
    [key: string]: unknown;
};

/** Also pinned in the planner's scene-geometry.test.ts. */
const SAMPLE_GEOMETRY_SHA256 =
    "1fd3663b6323dcc7e9ec9764f5aca08ae8b28ac11f203c95587729f499e6e59f";

const sample = (): Scene => JSON.parse(JSON.stringify(SAMPLE_ROOM_SCENE));

describe("locked scene geometry", () => {
    it("takes walls, openings, radiators and wall thickness only", () => {
        expect(Object.keys(sceneGeometry(sample())).sort()).toEqual([
            "doors",
            "radiators",
            "segments",
            "wallThickness",
            "windows",
        ]);
    });

    it("lets furniture, room names and the brief change freely", () => {
        const next = {
            ...sample(),
            furniture: [{ id: "sofa-1" }],
            regions: { version: 1, items: [] },
            brief: { adults: 2 },
        };

        expect(isSampleRoomGeometry(next)).toBe(true);
    });

    it("ignores key order and the editor's link of an opening to its building", () => {
        const next = sample();
        next.doors = next.doors.map((door) => {
            const rest = { ...door };
            delete rest.drawingHostId;
            return Object.fromEntries(Object.entries(rest).reverse());
        });

        expect(isSampleRoomGeometry(next)).toBe(true);
    });

    it("treats a missing radiator list as empty and a missing thickness as a 50 mm draft", () => {
        const base = { segments: [], doors: [], windows: [] };

        expect(
            sameGeometry(base, { ...base, radiators: [], wallThickness: 50 }),
        ).toBe(true);
        expect(sameGeometry(base, { ...base, wallThickness: 100 })).toBe(false);
        expect(sameGeometry(null, base)).toBe(true);
        expect(sameGeometry("not a scene", base)).toBe(true);
    });

    it.each<[string, (scene: Scene) => void]>([
        ["a moved wall", (s) => (s.segments[0].start.x += 10)],
        ["a moved door", (s) => (s.doors[0].offset += 100)],
        ["a removed window", (s) => s.windows.pop()],
        ["a resized radiator", (s) => (s.radiators[0].width += 50)],
        ["another wall thickness", (s) => (s.wallThickness = 200)],
        [
            "an extra wall",
            (s) =>
                s.segments.push({
                    id: "wall-5",
                    start: { x: 0, y: 0 },
                    end: { x: 0, y: 100 },
                }),
        ],
    ])("notices %s", (_label, change) => {
        const next = sample();
        change(next);

        expect(isSampleRoomGeometry(next)).toBe(false);
    });

    it("writes canonical JSON with sorted keys at every level", () => {
        expect(
            canonicalJson({
                b: 1,
                a: { d: [2, { z: 1, y: undefined, x: 0 }], c: "т" },
            }),
        ).toBe('{"a":{"c":"т","d":[2,{"x":0,"z":1}]},"b":1}');
    });

    it("gives the planner's canonical form for the sample room", () => {
        // The same digest is pinned in the planner's test, so a rule changed
        // on one side only fails one of the two suites.
        const digest = createHash("sha256")
            .update(canonicalJson(sceneGeometry(sample())))
            .digest("hex");

        expect(digest).toBe(SAMPLE_GEOMETRY_SHA256);
    });
});
