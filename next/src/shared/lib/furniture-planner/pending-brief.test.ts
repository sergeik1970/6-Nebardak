import { afterEach, describe, expect, it } from "vitest";
import {
    DRAW_ROOM_EDITOR_SESSION_STORAGE_KEY,
    activateProjectScope,
    type KeyValueStorage,
} from "@/shared/lib/project-scope/storage";
import {
    BRIEF_DRAFT_STORAGE_KEY,
    PENDING_BRIEF_STORAGE_KEY,
    clearBriefDraft,
    peekPendingBrief,
    readSavedDrawingBrief,
    restoreBriefDraft,
    saveBriefDraft,
    savePendingBrief,
    takePendingBrief,
} from "./pending-brief";

const memoryStorage = (): KeyValueStorage & { values: Map<string, string> } => {
    const values = new Map<string, string>();
    return {
        values,
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => void values.set(key, value),
        removeItem: (key) => void values.delete(key),
    };
};

/** A private-mode store: reading works, writing throws. */
const refusingStorage = (): KeyValueStorage => ({
    getItem: () => null,
    setItem: () => {
        throw new Error("QuotaExceededError");
    },
    removeItem: () => undefined,
});

const PROJECT = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";

describe("pending brief", () => {
    afterEach(() => activateProjectScope(null));

    it("hands the answers to the planner once, through the project's store", () => {
        const project = memoryStorage();
        const session = memoryStorage();
        const stores = { project, session, projectId: PROJECT };

        expect(savePendingBrief({ version: 1, adults: 3, tv: "none" }, stores)).toBe("project");
        expect(project.values.has(PENDING_BRIEF_STORAGE_KEY)).toBe(true);
        expect(session.values.size).toBe(0);

        expect(peekPendingBrief(stores)).toEqual({ version: 1, adults: 3, tv: "none" });
        expect(takePendingBrief(stores)).toEqual({ version: 1, adults: 3, tv: "none" });
        // Taken means gone: a reload of the planner does not furnish twice.
        expect(takePendingBrief(stores)).toBeNull();
        expect(project.values.size).toBe(0);
    });

    it("uses the active project scope by default", () => {
        const project = memoryStorage();
        activateProjectScope(PROJECT, project);

        expect(savePendingBrief({ version: 1, desks: 2 }, { session: null })).toBe("project");
        expect(takePendingBrief({ session: null })).toEqual({ version: 1, desks: 2 });
    });

    it("falls back to this tab's sessionStorage when the browser refuses localStorage", () => {
        const session = memoryStorage();
        const stores = { project: refusingStorage(), session, projectId: null };

        expect(savePendingBrief({ version: 1, babies: 1 }, stores)).toBe("session");
        expect(takePendingBrief(stores)).toEqual({ version: 1, babies: 1 });
        expect(session.values.size).toBe(0);
    });

    it("keeps the answers in memory when no store works at all", () => {
        const stores = { project: null, session: refusingStorage(), projectId: null };

        expect(savePendingBrief({ version: 1, children: 2 }, stores)).toBe("memory");
        expect(peekPendingBrief(stores)).toEqual({ version: 1, children: 2 });
        expect(takePendingBrief(stores)).toEqual({ version: 1, children: 2 });
        expect(takePendingBrief(stores)).toBeNull();
    });

    it("leaves one copy only, so an older answer never wins", () => {
        const project = memoryStorage();
        const session = memoryStorage();
        savePendingBrief({ version: 1, adults: 1 }, { project: null, session, projectId: null });
        savePendingBrief({ version: 1, adults: 4 }, { project, session, projectId: null });

        expect(session.values.size).toBe(0);
        expect(takePendingBrief({ project, session, projectId: null })).toEqual({
            version: 1,
            adults: 4,
        });
    });

    it("ignores answers meant for another project and damaged records", () => {
        const session = memoryStorage();
        savePendingBrief({ version: 1, adults: 2 }, { project: null, session, projectId: PROJECT });

        expect(peekPendingBrief({ project: null, session, projectId: null })).toBeNull();

        const project = memoryStorage();
        project.setItem(PENDING_BRIEF_STORAGE_KEY, "{oops");
        expect(peekPendingBrief({ project, session: null, projectId: null })).toBeNull();
        project.setItem(
            PENDING_BRIEF_STORAGE_KEY,
            JSON.stringify({ version: 1, projectId: null, brief: { version: 2 } }),
        );
        expect(takePendingBrief({ project, session: null, projectId: null })).toBeNull();
    });

    it("normalises what it saves, like a brief read back from a project", () => {
        const project = memoryStorage();
        const stores = { project, session: null, projectId: null };
        savePendingBrief({ version: 1, adults: 40, armchairs: -1 }, stores);

        expect(takePendingBrief(stores)).toEqual({ version: 1, adults: 8, armchairs: 0 });
    });

    it("reads the last answers and whether a plan is drawn from the planner's scene", () => {
        const project = memoryStorage();
        expect(readSavedDrawingBrief(project)).toEqual({ brief: null, hasPlan: false });

        project.setItem(
            DRAW_ROOM_EDITOR_SESSION_STORAGE_KEY,
            JSON.stringify({ segments: [{ id: "w1" }], brief: { version: 1, adults: 3 } }),
        );
        expect(readSavedDrawingBrief(project)).toEqual({
            brief: { version: 1, adults: 3 },
            hasPlan: true,
        });

        project.setItem(DRAW_ROOM_EDITOR_SESSION_STORAGE_KEY, "not json");
        expect(readSavedDrawingBrief(project)).toEqual({ brief: null, hasPlan: false });
        expect(readSavedDrawingBrief(null)).toEqual({ brief: null, hasPlan: false });
    });
});

describe("answers typed on the test page", () => {
    afterEach(() => {
        clearBriefDraft({ session: null });
        activateProjectScope(null);
    });

    it("come back after the page reopens in the same project", () => {
        const session = memoryStorage();
        const stores = { session, projectId: PROJECT };
        const base = { version: 1 as const, adults: 2 };

        expect(restoreBriefDraft(base, stores)).toBeNull();
        saveBriefDraft({ version: 1, adults: 3, desks: 1 }, base, stores);

        expect(session.values.has(BRIEF_DRAFT_STORAGE_KEY)).toBe(true);
        expect(restoreBriefDraft(base, stores)).toEqual({ version: 1, adults: 3, desks: 1 });
        // Sent: nothing typed is waiting any more.
        clearBriefDraft(stores);
        expect(restoreBriefDraft(base, stores)).toBeNull();
    });

    it("follow a guest who signs in mid-test into the project made from their work", () => {
        const session = memoryStorage();
        saveBriefDraft({ version: 1, babies: 1 }, null, { session, projectId: null });

        // The guest import reopens the page inside the new project.
        expect(restoreBriefDraft(null, { session, projectId: PROJECT })).toEqual({
            version: 1,
            babies: 1,
        });
        // The guest's answers carried over with the plan are the same base.
        saveBriefDraft(
            { version: 1, desks: 2 },
            { version: 1, adults: 1 },
            {
                session,
                projectId: null,
            },
        );
        expect(
            restoreBriefDraft({ version: 1, adults: 1 }, { session, projectId: PROJECT }),
        ).toEqual({ version: 1, desks: 2 });
    });

    it("give way to answers saved since, and to another project's", () => {
        const session = memoryStorage();
        saveBriefDraft(
            { version: 1, adults: 3 },
            { version: 1, adults: 2 },
            {
                session,
                projectId: PROJECT,
            },
        );

        // The planner saved other answers after these were typed.
        expect(
            restoreBriefDraft({ version: 1, adults: 4 }, { session, projectId: PROJECT }),
        ).toBeNull();
        expect(
            restoreBriefDraft({ version: 1, adults: 2 }, { session, projectId: null }),
        ).toBeNull();
        expect(
            restoreBriefDraft(
                { version: 1, adults: 2 },
                { session, projectId: "7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f" },
            ),
        ).toBeNull();

        session.setItem(BRIEF_DRAFT_STORAGE_KEY, "{oops");
        expect(restoreBriefDraft(null, { session, projectId: PROJECT })).toBeNull();
    });

    it("stay in memory when the browser refuses sessionStorage", () => {
        const stores = { session: refusingStorage(), projectId: null };
        saveBriefDraft({ version: 1, tv: "none" }, null, stores);

        expect(restoreBriefDraft(null, stores)).toEqual({ version: 1, tv: "none" });
        expect(restoreBriefDraft(null, { session: null, projectId: PROJECT })).toEqual({
            version: 1,
            tv: "none",
        });
    });

    it("are kept apart from the guest's and the projects' stores", () => {
        const project = memoryStorage();
        activateProjectScope(PROJECT, project);
        const session = memoryStorage();

        saveBriefDraft({ version: 1, adults: 1 }, null, { session });

        expect(project.values.size).toBe(0);
        expect(JSON.parse(session.values.get(BRIEF_DRAFT_STORAGE_KEY)!)).toMatchObject({
            projectId: PROJECT,
        });
    });
});
