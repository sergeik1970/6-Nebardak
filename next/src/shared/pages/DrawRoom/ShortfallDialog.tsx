import React, { useEffect, useState } from "react";
import Dialog from "@/shared/components/Dialog";
import {
    giveUpOptions,
    hasShortfall,
    shortfallLines,
    type PieceCount,
    type RoomOutcome,
} from "./furnish-apartment";
import styles from "./furnish-variants.module.scss";

const key = (signature: string, definitionId: string) => `${signature}\u0000${definitionId}`;

/**
 * «Не всё поместилось»: what each room gave way on, and the pieces the person
 * may give up instead, so the rest of the room keeps more. Nothing is
 * recalculated until they ask.
 */
export default function ShortfallDialog({
    open,
    rooms,
    notes,
    onRecount,
    onClose,
}: {
    open: boolean;
    rooms: RoomOutcome[];
    notes: string[];
    onRecount: (leaveOut: Map<string, PieceCount[]>) => void;
    onClose: () => void;
}) {
    const [checked, setChecked] = useState<Set<string>>(new Set());
    // Each opening starts with nothing ticked: the last choice was already applied.
    useEffect(() => {
        if (open) setChecked(new Set());
    }, [open]);
    const short = rooms.filter(hasShortfall);
    const toggle = (id: string, on: boolean) =>
        setChecked((current) => {
            const next = new Set(current);
            if (on) next.add(id);
            else next.delete(id);
            return next;
        });

    return (
        <Dialog
            open={open}
            title="Не всё поместилось"
            onCancel={onClose}
            onClose={onClose}
            isolateKeys
            actions={
                <>
                    <button
                        type="button"
                        data-variant="primary"
                        disabled={checked.size === 0}
                        onClick={() => {
                            const leaveOut = new Map<string, PieceCount[]>();
                            for (const room of short)
                                for (const option of giveUpOptions(room))
                                    if (checked.has(key(room.signature, option.definitionId)))
                                        leaveOut.set(room.signature, [
                                            ...(leaveOut.get(room.signature) ?? []),
                                            { definitionId: option.definitionId, count: 1 },
                                        ]);
                            onRecount(leaveOut);
                        }}
                    >
                        Пересчитать без отмеченного
                    </button>
                    <button type="button" onClick={onClose}>
                        Оставить как есть
                    </button>
                </>
            }
        >
            <div className={styles.shortfall} data-furnish-shortfall="true">
                <p>
                    Мы расставили всё, что поместилось. Отметьте, без чего можно обойтись, — тогда
                    остальному достанется больше места.
                </p>
                {short.map((room) => {
                    const options = giveUpOptions(room);
                    return (
                        <section key={room.signature} data-furnish-shortfall-room={room.signature}>
                            <h3>{room.name}</h3>
                            <ul>
                                {/* A fixed list shown as it is: its place is its key, two equal lines included. */}
                                {shortfallLines(room).map((line, index) => (
                                    <li key={index}>{line}</li>
                                ))}
                            </ul>
                            {options.length ? (
                                <fieldset>
                                    <legend>Чем пренебречь</legend>
                                    {options.map((option) => {
                                        const id = key(room.signature, option.definitionId);
                                        return (
                                            <label key={id} className={styles.option}>
                                                <input
                                                    type="checkbox"
                                                    checked={checked.has(id)}
                                                    onChange={(event) =>
                                                        toggle(id, event.target.checked)
                                                    }
                                                />
                                                <span>
                                                    {option.label}
                                                    {/* Said of the plan, not the piece: «Диван», «Тумба» and «Кресло» all agree with it. */}
                                                    {option.missing ? (
                                                        <small>нет на плане</small>
                                                    ) : null}
                                                </span>
                                            </label>
                                        );
                                    })}
                                </fieldset>
                            ) : null}
                        </section>
                    );
                })}
                {notes.length ? (
                    <ul className={styles.notes}>
                        {notes.map((note, index) => (
                            <li key={index}>{note}</li>
                        ))}
                    </ul>
                ) : null}
            </div>
        </Dialog>
    );
}
