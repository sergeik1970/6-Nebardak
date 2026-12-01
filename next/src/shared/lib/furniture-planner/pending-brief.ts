import {
    DRAW_ROOM_EDITOR_SESSION_STORAGE_KEY,
    getActiveProjectId,
    getProjectStorage,
    type KeyValueStorage,
} from "@/shared/lib/project-scope/storage";
import { normalizeApartmentBrief, type ApartmentBrief } from "./apartment-brief";

/**
 * The test page's answers on their way to the planner. The page saves them
 * and opens `/planner?step=furnish`; the planner takes them once, keeps them
 * in its scene and furnishes the apartment. Not part of the project document:
 * the brief that counts is the one the planner saves with the drawing.
 */
export const PENDING_BRIEF_STORAGE_KEY = "stylefinder:pending-brief:v1";

interface PendingBriefRecord {
    version: 1;
    /** The project the answers belong to; `null` for the guest draft. */
    projectId: string | null;
    brief: ApartmentBrief;
}

/** Where the answers ended up: the project's store, this tab only, or this page load only. */
export type PendingBriefPlace = "project" | "session" | "memory";

export interface PendingBriefStores {
    /** The open project's store (`getProjectStorage()`); `null` when the browser refuses one. */
    project?: KeyValueStorage | null;
    /** This tab's `sessionStorage`, the fallback for private modes that refuse localStorage. */
    session?: KeyValueStorage | null;
    projectId?: string | null;
}

const browserSessionStorage = (): KeyValueStorage | null => {
    if (typeof window === "undefined") return null;
    try {
        return window.sessionStorage;
    } catch {
        return null;
    }
};

/**
 * The last resort when the browser refuses both stores: client-side
 * navigation keeps this module alive, so the planner still finds the answers
 * after `router.push`, though not after a reload.
 */
let inMemory: PendingBriefRecord | null = null;

const resolveStores = (stores: PendingBriefStores = {}) => ({
    project: stores.project !== undefined ? stores.project : getProjectStorage(),
    session: stores.session !== undefined ? stores.session : browserSessionStorage(),
    projectId: stores.projectId !== undefined ? stores.projectId : getActiveProjectId(),
});

const write = (
    storage: KeyValueStorage | null,
    value: string,
    key = PENDING_BRIEF_STORAGE_KEY,
): boolean => {
    if (!storage) return false;
    try {
        storage.setItem(key, value);
        return true;
    } catch {
        // Quota or a privacy mode: the next store is tried.
        return false;
    }
};

const read = (storage: KeyValueStorage | null, key = PENDING_BRIEF_STORAGE_KEY): string | null => {
    if (!storage) return null;
    try {
        return storage.getItem(key);
    } catch {
        return null;
    }
};

const remove = (storage: KeyValueStorage | null, key = PENDING_BRIEF_STORAGE_KEY) => {
    if (!storage) return;
    try {
        storage.removeItem(key);
    } catch {
        // Nothing to clean up in a store that cannot be read either.
    }
};

/** A record for this project, or null if it is damaged or belongs to another project. */
const parse = (raw: string | null, projectId: string | null): PendingBriefRecord | null => {
    if (!raw) return null;
    try {
        const value = JSON.parse(raw) as Partial<PendingBriefRecord> | null;
        if (!value || value.version !== 1 || (value.projectId ?? null) !== projectId) return null;
        const brief = normalizeApartmentBrief(value.brief);
        return brief ? { version: 1, projectId, brief } : null;
    } catch {
        return null;
    }
};

/**
 * Saves the answers for the planner: the project's store first, then this
 * tab's sessionStorage, then memory. Returns where they went.
 */
export const savePendingBrief = (
    brief: ApartmentBrief,
    stores?: PendingBriefStores,
): PendingBriefPlace => {
    const { project, session, projectId } = resolveStores(stores);
    const record: PendingBriefRecord = {
        version: 1,
        projectId,
        brief: normalizeApartmentBrief(brief) ?? { version: 1 },
    };
    const value = JSON.stringify(record);
    inMemory = null;
    // Only one copy: an older answer left in another store must not win later.
    remove(session);
    if (write(project, value)) return "project";
    remove(project);
    if (write(session, value)) return "session";
    inMemory = record;
    return "memory";
};

const find = (stores?: PendingBriefStores) => {
    const resolved = resolveStores(stores);
    const record =
        parse(read(resolved.project), resolved.projectId) ??
        parse(read(resolved.session), resolved.projectId) ??
        (inMemory && inMemory.projectId === resolved.projectId ? inMemory : null);
    return { resolved, record };
};

/** The waiting answers without taking them, e.g. to prefill the test page again. */
export const peekPendingBrief = (stores?: PendingBriefStores): ApartmentBrief | null =>
    find(stores).record?.brief ?? null;

/**
 * The waiting answers, once: every copy is removed, so a reload of the
 * planner does not furnish the apartment a second time.
 */
export const takePendingBrief = (stores?: PendingBriefStores): ApartmentBrief | null => {
    const { resolved, record } = find(stores);
    if (!record) return null;
    remove(resolved.project);
    remove(resolved.session);
    if (inMemory?.projectId === resolved.projectId) inMemory = null;
    return record.brief;
};

/**
 * Answers typed on the test page and not sent yet. They stay in this tab,
 * apart from the guest's and the projects' stores: signing in mid-test saves
 * the guest's work as a new project and opens the page again inside it, and
 * what was typed must not be lost on the way.
 */
export const BRIEF_DRAFT_STORAGE_KEY = "stylefinder:brief-draft:v1";

interface BriefDraftRecord {
    version: 1;
    /** The project the answers were typed in; `null` for the guest draft. */
    projectId: string | null;
    /** What the page opened with: once the planner saves other answers, the typed ones are out of date. */
    base: ApartmentBrief | null;
    brief: ApartmentBrief;
}

export interface BriefDraftStores {
    /** This tab's `sessionStorage`; `null` when the browser refuses it. */
    session?: KeyValueStorage | null;
    projectId?: string | null;
}

/** When the browser refuses sessionStorage: the page switch is client-side, so memory still carries it. */
let draftInMemory: BriefDraftRecord | null = null;

const resolveDraftStores = (stores: BriefDraftStores = {}) => ({
    session: stores.session !== undefined ? stores.session : browserSessionStorage(),
    projectId: stores.projectId !== undefined ? stores.projectId : getActiveProjectId(),
});

const sameBrief = (first: ApartmentBrief | null, second: ApartmentBrief | null) =>
    JSON.stringify(normalizeApartmentBrief(first) ?? null) ===
    JSON.stringify(normalizeApartmentBrief(second) ?? null);

const parseDraft = (raw: string | null): BriefDraftRecord | null => {
    if (!raw) return null;
    try {
        const value = JSON.parse(raw) as Partial<BriefDraftRecord> | null;
        const brief = normalizeApartmentBrief(value?.brief);
        if (!value || value.version !== 1 || !brief) return null;
        return {
            version: 1,
            projectId: typeof value.projectId === "string" ? value.projectId : null,
            base: normalizeApartmentBrief(value.base) ?? null,
            brief,
        };
    } catch {
        return null;
    }
};

/** Keeps what the person typed, as they type it; `base` is what the page opened with. */
export const saveBriefDraft = (
    brief: ApartmentBrief,
    base: ApartmentBrief | null,
    stores?: BriefDraftStores,
): void => {
    const { session, projectId } = resolveDraftStores(stores);
    const record: BriefDraftRecord = {
        version: 1,
        projectId,
        base: normalizeApartmentBrief(base) ?? null,
        brief: normalizeApartmentBrief(brief) ?? { version: 1 },
    };
    draftInMemory = null;
    if (write(session, JSON.stringify(record), BRIEF_DRAFT_STORAGE_KEY)) return;
    draftInMemory = record;
};

/**
 * The answers typed on this page and not sent yet, if they still apply: typed
 * in this project over the same answers it opens with now, or typed by the
 * guest whose work this project was just made from.
 */
export const restoreBriefDraft = (
    base: ApartmentBrief | null,
    stores?: BriefDraftStores,
): ApartmentBrief | null => {
    const { session, projectId } = resolveDraftStores(stores);
    const record = parseDraft(read(session, BRIEF_DRAFT_STORAGE_KEY)) ?? draftInMemory;
    if (!record) return null;
    if (record.projectId === projectId) return sameBrief(record.base, base) ? record.brief : null;
    // Signed in mid-test: the guest's work became this project, with the answers it had.
    const fromGuest =
        record.projectId === null &&
        projectId !== null &&
        (base === null || sameBrief(record.base, base));
    return fromGuest ? record.brief : null;
};

/** The answers were sent: nothing typed is waiting any more. */
export const clearBriefDraft = (stores?: BriefDraftStores): void => {
    const { session } = resolveDraftStores(stores);
    draftInMemory = null;
    remove(session, BRIEF_DRAFT_STORAGE_KEY);
};

export interface SavedDrawingBrief {
    /** The brief saved with the project's drawing: the answers given last time. */
    brief: ApartmentBrief | null;
    /** Whether the drawing has walls yet, i.e. something to furnish. */
    hasPlan: boolean;
}

/**
 * What the test page needs from the planner's saved scene, read without
 * loading the planner: the last answers and whether a plan is drawn.
 */
export const readSavedDrawingBrief = (
    storage: KeyValueStorage | null = getProjectStorage(),
): SavedDrawingBrief => {
    let raw: string | null = null;
    try {
        raw = storage?.getItem(DRAW_ROOM_EDITOR_SESSION_STORAGE_KEY) ?? null;
    } catch {
        raw = null;
    }
    if (!raw) return { brief: null, hasPlan: false };
    try {
        const scene = JSON.parse(raw) as { brief?: unknown; segments?: unknown } | null;
        return {
            brief: normalizeApartmentBrief(scene?.brief) ?? null,
            hasPlan: Array.isArray(scene?.segments) && scene.segments.length > 0,
        };
    } catch {
        return { brief: null, hasPlan: false };
    }
};
