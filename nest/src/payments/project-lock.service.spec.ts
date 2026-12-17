import { HttpException } from "@nestjs/common";
import { DataSource } from "typeorm";
import {
    ProjectGeometryLock,
    SUBSCRIPTION_REQUIRED_MESSAGE,
} from "./project-lock.service";
import { SAMPLE_ROOM_SCENE } from "./scene-geometry";
import { SubscriptionLookup } from "./subscription-lookup.service";

type Scene = Record<string, any>;

const PROJECT_ID = "3f0c2a52-9a43-4c2b-8f3e-2b1d7c9e4a10";
const sample = (): Scene => JSON.parse(JSON.stringify(SAMPLE_ROOM_SCENE));
const ownRoom = (): Scene => {
    const scene = sample();
    scene.segments[0].end.x += 600;
    return scene;
};
const documentWith = (drawing?: Scene) => ({
    version: 5,
    ...(drawing ? { drawing } : {}),
});

function makeLock(options: {
    storedDrawing?: Scene | null;
    storedRoom?: Scene | null;
    projectExists?: boolean;
    activeUntil?: Date | null;
}) {
    const query = jest.fn<Promise<unknown>, [string, unknown[]?]>(
        async (sql) => {
            if (sql.includes(`FROM "project"`)) {
                return options.projectExists === false
                    ? []
                    : [
                          {
                              drawing: options.storedDrawing ?? null,
                              room: options.storedRoom ?? null,
                          },
                      ];
            }
            if (sql.includes(`FROM "subscription"`)) {
                return options.activeUntil
                    ? [{ active_until: options.activeUntil }]
                    : [];
            }
            throw new Error(`unexpected query: ${sql}`);
        },
    );
    const dataSource = { query } as unknown as DataSource;
    const lock = new ProjectGeometryLock(
        dataSource,
        new SubscriptionLookup(dataSource),
    );
    return { lock, query };
}

async function refusal(promise: Promise<void>): Promise<HttpException> {
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HttpException);
    return error as HttpException;
}

describe("ProjectGeometryLock", () => {
    const original = process.env.PAYMENTS_ENABLED;

    beforeEach(() => {
        process.env.PAYMENTS_ENABLED = "true";
    });

    afterAll(() => {
        if (original === undefined) delete process.env.PAYMENTS_ENABLED;
        else process.env.PAYMENTS_ENABLED = original;
    });

    it("accepts any drawing while payments are off, without a query", async () => {
        process.env.PAYMENTS_ENABLED = "false";
        const { lock, query } = makeLock({});

        await expect(
            lock.assertCanSave(7, PROJECT_ID, documentWith(ownRoom())),
        ).resolves.toBeUndefined();
        expect(query).not.toHaveBeenCalled();
    });

    it("accepts the furnished sample room and a document without walls", async () => {
        const { lock, query } = makeLock({});
        const furnished = { ...sample(), furniture: [{ id: "sofa-1" }] };

        await lock.assertCanSave(7, null, documentWith(furnished));
        await lock.assertCanSave(7, PROJECT_ID, documentWith(furnished));
        await lock.assertCanSave(7, null, documentWith());
        await lock.assertCanSave(7, null, { version: 4 });
        expect(query).not.toHaveBeenCalled();
    });

    it("keeps an own room saved earlier, furnished but with the same walls", async () => {
        const stored = ownRoom();
        const { lock } = makeLock({ storedDrawing: stored });
        const furnished = {
            ...ownRoom(),
            furniture: [{ id: "bed-1" }],
            regions: { version: 1, items: [] },
        };

        await expect(
            lock.assertCanSave(7, PROJECT_ID, documentWith(furnished)),
        ).resolves.toBeUndefined();
    });

    it("refuses a changed own room without a subscription with 402", async () => {
        const stored = ownRoom();
        const changed = ownRoom();
        changed.wallThickness = 250;
        const { lock, query } = makeLock({ storedDrawing: stored });

        const error = await refusal(
            lock.assertCanSave(7, PROJECT_ID, documentWith(changed)),
        );

        expect(error.getStatus()).toBe(402);
        expect(error.getResponse()).toEqual({
            statusCode: 402,
            code: "subscription-required",
            message: SUBSCRIPTION_REQUIRED_MESSAGE,
        });
        // The stored project is read only within the owner's scope.
        expect(query.mock.calls[0][1]).toEqual([PROJECT_ID, 7]);
    });

    it("refuses a new project with an own room without a subscription", async () => {
        const { lock } = makeLock({});

        const error = await refusal(
            lock.assertCanSave(7, null, documentWith(ownRoom())),
        );

        expect(error.getStatus()).toBe(402);
    });

    it("refuses drawing walls into a project that had none", async () => {
        const { lock } = makeLock({ storedDrawing: null });

        await refusal(
            lock.assertCanSave(7, PROJECT_ID, documentWith(ownRoom())),
        );
    });

    it("lets a subscriber save any room", async () => {
        const { lock } = makeLock({
            storedDrawing: sample(),
            activeUntil: new Date(Date.now() + 86_400_000),
        });

        await expect(
            lock.assertCanSave(7, PROJECT_ID, documentWith(ownRoom())),
        ).resolves.toBeUndefined();
        await expect(
            lock.assertCanSave(7, null, documentWith(ownRoom())),
        ).resolves.toBeUndefined();
    });

    it("treats an expired subscription as none", async () => {
        const { lock } = makeLock({
            storedDrawing: sample(),
            activeUntil: new Date(Date.now() - 1_000),
        });

        await refusal(
            lock.assertCanSave(7, PROJECT_ID, documentWith(ownRoom())),
        );
    });

    describe("the legacy planner section's room", () => {
        const legacyRoom = (width = 4200): Scene => ({
            id: "room-1",
            points: [
                { x: 0, y: 0 },
                { x: width, y: 0 },
                { x: width, y: 3600 },
                { x: 0, y: 3600 },
            ],
            doors: [],
            windows: [],
        });
        const withPlannerRoom = (room: Scene, drawing?: Scene) => ({
            ...documentWith(drawing),
            planner: { room },
        });

        it("refuses a planner room the project did not have", async () => {
            const { lock } = makeLock({ storedDrawing: sample() });

            const error = await refusal(
                lock.assertCanSave(
                    7,
                    PROJECT_ID,
                    withPlannerRoom(legacyRoom(), sample()),
                ),
            );
            expect(error.getStatus()).toBe(402);
        });

        it("refuses a changed planner room and keeps an unchanged one", async () => {
            const { lock } = makeLock({ storedRoom: legacyRoom() });

            await expect(
                lock.assertCanSave(
                    7,
                    PROJECT_ID,
                    withPlannerRoom(legacyRoom()),
                ),
            ).resolves.toBeUndefined();
            await refusal(
                lock.assertCanSave(
                    7,
                    PROJECT_ID,
                    withPlannerRoom(legacyRoom(9000)),
                ),
            );
        });

        it("refuses a new project that brings its own planner room", async () => {
            const { lock } = makeLock({});

            await refusal(
                lock.assertCanSave(7, null, withPlannerRoom(legacyRoom())),
            );
        });
    });

    it("imports a guest draft drawn before payments, room included", async () => {
        const { lock, query } = makeLock({});

        await expect(
            lock.assertCanSave(7, null, documentWith(ownRoom()), {
                guestImport: true,
            }),
        ).resolves.toBeUndefined();
        expect(query).not.toHaveBeenCalled();
    });

    it("leaves a missing project to the save's own 404", async () => {
        const { lock } = makeLock({ projectExists: false });

        await expect(
            lock.assertCanSave(7, PROJECT_ID, documentWith(ownRoom())),
        ).resolves.toBeUndefined();
    });
});
