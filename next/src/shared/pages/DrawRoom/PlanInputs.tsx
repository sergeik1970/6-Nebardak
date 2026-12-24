import React, { useState } from "react";

import { isUndoShortcut } from "./shortcuts";

/**
 * Card fields that write into the plan as they are typed, so the drawing
 * follows the keys and a run of keystrokes is one undo step. While focused
 * a field shows what is being typed, even where the plan stored something
 * tidier; leaving it, or undo and redo, shows the plan's value again.
 */

type NativeInputProps = Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "value" | "defaultValue" | "onChange" | "type"
>;

/** Undo and redo replace whatever is being typed; `revision` changes with them. */
const useDraft = (revision: number) => {
    // null: the field shows the plan. Text: what is being typed.
    const [draft, setDraft] = useState<string | null>(null);
    // The draft is something the plan has not taken (yet).
    const [waiting, setWaiting] = useState(false);
    const [seenRevision, setSeenRevision] = useState(revision);
    if (seenRevision !== revision) {
        setSeenRevision(revision);
        setDraft(null);
        setWaiting(false);
    }
    const show = (text: string | null, unsettled = false) => {
        setDraft(text);
        setWaiting(unsettled);
    };
    return { draft, waiting, show };
};

/** As text undo would: the first Ctrl+Z takes back typing the plan never took. */
const dropUnsettledOnUndo = (
    event: React.KeyboardEvent<HTMLInputElement>,
    waiting: boolean,
    drop: () => void,
) => {
    if (!waiting || !isUndoShortcut(event.nativeEvent)) return false;
    event.preventDefault();
    event.stopPropagation();
    drop();
    return true;
};

interface PlanNumberInputProps extends Omit<NativeInputProps, "min"> {
    /** What the plan says now. */
    value: number;
    min: number;
    /** Writes a typed number into the plan; false when the plan refused it. */
    onCommit: (value: number) => boolean;
    revision: number;
}

/**
 * Typing 1200 into a door passes through 1, 12 and 120, all below the
 * narrowest door: such a beginning waits on screen instead of snapping back
 * to 900 under the fingers, and is tried once more when the field is left
 * or Enter pressed. A number more digits cannot fix (too wide, hits a wall)
 * springs back at once.
 */
export function PlanNumberInput({
    value,
    min,
    onCommit,
    revision,
    onBlur,
    onKeyDown,
    ...input
}: PlanNumberInputProps) {
    const { draft, waiting, show } = useDraft(revision);
    const settle = () => {
        const next = Number(draft);
        if (waiting && draft?.trim() && Number.isFinite(next)) onCommit(next);
        show(null);
    };
    return (
        <input
            {...input}
            type="number"
            inputMode="numeric"
            min={min}
            value={draft ?? String(value)}
            onChange={(event) => {
                const text = event.target.value;
                const next = Number(text);
                if (!text.trim() || !Number.isFinite(next) || next < min) show(text, true);
                else show(onCommit(next) ? text : null);
            }}
            onBlur={(event) => {
                settle();
                onBlur?.(event);
            }}
            onKeyDown={(event) => {
                if (dropUnsettledOnUndo(event, waiting, () => show(null))) return;
                if (event.key === "Enter") settle();
                onKeyDown?.(event);
            }}
        />
    );
}

interface PlanTextInputProps extends NativeInputProps {
    value: string;
    /** Writes the typed text into the plan; false when refused (an empty name). */
    onCommit: (value: string) => boolean;
    revision: number;
}

/**
 * The plan keeps a room name trimmed, so a controlled field would swallow
 * the space typed between two words and refuse to be emptied for retyping.
 * Here the typed text stays on screen; the plan takes its tidy form.
 */
export function PlanTextInput({
    value,
    onCommit,
    revision,
    onBlur,
    onKeyDown,
    ...input
}: PlanTextInputProps) {
    const { draft, waiting, show } = useDraft(revision);
    return (
        <input
            {...input}
            value={draft ?? value}
            onChange={(event) => {
                const text = event.target.value;
                show(text, !onCommit(text));
            }}
            onBlur={(event) => {
                show(null);
                onBlur?.(event);
            }}
            onKeyDown={(event) => {
                if (dropUnsettledOnUndo(event, waiting, () => show(null))) return;
                onKeyDown?.(event);
            }}
        />
    );
}
