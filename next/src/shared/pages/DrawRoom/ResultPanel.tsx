import React, { useEffect, useRef, useState } from "react";
import styles from "./index.module.scss";

export interface ResultRoom {
    signature: string;
    name: string;
    areaSquareMillimeters: number;
    items: ResultItem[];
}

export interface ResultItem {
    id: string;
    label: string;
    width: number;
    depth: number;
    conflict: boolean;
}

const formatArea = (squareMillimeters: number) =>
    `${(squareMillimeters / 1_000_000).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} м²`;

/** The «Итог» step: what stands in each room, and the plan as a file or on paper. */
export default function ResultPanel({
    furnitureOnly,
    onToggleFurnitureOnly,
    rooms,
    unassigned,
    conflictCount,
    status,
    busy,
    onDownload,
    onPrint,
    extra,
}: {
    furnitureOnly: boolean;
    onToggleFurnitureOnly: () => void;
    rooms: ResultRoom[];
    /** Pieces outside every room, e.g. left behind by a redrawn wall. */
    unassigned: ResultItem[];
    conflictCount: number;
    status: string;
    busy: boolean;
    onDownload: () => void;
    onPrint: () => void;
    /** Shown under «Печать», e.g. the offer of a professional's refinement. */
    extra?: React.ReactNode;
}) {
    const total = rooms.reduce((sum, room) => sum + room.items.length, unassigned.length);
    const panelRef = useRef<HTMLElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const [expanded, setExpanded] = useState(false);
    const [listClipped, setListClipped] = useState(false);
    useEffect(() => {
        const panel = panelRef.current;
        const list = listRef.current;
        if (expanded || !panel || !list) return;
        const update = () => {
            const items = list.querySelectorAll("[data-draw-room-result-item]");
            const last = items.item(items.length - 1);
            const bottom = panel.getBoundingClientRect().top + panel.clientTop + panel.clientHeight;
            // Compare with the initial viewport even if the reader already scrolled to the end.
            setListClipped(
                Boolean(last && last.getBoundingClientRect().bottom + panel.scrollTop > bottom + 1),
            );
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(list);
        observer.observe(panel);
        return () => observer.disconnect();
    }, [expanded, rooms, unassigned, status, conflictCount]);
    const toggleList = () => {
        panelRef.current?.scrollTo({ top: 0 });
        setExpanded((current) => !current);
    };
    const renderItems = (items: ResultItem[]) => (
        <ul className={styles.resultItems}>
            {items.map((item) => (
                <li
                    key={item.id}
                    data-draw-room-result-item={item.id}
                    data-conflict={item.conflict}
                >
                    <span>{item.label}</span>
                    <small>
                        {Math.round(item.width)} × {Math.round(item.depth)} мм
                    </small>
                </li>
            ))}
        </ul>
    );
    return (
        <aside
            ref={panelRef}
            className={`${styles.roomInspector} ${expanded ? styles.resultExpanded : ""}`}
            aria-label="Итог"
            data-draw-room-result="true"
            onPointerDown={(event) => event.stopPropagation()}
        >
            <div className={styles.resultHeading}>
                <div>
                    <b>Итог</b>
                    <small>{`Помещений: ${rooms.length} · предметов: ${total}`}</small>
                </div>
                {(listClipped || expanded) && (
                    <button
                        type="button"
                        className={styles.resultMore}
                        aria-expanded={expanded}
                        aria-controls="result-room-list"
                        onClick={toggleList}
                    >
                        {expanded ? "Свернуть" : "Весь список"}
                    </button>
                )}
                <button
                    type="button"
                    className={styles.resultDownload}
                    data-draw-room-result-download="true"
                    disabled={busy}
                    onClick={onDownload}
                >
                    Скачать PDF
                </button>
            </div>
            <p className={styles.resultStatus} role="status">
                {status}
            </p>
            <button
                type="button"
                className={styles.resultViewToggle}
                aria-pressed={furnitureOnly}
                onClick={onToggleFurnitureOnly}
            >
                Только мебель и стены
            </button>
            {conflictCount > 0 && (
                <p className={styles.resultWarning} role="alert">
                    {conflictCount === 1
                        ? "Один предмет конфликтует со стенами, проходами или другой мебелью."
                        : `Предметов с конфликтом: ${conflictCount}.`}{" "}
                    Они отмечены красным; в файле плана проверки не будут заявлены.
                </p>
            )}
            <div ref={listRef} id="result-room-list">
                {rooms.map((room) => (
                    <section
                        key={room.signature}
                        className={styles.resultRoom}
                        data-draw-room-result-room={room.signature}
                    >
                        <h3>
                            {room.name}
                            <small>{formatArea(room.areaSquareMillimeters)}</small>
                        </h3>
                        {room.items.length ? (
                            renderItems(room.items)
                        ) : (
                            <p className={styles.resultEmpty}>Мебели пока нет.</p>
                        )}
                    </section>
                ))}
                {unassigned.length > 0 && (
                    <section className={styles.resultRoom}>
                        <h3>Вне помещений</h3>
                        {renderItems(unassigned)}
                    </section>
                )}
            </div>
            <button type="button" className={styles.resultPrint} disabled={busy} onClick={onPrint}>
                Печать
            </button>
            {extra}
        </aside>
    );
}
