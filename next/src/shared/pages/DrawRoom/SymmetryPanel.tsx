import React from "react";
import type { SymmetryOrientation, SymmetrySource } from "./symmetry";
import styles from "./furniture.module.scss";

const SIDES: Record<SymmetryOrientation, Record<SymmetrySource, string>> = {
    vertical: { start: "Левую половину — вправо", end: "Правую половину — влево" },
    horizontal: { start: "Верхнюю половину — вниз", end: "Нижнюю половину — вверх" },
};

/**
 * «Симметрия» beside the catalogue rail: pick an axis through the room's
 * centre (it shows on the plan as a dashed line) and which half to copy.
 * The copy is one undo step.
 */
export default function SymmetryPanel({
    orientation,
    onOrientation,
    onApply,
    blockedReason,
    status,
}: {
    orientation: SymmetryOrientation;
    onOrientation: (orientation: SymmetryOrientation) => void;
    onApply: (source: SymmetrySource) => void;
    /** Why the room cannot be mirrored now, e.g. no room is chosen. */
    blockedReason: string | null;
    /** What the last mirroring did, skipped pieces included. */
    status: string;
}) {
    return (
        <section className={styles.autoLayout} data-draw-room-symmetry="true">
            <p>
                Мебель с одной стороны оси повторится зеркально на другой. То, что там стояло,
                уберём; закреплённые предметы останутся.
            </p>
            {blockedReason ? (
                <p role="status">{blockedReason}</p>
            ) : (
                <>
                    <fieldset className={styles.symmetryAxes}>
                        <legend>Ось через центр комнаты</legend>
                        {(
                            [
                                ["vertical", "Вертикальная", "лево ↔ право"],
                                ["horizontal", "Горизонтальная", "верх ↔ низ"],
                            ] as const
                        ).map(([value, label, hint]) => (
                            <label key={value}>
                                <input
                                    type="radio"
                                    name="draw-room-symmetry-axis"
                                    value={value}
                                    checked={orientation === value}
                                    data-symmetry-axis={value}
                                    onChange={() => onOrientation(value)}
                                />
                                <span>
                                    {label}
                                    <small>{hint}</small>
                                </span>
                            </label>
                        ))}
                    </fieldset>
                    {(["start", "end"] as const).map((source) => (
                        <button
                            key={source}
                            type="button"
                            className={styles.autoLayoutSolve}
                            data-symmetry-apply={source}
                            onClick={() => onApply(source)}
                        >
                            {SIDES[orientation][source]}
                        </button>
                    ))}
                </>
            )}
            <p role="status" data-symmetry-status>
                {status}
            </p>
        </section>
    );
}
