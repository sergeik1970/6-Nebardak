import { useEffect, useId, useState } from "react";

import {
    DOOR_HEIGHT_RANGE_MM,
    getDoorHeight,
    getDoorHeightError,
    getWindowHeight,
    getWindowHeightError,
    getWindowSillHeight,
    WINDOW_HEIGHT_RANGE_MM,
    WINDOW_REVEAL_RANGE_MM,
    WINDOW_SILL_RANGE_MM,
} from "@/shared/lib/furniture-planner/opening-heights";
import type { DoorOpening, WindowOpening } from "@/shared/lib/furniture-planner/types";

import styles from "./index.module.scss";
import { isUndoShortcut } from "./shortcuts";

type HeightPatch = Pick<WindowOpening, "height" | "sillHeight" | "revealDepth">;

interface HeightInputProps {
    label: string;
    value: number;
    minimum: number;
    maximum: number;
    step: number;
    /** Returns false when the value is refused; the field then shows the current one. */
    onCommit: (value: number) => boolean;
}

/**
 * Typing 2100 passes through 2, 21 and 210, none of them a real height. The
 * value is kept as a draft and applied on Enter or when the field is left,
 * so the person can type it out instead of fighting a rejected keystroke.
 * Ctrl+Z first drops an unapplied draft; once the field shows the plan's
 * value it reaches the planner, which undoes the plan.
 */
export const HeightInput = ({
    label,
    value,
    minimum,
    maximum,
    step,
    onCommit,
}: HeightInputProps) => {
    const [draft, setDraft] = useState(String(value));
    useEffect(() => setDraft(String(value)), [value]);
    const commit = () => {
        const next = Number(draft);
        if (draft.trim() === "" || next === value) {
            setDraft(String(value));
            return;
        }
        if (!onCommit(next)) setDraft(String(value));
    };
    return (
        <label className={styles.openingControl}>
            <span>{label}</span>
            <input
                type="number"
                inputMode="numeric"
                aria-label={label}
                min={minimum}
                max={maximum}
                step={step}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => {
                    if (event.key === "Enter") {
                        event.preventDefault();
                        commit();
                    } else if (isUndoShortcut(event.nativeEvent) && draft !== String(value)) {
                        event.preventDefault();
                        event.stopPropagation();
                        setDraft(String(value));
                    }
                }}
            />
        </label>
    );
};

/** Left empty until measured: the schedule then shows a dash rather than a guess. */
const RevealInput = ({
    value,
    step,
    onChange,
    onReject,
    onHelp,
}: {
    value?: number;
    step: number;
    onChange: (patch: HeightPatch) => void;
    onReject: (message: string) => void;
    onHelp?: () => void;
}) => {
    const [draft, setDraft] = useState(value === undefined ? "" : String(value));
    useEffect(() => setDraft(value === undefined ? "" : String(value)), [value]);
    const hintId = useId();
    const { minimum, maximum } = WINDOW_REVEAL_RANGE_MM;
    const commit = () => {
        if (!draft.trim()) {
            if (value !== undefined) onChange({ revealDepth: undefined });
            return;
        }
        const next = Number(draft);
        if (!Number.isFinite(next) || next < minimum || next > maximum) {
            onReject(`Глубина откоса: от ${minimum} до ${maximum} мм.`);
            setDraft(value === undefined ? "" : String(value));
            return;
        }
        if (next !== value) onChange({ revealDepth: next });
    };
    const field = (
        <label className={styles.openingControl}>
            <span>Глубина откоса, мм</span>
            <input
                type="number"
                inputMode="numeric"
                aria-label="Глубина откоса, мм"
                aria-describedby={hintId}
                placeholder="Измерьте"
                min={minimum}
                max={maximum}
                step={step}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => {
                    const saved = value === undefined ? "" : String(value);
                    if (event.key === "Enter") {
                        event.preventDefault();
                        commit();
                    } else if (isUndoShortcut(event.nativeEvent) && draft !== saved) {
                        event.preventDefault();
                        event.stopPropagation();
                        setDraft(saved);
                    }
                }}
            />
            <small id={hintId} className={styles.openingWidthHint}>
                Впишите сами: расстояние от плоскости стены до окна. Подоконник обычно выступает
                дальше откоса, поэтому мерьте до рамы, а не до края подоконника.
            </small>
        </label>
    );
    // Outside the label: a button inside it would join the field's name.
    return onHelp ? (
        <>
            {field}
            <button
                type="button"
                className={styles.tutorialLink}
                aria-haspopup="dialog"
                data-tutorial-button="openings"
                onClick={onHelp}
            >
                Как измерить откос
            </button>
        </>
    ) : (
        field
    );
};

interface OpeningHeightFieldsProps {
    kind: "door" | "window";
    item: DoorOpening | WindowOpening;
    step: number;
    onChange: (patch: HeightPatch) => void;
    onReject: (message: string) => void;
    /** «Как измерить откос»: the tutorial at its reveal-depth step. */
    onRevealHelp?: () => void;
}

export const OpeningHeightFields = ({
    kind,
    item,
    step,
    onChange,
    onReject,
    onRevealHelp,
}: OpeningHeightFieldsProps) => {
    if (kind === "door") {
        const height = getDoorHeight(item as DoorOpening);
        return (
            <HeightInput
                label="Высота, мм"
                value={height}
                minimum={DOOR_HEIGHT_RANGE_MM.minimum}
                maximum={DOOR_HEIGHT_RANGE_MM.maximum}
                step={step}
                onCommit={(next) => {
                    const error = getDoorHeightError(next);
                    if (error) onReject(error);
                    else onChange({ height: next });
                    return !error;
                }}
            />
        );
    }
    const window = item as WindowOpening;
    const height = getWindowHeight(window);
    const sillHeight = getWindowSillHeight(window);
    const apply = (patch: HeightPatch) => {
        const error = getWindowHeightError(patch.height ?? height, patch.sillHeight ?? sillHeight);
        if (error) onReject(error);
        else onChange(patch);
        return !error;
    };
    return (
        <>
            <HeightInput
                label="Высота, мм"
                value={height}
                minimum={WINDOW_HEIGHT_RANGE_MM.minimum}
                maximum={WINDOW_HEIGHT_RANGE_MM.maximum}
                step={step}
                onCommit={(next) => apply({ height: next })}
            />
            {window.windowKind !== "floor-to-ceiling" && (
                <HeightInput
                    label="Высота подоконника, мм"
                    value={sillHeight}
                    minimum={WINDOW_SILL_RANGE_MM.minimum}
                    maximum={WINDOW_SILL_RANGE_MM.maximum}
                    step={step}
                    onCommit={(next) => apply({ sillHeight: next })}
                />
            )}
            <RevealInput
                value={window.revealDepth}
                step={step}
                onChange={onChange}
                onReject={onReject}
                onHelp={onRevealHelp}
            />
        </>
    );
};
