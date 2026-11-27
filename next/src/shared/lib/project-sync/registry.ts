import { projectsService, type ProjectsApi } from "@/services/projectsService";
import { normalizeProjectDocument, readProjectDocument } from "@/shared/lib/project-scope/document";
import {
    PROJECT_STORAGE_PREFIX,
    createNamespacedStorage,
    getGuestStorage,
    parseProjectId,
    projectStorageNamespace,
    type KeyValueStorage,
} from "@/shared/lib/project-scope/storage";
import { ProjectSync, SYNC_META_KEY, hashProjectDocument, type BroadcastLike } from "./ProjectSync";

/**
 * One engine per open project, kept across the steps of the flow so moving
 * from the questionnaire to the planner neither reloads the project nor races
 * a save that is still in flight.
 */
let current: ProjectSync | null = null;
let windowListenersInstalled = false;

const createBroadcast = (): BroadcastLike | null =>
    typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("stylefinder-projects");

const installWindowListeners = () => {
    if (windowListenersInstalled || typeof window === "undefined") return;
    windowListenersInstalled = true;
    window.addEventListener("online", () => current?.retryNow());
    // `pagehide` fires on reload, tab close and bfcache; keepalive lets the
    // last save finish after the page is gone.
    window.addEventListener("pagehide", () => void current?.flush({ keepalive: true }));
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") void current?.flush({ keepalive: true });
    });
};

/** Returns the engine for `projectId`, closing the previous project's engine. */
export const getProjectSync = (projectId: string): ProjectSync | null => {
    if (current?.projectId === projectId) return current;
    const base = getGuestStorage();
    if (!base) return null;

    const previous = current;
    current = new ProjectSync({
        projectId,
        base: createNamespacedStorage(base, projectStorageNamespace(projectId)),
        api: projectsService,
        broadcast: createBroadcast(),
        online: () => (typeof navigator === "undefined" ? true : navigator.onLine),
    });
    if (previous) void previous.flush().finally(() => previous.dispose());
    installWindowListeners();
    return current;
};

export const getCurrentProjectSync = (): ProjectSync | null => current;

/** Saves whatever is pending before the session ends. */
export const flushProjectSync = async (): Promise<void> => {
    await current?.flush().catch(() => undefined);
};

const removeKeys = (prefix: string): void => {
    const storage = typeof window === "undefined" ? null : window.localStorage;
    if (!storage) return;
    try {
        const keys: string[] = [];
        for (let index = 0; index < storage.length; index += 1) {
            const key = storage.key(index);
            if (key?.startsWith(prefix)) keys.push(key);
        }
        keys.forEach((key) => storage.removeItem(key));
    } catch {
        // Blocked storage has nothing cached to remove.
    }
};

/** Drops the local copy of a project that was deleted from the account. */
export const forgetProjectCache = (projectId: string): void => {
    if (current?.projectId === projectId) {
        current.dispose();
        current = null;
    }
    removeKeys(projectStorageNamespace(projectId));
};

interface LocalChange {
    projectId: string;
    scoped: KeyValueStorage;
    hash: string;
}

/**
 * Cached projects whose local content differs from what this device last
 * synced. The content decides, not the shared `dirty` flag: pages set it on
 * every write, even of the same state, and another tab's save can clear it
 * while this tab's edits are still unsent.
 */
const locallyChangedProjects = (): LocalChange[] => {
    const storage = typeof window === "undefined" ? null : window.localStorage;
    const base = getGuestStorage();
    if (!storage || !base) return [];
    const suffix = `:${SYNC_META_KEY}`;
    const changed: LocalChange[] = [];
    try {
        for (let index = 0; index < storage.length; index += 1) {
            const key = storage.key(index);
            if (!key?.startsWith(PROJECT_STORAGE_PREFIX) || !key.endsWith(suffix)) continue;
            const projectId = parseProjectId(
                key.slice(PROJECT_STORAGE_PREFIX.length, key.length - suffix.length),
            );
            if (!projectId) continue;
            const scoped = createNamespacedStorage(base, projectStorageNamespace(projectId));
            const meta = JSON.parse(scoped.getItem(SYNC_META_KEY) ?? "null") as {
                syncedHash?: unknown;
            } | null;
            const local = readProjectDocument(scoped);
            if (!meta || local.status !== "success") continue;
            const hash = hashProjectDocument(local.value);
            if (hash !== meta.syncedHash) changed.push({ projectId, scoped, hash });
        }
    } catch {
        // Blocked or corrupt storage: nothing readable to warn about.
    }
    return changed;
};

/**
 * Projects whose edits on this device never reached the account: the save was
 * refused (expired session, conflict) or could not be sent (offline). Their
 * local copy is the only one, so forgetting it loses the work. A save sent as
 * a tab closed may have landed unheard, so the account is asked before warning.
 */
export const projectsWithUnsavedChanges = async (
    api: Pick<ProjectsApi, "get"> = projectsService,
): Promise<string[]> => {
    const unsaved: string[] = [];
    for (const change of locallyChangedProjects()) {
        try {
            const server = await api.get(change.projectId);
            const remote = normalizeProjectDocument(server.document);
            if (remote.status === "success" && hashProjectDocument(remote.value) === change.hash) {
                // It landed: record that, as opening the project would.
                change.scoped.setItem(
                    SYNC_META_KEY,
                    JSON.stringify({
                        revision: server.revision,
                        syncedHash: change.hash,
                        dirty: false,
                    }),
                );
                continue;
            }
        } catch {
            // Unreachable, signed out or deleted: the local copy may be the only one.
        }
        unsaved.push(change.projectId);
    }
    return unsaved;
};

/**
 * Forgets every cached project on this device — on sign-out, so the next
 * person at a shared computer cannot open them from the local copy.
 */
export const purgeProjectCaches = (): void => {
    current?.dispose();
    current = null;
    removeKeys(PROJECT_STORAGE_PREFIX);
};
