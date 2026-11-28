import React, { useMemo, useState } from "react";
import {
    isFurnishableRoomKind,
    ROOM_KINDS,
    roomKindLabel,
    type ApartmentBrief,
    type RoomKind,
} from "@/shared/lib/furniture-planner";
import {
    suggestApartmentRoomKinds,
    type ApartmentRoom,
    type RoomOutcome,
} from "./furnish-apartment";
import styles from "./furniture.module.scss";

const STATUS_LABEL: Record<RoomOutcome["status"], string> = {
    furnished: "Готово",
    partial: "Частично",
    skipped: "Пропущена",
};

/**
 * «Обставить квартиру»: one action for every room. Pinned pieces stay; the
 * person chooses whether rooms with furniture are left alone. The whole result
 * is one step, so «Отменить» takes it all back.
 */
export default function ApartmentFurnishPanel({
    running,
    progress,
    keepFurnishedRooms,
    onKeepFurnishedRoomsChange,
    onRun,
    onCancel,
    onChoose,
    outcomes,
    status,
    briefSummary,
    onEditBrief,
    rooms,
    selectedSignature,
    roomOnly,
    onScopeChange,
    onKindChange,
    onFurnishRoom,
}: {
    running: boolean;
    progress: { done: number; total: number; roomName: string } | null;
    keepFurnishedRooms: boolean;
    onKeepFurnishedRoomsChange: (keep: boolean) => void;
    onRun: () => void;
    onCancel: () => void;
    onChoose?: (room: RoomOutcome, index: number) => void;
    outcomes: RoomOutcome[];
    status: string;
    /** Who the furniture is chosen for, from the family's answers. */
    briefSummary: string;
    onEditBrief: () => void;
    rooms: ApartmentRoom[];
    selectedSignature: string;
    roomOnly: boolean;
    onScopeChange: (roomOnly: boolean) => void;
    onKindChange: (signature: string, kind: RoomKind) => void;
    onFurnishRoom: (brief: ApartmentBrief) => void;
}) {
    const targets = roomOnly ? rooms.filter((room) => room.signature === selectedSignature) : rooms;
    const selected = targets[0];
    const ready =
        targets.length > 0 &&
        targets.every((room) => room.kind) &&
        targets.some((room) => isFurnishableRoomKind(room.kind));
    const suggestions = useMemo(
        () =>
            rooms.length > 1 && rooms.some((room) => !room.kind)
                ? suggestApartmentRoomKinds(rooms)
                : undefined,
        [rooms],
    );
    return (
        <section className={styles.apartmentFurnish} data-apartment-furnish="true">
            <label className={styles.furnishField}>
                Что обставить
                <select
                    value={roomOnly ? "room" : "apartment"}
                    disabled={running}
                    onChange={(event) => onScopeChange(event.target.value === "room")}
                >
                    <option value="room">Выбранную комнату</option>
                    <option value="apartment">Всю квартиру</option>
                </select>
            </label>
            {targets.map((room) => {
                const hint = !room.kind && suggestions?.get(room.signature);
                return (
                    <label key={room.signature} className={styles.furnishField}>
                        {room.name} ·{" "}
                        {(room.areaSquareMillimeters / 1_000_000).toLocaleString("ru-RU", {
                            maximumFractionDigits: 1,
                        })}{" "}
                        м²
                        <select
                            aria-label={`Назначение: ${room.name}`}
                            value={room.kind ?? ""}
                            disabled={running}
                            onChange={(event) =>
                                onKindChange(room.signature, event.target.value as RoomKind)
                            }
                        >
                            <option value="" disabled>
                                Выберите назначение
                            </option>
                            {ROOM_KINDS.map(({ kind, label }) => (
                                <option value={kind} key={kind}>
                                    {label}
                                </option>
                            ))}
                        </select>
                        {hint && (
                            <small>По форме подходит: {roomKindLabel(hint).toLowerCase()}.</small>
                        )}
                        {room.kind && !isFurnishableRoomKind(room.kind) && (
                            <small>Мебель для этого помещения расставляется вручную.</small>
                        )}
                    </label>
                );
            })}
            {!roomOnly && (
                <p className={styles.apartmentFurnishBrief} data-apartment-brief-summary>
                    <span>{briefSummary}</span>
                    <button type="button" disabled={running || !ready} onClick={onEditBrief}>
                        Изменить
                    </button>
                </p>
            )}
            <label className={styles.apartmentFurnishOption}>
                <input
                    type="checkbox"
                    checked={keepFurnishedRooms}
                    disabled={running}
                    onChange={(event) => onKeepFurnishedRoomsChange(event.target.checked)}
                />
                {roomOnly
                    ? "Сохранить существующую расстановку"
                    : "Не трогать комнаты, где уже есть мебель"}
            </label>
            {roomOnly && selected && (
                <div hidden={running}>
                    <RoomFurnishForm
                        key={`${selected.signature}-${selected.kind}`}
                        kind={selected.kind}
                        ready={ready && !running}
                        onRun={onFurnishRoom}
                    />
                </div>
            )}
            {running ? (
                <div className={styles.apartmentFurnishProgress}>
                    <progress
                        max={progress?.total || 1}
                        value={progress?.done ?? 0}
                        aria-label="Ход расстановки"
                    />
                    <span role="status">
                        {progress && progress.roomName
                            ? `Обставляем: ${progress.roomName} (${progress.done + 1} из ${progress.total})`
                            : "Обставляем…"}
                    </span>
                    <button type="button" onClick={onCancel}>
                        Прервать
                    </button>
                </div>
            ) : (
                !roomOnly && (
                    <button
                        type="button"
                        className={styles.autoLayoutSolve}
                        data-apartment-furnish-run
                        disabled={!ready}
                        onClick={onRun}
                    >
                        Обставить квартиру
                    </button>
                )
            )}
            {status && !running && <p role="status">{status}</p>}
            {outcomes.length > 0 && !running && (
                <ul aria-label="Итог по комнатам" className={styles.apartmentFurnishOutcomes}>
                    {outcomes.map((outcome) => (
                        <li key={outcome.signature} data-apartment-furnish-outcome={outcome.status}>
                            <span>
                                <b>{outcome.name}</b> · {STATUS_LABEL[outcome.status]}
                            </span>
                            <small>{outcome.message}</small>
                            {onChoose && outcome.choices && (
                                <LayoutChoices outcome={outcome} onChoose={onChoose} />
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}

function LayoutChoices({
    outcome,
    onChoose,
}: {
    outcome: RoomOutcome;
    onChoose: (room: RoomOutcome, index: number) => void;
}) {
    const choices = outcome.choices ?? [];
    const selected = outcome.selectedChoice ?? 0;
    const shorter = choices.findIndex((c) => c.shortenedKitchen);
    const original = choices[0]?.kitchenZone;
    const button = (index: number, label: string, active: boolean, inventory?: string) => (
        <button
            type="button"
            key={index}
            aria-pressed={active}
            disabled={active}
            onClick={() => onChoose(outcome, index)}
        >
            {label}
            {inventory && <small className={styles.choiceInventory}>{inventory}</small>}
        </button>
    );
    const layouts = shorter < 0 ? choices : choices.slice(0, shorter);
    return (
        <>
            {shorter >= 0 && original && (
                <div
                    role="group"
                    aria-label={`Длина гарнитура: ${outcome.name}`}
                    className={styles.apartmentLayoutChoices}
                >
                    {button(
                        0,
                        `Оставить гарнитур ${Math.max(original.run.width, original.run.depth)} мм`,
                        selected !== shorter,
                    )}
                    {button(shorter, choices[shorter].label, selected === shorter)}
                </div>
            )}
            {layouts.length > 1 && selected !== shorter && (
                <div
                    role="group"
                    aria-label={`Варианты расстановки: ${outcome.name}`}
                    className={styles.apartmentLayoutChoices}
                >
                    {layouts.map((choice, index) =>
                        button(
                            index,
                            choice.label &&
                                layouts.filter((c) => c.label === choice.label).length === 1
                                ? choice.label
                                : `Вариант ${index + 1}`,
                            selected === index,
                            choice.inventory,
                        ),
                    )}
                </div>
            )}
        </>
    );
}

function RoomFurnishForm({
    kind,
    ready,
    onRun,
}: {
    kind?: RoomKind;
    ready: boolean;
    onRun: (brief: ApartmentBrief) => void;
}) {
    const [sleepers, setSleepers] = useState(kind === "bedroom" ? 2 : 1);
    const [dressingTable, setDressingTable] = useState(false);
    const [desk, setDesk] = useState(false);
    return (
        <div className={styles.roomFurnishOptions}>
            {(kind === "bedroom" || kind === "children") && (
                <label className={styles.furnishField}>
                    {kind === "bedroom" ? "Взрослых спит в комнате" : "Детей спит в комнате"}
                    <select
                        value={sleepers}
                        onChange={(event) => setSleepers(Number(event.target.value))}
                    >
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                    </select>
                </label>
            )}
            {kind === "bedroom" && (
                <label className={styles.apartmentFurnishOption}>
                    <input
                        type="checkbox"
                        checked={dressingTable}
                        onChange={(event) => setDressingTable(event.target.checked)}
                    />
                    Туалетный столик с зеркалом
                </label>
            )}
            {(kind === "bedroom" ||
                kind === "children" ||
                kind === "living" ||
                kind === "kitchen-living") && (
                <label className={styles.apartmentFurnishOption}>
                    <input
                        type="checkbox"
                        checked={desk}
                        onChange={(event) => setDesk(event.target.checked)}
                    />
                    Письменный стол
                </label>
            )}
            <button
                type="button"
                className={styles.autoLayoutSolve}
                data-apartment-furnish-run
                disabled={!ready}
                onClick={() =>
                    onRun({
                        version: 1,
                        adults: kind === "bedroom" ? sleepers : 0,
                        children: kind === "children" ? sleepers : 0,
                        dressingTable,
                        desks: desk ? 1 : 0,
                    })
                }
            >
                Обставить комнату
            </button>
        </div>
    );
}
