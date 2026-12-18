import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/services/apiClient";
import type { ProjectDetail } from "@/services/projectsService";
import { saveProjectDraft } from "@/shared/lib/furniture-planner/project-draft";
import { readProjectDocument, writeProjectDocument } from "@/shared/lib/project-scope/document";
import {
    createNamespacedStorage,
    projectStorageNamespace,
    type KeyValueStorage,
} from "@/shared/lib/project-scope/storage";
import {
    MemoryStorage,
    createFixtureDraft,
    fixtureDrawing,
} from "@/shared/lib/project-scope/test-fixtures";
import { SYNC_META_KEY, hashProjectDocument } from "./ProjectSync";

const UNCHANGED = "3f0c2a52-9a43-4c2b-8f3e-2b1d7c9e4a10";
const REFUSED = "7b1d9e40-2c5a-4f3e-9a1b-6d8c0e2f4a11";
const LANDED = "0a2b4c6d-8e0f-4a1b-9c2d-3e4f5a6b7c8d";
const CLEARED = "9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f";

/** localStorage with `key()` and `length`, which the registry walks. */
class BrowserStorage extends MemoryStorage {
    get length() {
        return this.values.size;
    }

    key(index: number) {
        return Array.from(this.values.keys())[index] ?? null;
    }
}

const serverDocument = () => ({ ...createFixtureDraft(), version: 5, drawing: fixtureDrawing });

/** A project cached in sync with the account, as a page left it. */
const cacheProject = (local: BrowserStorage, projectId: string, dirty = true) => {
    const scoped = createNamespacedStorage(local, projectStorageNamespace(projectId));
    writeProjectDocument(scoped, serverDocument());
    const document = readProjectDocument(scoped);
    if (document.status !== "success") throw new Error("fixture document is invalid");
    scoped.setItem(
        SYNC_META_KEY,
        JSON.stringify({ revision: 3, syncedHash: hashProjectDocument(document.value), dirty }),
    );
    return scoped;
};

const editStyle = (scoped: KeyValueStorage, label: string) => {
    const draft = createFixtureDraft();
    saveProjectDraft(
        {
            ...draft,
            questionnaire: {
                ...draft.questionnaire,
                meta: { styleKey: "loft", styleLabel: label },
            },
        },
        { storage: scoped },
    );
};

const localDocument = (scoped: KeyValueStorage) => {
    const document = readProjectDocument(scoped);
    if (document.status !== "success") throw new Error("local document is invalid");
    return document.value;
};

const detail = (projectId: string, revision: number, document: unknown): ProjectDetail => ({
    id: projectId,
    name: "Гостиная",
    summary: {},
    documentVersion: 5,
    revision,
    createdAt: "2026-10-20T10:00:00Z",
    updatedAt: "2026-10-20T10:00:00Z",
    document: document as Record<string, unknown>,
});

describe("projectsWithUnsavedChanges", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    it("names only projects whose edits the account does not hold", async () => {
        const local = new BrowserStorage();
        vi.stubGlobal("window", { localStorage: local });
        // Marked dirty by a page that re-wrote the same content: nothing to lose.
        cacheProject(local, UNCHANGED);
        // An edit the expired session refused to save.
        const refused = cacheProject(local, REFUSED);
        editStyle(refused, "Лофт");
        // An edit whose save went out as the tab closed and landed unheard.
        const landed = cacheProject(local, LANDED);
        editStyle(landed, "Сканди");
        // Another tab's save cleared the shared flag over this tab's unsent edit.
        const cleared = cacheProject(local, CLEARED, false);
        editStyle(cleared, "Бохо");
        local.setItem("stylefinder:project-draft:v4", "{}");

        const api = {
            get: vi.fn(async (projectId: string) => {
                if (projectId === REFUSED) throw new ApiError(401, "Сессия закончилась");
                if (projectId === LANDED) return detail(projectId, 4, localDocument(landed));
                return detail(projectId, 4, serverDocument());
            }),
        };
        const { projectsWithUnsavedChanges } = await import("./registry");

        expect((await projectsWithUnsavedChanges(api)).sort()).toEqual([CLEARED, REFUSED].sort());
        // The unchanged project needs no question to the account.
        expect(api.get).not.toHaveBeenCalledWith(UNCHANGED);
        // What landed is remembered as synced, as opening the project would.
        expect(JSON.parse(landed.getItem(SYNC_META_KEY)!)).toMatchObject({
            revision: 4,
            dirty: false,
            syncedHash: hashProjectDocument(localDocument(landed)),
        });
    });

    it("finds nothing without storage", async () => {
        vi.stubGlobal("window", undefined);
        const { projectsWithUnsavedChanges } = await import("./registry");
        expect(await projectsWithUnsavedChanges({ get: vi.fn() })).toEqual([]);
    });
});
