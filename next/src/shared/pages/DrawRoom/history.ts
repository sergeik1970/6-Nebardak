/**
 * The planner's undo history: one linear list of whole plans. Kept free of
 * React so the rules below — which commits merge, which are no step at all —
 * can be tested on their own.
 */

/** Steps kept for undo; a typed name or a run of nudges counts as one. */
export const MAX_HISTORY = 100;

/**
 * Commits from the same source closer together than this are one step:
 * typing «1200», holding a spinner arrow or nudging a piece with the arrow
 * keys should come back with one Ctrl+Z, not one per keystroke.
 */
export const COALESCE_WINDOW_MS = 800;

export interface History<T> {
    past: T[];
    present: T;
    future: T[];
    /**
     * Where the present came from, while it may still take in the next edit
     * of the same run. Undo, redo and any edit without a source end the run.
     */
    run?: {
        source: string;
        at: number;
        /**
         * The plan the run started from is on `past`. A run typed back to
         * where it began takes that step off again, and puts it back on if
         * the run moves on.
         */
        stepped: boolean;
    };
}

export interface CommitOptions {
    /** Names the control or gesture, e.g. "opening:door-1:width". */
    source?: string;
    /** When the commit happened, in milliseconds; passed in to keep this pure. */
    at: number;
}

export const createHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/**
 * Plain data equality for plan snapshots. A missing field and one set to
 * undefined are the same plan: an opening that never had a host and one
 * whose host was cleared look identical to the person.
 */
export const samePlanData = (a: unknown, b: unknown): boolean => {
    if (Object.is(a, b)) return true;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
        const other = b as unknown[];
        return (
            a.length === other.length && a.every((item, index) => samePlanData(item, other[index]))
        );
    }
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    return [...Object.keys(left), ...Object.keys(right)].every((key) =>
        samePlanData(left[key], right[key]),
    );
};

/**
 * Records `next` as the present. A commit that changes nothing is no step
 * (the same history object comes back, so React skips the render); one that
 * continues a run from the same source replaces the present instead of
 * pushing another step, and a run that comes back to where it began is no
 * step either.
 */
export const commitHistory = <T>(
    history: History<T>,
    next: T,
    { source, at }: CommitOptions,
    equal: (a: T, b: T) => boolean = samePlanData,
    max = MAX_HISTORY,
): History<T> => {
    if (equal(history.present, next)) return history;
    const run = source === undefined ? undefined : { source, at, stepped: true };
    const current = history.run;
    const continuesRun =
        run !== undefined &&
        current !== undefined &&
        current.source === source &&
        at - current.at <= COALESCE_WINDOW_MS;
    if (continuesRun && current.stepped) {
        const start = history.past[history.past.length - 1];
        // 900 → 1200 → 900 typed into one field: Ctrl+Z would show nothing.
        if (start !== undefined && equal(start, next))
            return {
                past: history.past.slice(0, -1),
                present: next,
                future: [],
                run: { ...run, stepped: false },
            };
        return { past: history.past, present: next, future: [], run };
    }
    // A new step. A run that had come back to its start begins again from it.
    return {
        past: [...history.past, history.present].slice(-max),
        present: next,
        future: [],
        ...(run ? { run } : {}),
    };
};

export const canUndo = <T>(history: History<T>) => history.past.length > 0;
export const canRedo = <T>(history: History<T>) => history.future.length > 0;

/** Steps back once; the same object comes back when there is nothing to undo. */
export const undoHistory = <T>(history: History<T>): History<T> => {
    const previous = history.past[history.past.length - 1];
    if (previous === undefined) return history;
    return {
        past: history.past.slice(0, -1),
        present: previous,
        future: [history.present, ...history.future],
    };
};

/** Steps forward once; the same object comes back when there is nothing to redo. */
export const redoHistory = <T>(history: History<T>, max = MAX_HISTORY): History<T> => {
    const [next, ...rest] = history.future;
    if (next === undefined) return history;
    return {
        past: [...history.past, history.present].slice(-max),
        present: next,
        future: rest,
    };
};

/**
 * Shows a plan that is not a step yet, such as a wall following the pointer.
 * It ends any run: the next typed edit must not merge across the drag.
 */
export const previewHistory = <T>(history: History<T>, present: T): History<T> => ({
    past: history.past,
    present,
    future: history.future,
});
