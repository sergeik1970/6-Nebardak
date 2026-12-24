import { describe, expect, it } from "vitest";
import {
    COALESCE_WINDOW_MS,
    MAX_HISTORY,
    canRedo,
    canUndo,
    commitHistory,
    createHistory,
    previewHistory,
    redoHistory,
    samePlanData,
    undoHistory,
    type History,
} from "./history";

type Plan = { width: number; name?: string; tags?: string[] };

const plan = (width: number, extra: Partial<Plan> = {}): Plan => ({ width, ...extra });
const widths = (history: History<Plan>) => ({
    past: history.past.map((item) => item.width),
    present: history.present.width,
    future: history.future.map((item) => item.width),
});

describe("planner history", () => {
    it("records each commit as one step and clears what was undone", () => {
        let history = createHistory(plan(900));
        history = commitHistory(history, plan(1000), { at: 0 });
        history = commitHistory(history, plan(1100), { at: 10 });
        expect(widths(history)).toEqual({ past: [900, 1000], present: 1100, future: [] });

        history = undoHistory(history);
        expect(widths(history)).toEqual({ past: [900], present: 1000, future: [1100] });
        history = commitHistory(history, plan(1200), { at: 20 });
        expect(widths(history)).toEqual({ past: [900, 1000], present: 1200, future: [] });
    });

    it("skips a commit that changes nothing, keeping the very same history", () => {
        const history = commitHistory(createHistory(plan(900)), plan(1000), { at: 0 });
        expect(commitHistory(history, plan(1000), { at: 5 })).toBe(history);
        expect(commitHistory(history, plan(1000), { source: "field", at: 5 })).toBe(history);
    });

    it("treats a missing field and an undefined one as the same plan", () => {
        expect(samePlanData({ width: 1, name: undefined }, { width: 1 })).toBe(true);
        expect(samePlanData({ tags: ["a", "b"] }, { tags: ["a", "b"] })).toBe(true);
        expect(samePlanData({ tags: ["a", "b"] }, { tags: ["b", "a"] })).toBe(false);
        expect(samePlanData({ width: 1 }, { width: 2 })).toBe(false);
        expect(samePlanData({ tags: [] }, { tags: {} })).toBe(false);
        expect(samePlanData(null, {})).toBe(false);
    });

    it("merges a run from one source within the window into one step", () => {
        // Typing 1200 over 900: 1, 12 and 120 are refused, but an offset field
        // commits clamped values on the way; the run must undo in one step.
        let history = createHistory(plan(900));
        history = commitHistory(history, plan(50), { source: "offset", at: 0 });
        history = commitHistory(history, plan(150), { source: "offset", at: 300 });
        history = commitHistory(history, plan(1500), { source: "offset", at: 600 });
        expect(widths(history)).toEqual({ past: [900], present: 1500, future: [] });
        expect(widths(undoHistory(history))).toEqual({ past: [], present: 900, future: [1500] });
    });

    it("takes a run typed back to where it began off the history", () => {
        // An earlier step, then 900 → 1000 → 900 in one field.
        let history = commitHistory(createHistory(plan(800)), plan(900), { at: 0 });
        history = commitHistory(history, plan(1000), { source: "width", at: 100 });
        history = commitHistory(history, plan(900), { source: "width", at: 200 });
        expect(widths(history)).toEqual({ past: [800], present: 900, future: [] });
        // The run moves on: its start becomes a step again, and one undo returns to it.
        history = commitHistory(history, plan(950), { source: "width", at: 300 });
        expect(widths(history)).toEqual({ past: [800, 900], present: 950, future: [] });
        history = undoHistory(history);
        expect(widths(history)).toEqual({ past: [800], present: 900, future: [950] });

        // The very first run in an empty history leaves nothing to undo.
        let fresh = commitHistory(createHistory(plan(900)), plan(1200), {
            source: "width",
            at: 0,
        });
        fresh = commitHistory(fresh, plan(900), { source: "width", at: 100 });
        expect(canUndo(fresh)).toBe(false);
    });

    it("measures the window from the latest commit, so a held key stays one step", () => {
        let history = createHistory(plan(0));
        for (let step = 1; step <= 10; step += 1) {
            history = commitHistory(history, plan(step * 10), {
                source: "nudge:sofa",
                at: step * (COALESCE_WINDOW_MS - 50),
            });
        }
        expect(widths(history)).toEqual({ past: [0], present: 100, future: [] });
    });

    it("starts a new step after a pause, another source or an edit without a source", () => {
        let history = createHistory(plan(900));
        history = commitHistory(history, plan(1000), { source: "width", at: 0 });
        history = commitHistory(history, plan(1100), {
            source: "width",
            at: COALESCE_WINDOW_MS + 1,
        });
        expect(history.past).toHaveLength(2);

        history = commitHistory(history, plan(1200), {
            source: "offset",
            at: COALESCE_WINDOW_MS + 2,
        });
        expect(history.past).toHaveLength(3);

        history = commitHistory(history, plan(1300), { at: COALESCE_WINDOW_MS + 3 });
        history = commitHistory(history, plan(1400), {
            source: "offset",
            at: COALESCE_WINDOW_MS + 4,
        });
        expect(widths(history).past).toEqual([900, 1000, 1100, 1200, 1300]);
    });

    it("never merges across undo, redo or a drag preview", () => {
        let history = createHistory(plan(900));
        history = commitHistory(history, plan(1000), { source: "width", at: 0 });
        history = commitHistory(history, plan(1100), { source: "other", at: 10 });
        history = undoHistory(history);
        // The same field right after undo is a new step, not a merge into 1000.
        history = commitHistory(history, plan(1050), { source: "other", at: 20 });
        expect(widths(history)).toEqual({ past: [900, 1000], present: 1050, future: [] });

        history = commitHistory(history, plan(1060), { source: "width", at: 30 });
        history = undoHistory(history);
        history = redoHistory(history);
        history = commitHistory(history, plan(1070), { source: "width", at: 40 });
        expect(widths(history).past).toEqual([900, 1000, 1050, 1060]);

        history = previewHistory(history, plan(5000));
        history = commitHistory(history, plan(1080), { source: "width", at: 50 });
        expect(widths(history).past).toEqual([900, 1000, 1050, 1060, 5000]);
    });

    it("records a drag as one step from where it started", () => {
        let history = commitHistory(createHistory(plan(1)), plan(2), { at: 0 });
        const before = history;
        // The wall follows the pointer through the present only.
        history = previewHistory(history, plan(3));
        history = previewHistory(history, plan(4));
        expect(history.past).toEqual(before.past);
        history = commitHistory(previewHistory(history, plan(2)), history.present, { at: 10 });
        expect(widths(history)).toEqual({ past: [1, 2], present: 4, future: [] });
    });

    it("keeps the latest steps up to the cap", () => {
        let history = createHistory(plan(0));
        for (let step = 1; step <= MAX_HISTORY + 20; step += 1) {
            history = commitHistory(history, plan(step), { at: step });
        }
        expect(MAX_HISTORY).toBe(100);
        expect(history.past).toHaveLength(MAX_HISTORY);
        expect(history.past[0].width).toBe(20);
        expect(history.present.width).toBe(MAX_HISTORY + 20);
    });

    it("returns the same history when there is nothing to undo or redo", () => {
        const history = createHistory(plan(900));
        expect(canUndo(history)).toBe(false);
        expect(canRedo(history)).toBe(false);
        expect(undoHistory(history)).toBe(history);
        expect(redoHistory(history)).toBe(history);
        const changed = commitHistory(history, plan(1000), { at: 0 });
        expect(canUndo(changed)).toBe(true);
        expect(canRedo(undoHistory(changed))).toBe(true);
    });
});
