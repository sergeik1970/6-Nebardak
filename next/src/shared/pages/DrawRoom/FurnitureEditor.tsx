import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import {
    getRotatedGeometry,
    type DrawWallSegment,
    type FurnitureDefinition,
    type Rotation,
    type Rect,
} from "@/shared/lib/furniture-planner";
import {
    furnitureBelongsToRoom,
    furnitureEditableInRoom,
    furnitureDefinition,
    furnitureError,
    furnitureConflicts,
    furnitureWallDistances,
    furnitureWallGaps,
    turnsToWall,
    furnitureGeometry,
    furniturePassages,
    passageBlocked,
    rotatedFurnitureCandidates,
    placeFurniture,
    type DrawFurniture,
    type FurnitureRoom,
    type FurnitureWallGap,
} from "./furniture";
import {
    OFFERED_FURNITURE_MENU,
    furnitureMenuOrder,
    featuredFurnitureGroups,
    menuGroupDefinitions,
    searchFurnitureMenu,
} from "./catalog-menu";
import styles from "./furniture.module.scss";
import { isBehindModal, releaseFreeTextFocus, revertDraftOnUndo } from "./plan-keys";
import { byPointer, isTouchFirst } from "./pointer-wording";
import PassageMeasurements from "./PassageMeasurements";
import FurnitureSymbol, { FurnitureThumbnail } from "./FurnitureSymbol";
import { isSchematicFurnitureSource } from "@/shared/lib/furniture-planner/catalog";
import { magnetsFor } from "./snapping";
import {
    dimensionEditLabel,
    dimensionMeasureNames,
    furnitureMovedToWallGap,
    furnitureSizeField,
    type DimensionEditRequest,
} from "./dimension-edit";

const snap = (n: number) => Math.round(n / 10) * 10;
/** Screen pixels a press may wander and still be a click on a size label. */
const CLICK_SLOP_PX = 4;
const SIDE_NAMES = { left: "слева", right: "справа", top: "сверху", bottom: "снизу" };
/** The rail's last row: arranging what already stands in the room. */
const AUTO_LAYOUT = "auto-layout";
/** The rail's footer: the list of keyboard shortcuts. */
const SHORTCUTS = "shortcuts";
/** After «Авторасстановка»: mirroring one half of the room onto the other. */
const SYMMETRY = "symmetry";
const AUTO_TURN_KEY = "stylefinder:furniture-auto-turn";
const SHORTCUT_LIST: [string, string][] = [
    ["R", "Повернуть на 90°"],
    ["E", "Зеркально"],
    ["← ↑ → ↓", "Сдвинуть на 10 мм"],
    ["Shift + стрелка", "Сдвинуть на 100 мм"],
    ["⌘C / Ctrl+C", "Копировать предмет"],
    ["⌘X / Ctrl+X", "Вырезать выделенное рамкой"],
    ["⌘V / Ctrl+V", "Поставить копию"],
    ["Delete", "Удалить предмет"],
    ["Рамка мышью", "Выделить несколько предметов"],
    ["Shift + щелчок", "Поставить несколько одинаковых"],
    ["⌥ / Alt при переносе", "Привязки наоборот: выключить или включить"],
    ["Щелчок по размеру", "Ввести размер или отступ от стены"],
    ["⌘Z / Ctrl+Z", "Отменить"],
    ["Esc", "Снять выбор, отменить перенос"],
];

/** What the planner's undo needs to know about the editor's own gestures. */
export interface FurnitureEditorHandle {
    /** A piece is being dragged: undo waits for the release. */
    dragging: () => boolean;
    /** Puts back a piece held for placing; true if there was one. */
    dropHeldPiece: () => boolean;
    /** Undo or redo moved the plan: forget an unsaved turn, a preview, a note. */
    forgetTransient: () => void;
    /** Takes a copy of a piece in hand, to be placed with a click (Ctrl+V). */
    takeCopy: (piece: DrawFurniture) => void;
    /** The planner's own selection took over: let go of the chosen and held piece. */
    letGo: () => void;
    /** The piece chosen now, so that a Shift frame adds to it. */
    selectedId: () => string | null;
}

function sizeCaptionBounds(item: DrawFurniture, unit: number, bounds?: DOMRect): Rect {
    const geometry = furnitureGeometry(item);
    const label = `${Math.round(geometry.width)} × ${Math.round(geometry.depth)} мм`;
    const width = (label.length * 8 + 12) * unit;
    const left = item.x + (geometry.width - width) / 2;
    return {
        x: bounds ? Math.min(bounds.x + bounds.width - width, Math.max(bounds.x, left)) : left,
        y:
            bounds && item.y < bounds.y + 25 * unit
                ? item.y + geometry.depth + 3 * unit
                : item.y - 24 * unit,
        width,
        depth: 20 * unit,
    };
}
export default function FurnitureEditor({
    boardRef,
    handRef,
    active,
    selectedId,
    setSelectedId,
    onActivate,
    onRoomTap,
    catalogHint,
    roomSignature,
    roomChoices,
    onChooseRoom,
    onHintChange,
    items,
    walls,
    thickness,
    doorObstacles,
    radiatorObstacles,
    room,
    rooms,
    presented = false,
    autoLayout,
    symmetry,
    symmetryAxis = null,
    onChange,
    snapEnabled = true,
    yieldKeys = false,
    groupIds,
    showAllDistances = false,
    onCopy,
    onPieceSelect,
    onEditDimension,
    catalogRequest = 0,
}: {
    /** Bumped to open the catalogue at the room's first section, e.g. by «Редактировать». */
    catalogRequest?: number;
    /** «Привязки»: wall and neighbour magnets and «Автоповорот»; Alt flips them. */
    snapEnabled?: boolean;
    /** A frame selection or a group paste owns Delete, Ctrl+C/X/V and Esc now. */
    yieldKeys?: boolean;
    /** Pieces in the planner's frame selection, marked on the plan. */
    groupIds?: ReadonlySet<string>;
    /** «Размеры до стен» for every piece, not only the chosen one. */
    showAllDistances?: boolean;
    /** Ctrl+C on the chosen piece: the planner keeps the clipboard. */
    onCopy?: (pieces: DrawFurniture[]) => void;
    /** A piece was picked by pointer or Tab: a frame selection lets go. */
    onPieceSelect?: () => void;
    /** A size or wall gap label was clicked: the planner opens its one field. */
    onEditDimension?: (request: DimensionEditRequest) => void;
    boardRef: React.RefObject<SVGSVGElement>;
    handRef?: React.Ref<FurnitureEditorHandle>;
    active: boolean;
    selectedId: string | null;
    setSelectedId: (id: string | null) => void;
    onActivate: () => void;
    onRoomTap: () => void;
    catalogHint: string;
    roomSignature?: string;
    roomChoices: readonly { signature: string; name: string }[];
    onChooseRoom: (signature: string) => void;
    onHintChange: (hint: string) => void;
    items: DrawFurniture[];
    walls: DrawWallSegment[];
    thickness: number;
    doorObstacles: readonly Rect[];
    /** Radiators with the free air in front of them. */
    radiatorObstacles: readonly Rect[];
    /** The result step shows every piece at full strength, read-only. */
    presented?: boolean;
    /** «Авторасстановка» for the room, the catalogue rail's last row. */
    autoLayout?: React.ReactNode;
    /** «Симметрия» for the room, after «Авторасстановка» in the rail. */
    symmetry?: React.ReactNode;
    /** The symmetry axis, drawn on the plan while «Симметрия» is open. */
    symmetryAxis?: { x1: number; y1: number; x2: number; y2: number } | null;
    /** Pieces are placed in this room only; others' furniture stays a quiet layer. */
    room: FurnitureRoom | null;
    rooms: readonly FurnitureRoom[];
    /**
     * `source` names a run of edits that is one undo step, such as
     * "nudge:<id>" for a piece moved with the arrow keys.
     */
    onChange: (items: DrawFurniture[], source?: string) => void;
}) {
    const [board, setBoard] = useState<SVGSVGElement | null>(null);
    const [pending, setPending] = useState<DrawFurniture | null>(null);
    const [reposition, setReposition] = useState<DrawFurniture | null>(null);
    const [preview, setPreview] = useState<DrawFurniture | null>(null);
    const searchInput = useRef<HTMLInputElement>(null);
    const [searchFocused, setSearchFocused] = useState(false);
    const [query, setQuery] = useState("");
    const [section, setSection] = useState<string | null>(null);
    const [message, setMessage] = useState("");
    /** A piece is being dragged: the phone's bottom sheet steps aside meanwhile. */
    const [moving, setMoving] = useState(false);
    const drag = useRef<{
        initial: DrawFurniture;
        start: DOMPoint;
        last: DrawFurniture;
        /** Where the press began on screen: a short wander is still a click. */
        client: { x: number; y: number };
        moved: boolean;
        /** A press on a size label that never became a drag edits the size. */
        onClick?: () => void;
    } | null>(null);
    // «Автоповорот»: a carried piece turns its back to the nearest wall, as in Remplanner.
    const [autoTurn, setAutoTurn] = useState(() => {
        try {
            return localStorage.getItem(AUTO_TURN_KEY) !== "off";
        } catch {
            return true;
        }
    });
    // A piece the person turned with R keeps that turn while it is carried.
    const turnedByHand = useRef(false);
    // Cmd+C keeps a piece here for Cmd+V.
    const clipboard = useRef<DrawFurniture | null>(null);
    const storedSelected = items.find((item) => item.id === selectedId);
    const selected = storedSelected && reposition?.id === selectedId ? reposition : storedSelected;
    useEffect(() => {
        setReposition(null);
    }, [selectedId, active]);
    useEffect(() => {
        setSection(null);
        setQuery("");
        setSearchFocused(false);
    }, [roomSignature, active]);
    const editing = pending ?? selected;
    const hint = !active
        ? ""
        : pending
          ? message || byPointer("Укажите место на плане.", "Коснитесь места на плане.")
          : selected || searchFocused || query.trim()
            ? ""
            : catalogHint;
    useEffect(() => {
        onHintChange(hint);
    }, [hint, onHintChange]);
    useEffect(() => {
        setBoard(boardRef.current);
    }, [boardRef]);
    useEffect(() => {
        if (!active) {
            setSelectedId(null);
            setReposition(null);
            setPending(null);
            setPreview(null);
            setMessage("");
            setSection(null);
            setMoving(false);
            drag.current = null;
        }
    }, [active, setSelectedId]);
    // Undo, auto-layout or a deletion elsewhere took the chosen piece away:
    // nothing may stay chosen that the plan no longer has.
    useEffect(() => {
        if (selectedId && !items.some((item) => item.id === selectedId)) setSelectedId(null);
    }, [items, selectedId, setSelectedId]);
    // «Редактировать» on a furnishing variant: the catalogue opens at the room's
    // first section, with focus on it, once per request.
    const handledCatalogRequest = useRef(catalogRequest);
    const focusSectionOnOpen = useRef<string | null>(null);
    // Bumped with each request, so focus moves even when that section is already open.
    const [sectionFocus, setSectionFocus] = useState(0);
    useEffect(() => {
        if (!active || catalogRequest === handledCatalogRequest.current) return;
        handledCatalogRequest.current = catalogRequest;
        const first = furnitureMenuOrder(room?.kind)[0];
        if (!first) return;
        focusSectionOnOpen.current = first.id;
        setQuery("");
        setSection(first.id);
        setSectionFocus((count) => count + 1);
    }, [active, catalogRequest, room?.kind]);
    // Once the section is on screen: the rail's button where the rail shows;
    // on a phone the open section covers the rail, so its first piece instead.
    useEffect(() => {
        const id = focusSectionOnOpen.current;
        if (!id || section !== id) return;
        focusSectionOnOpen.current = null;
        const rail = document.querySelector<HTMLElement>(`[data-furniture-section='${id}']`);
        const target = rail?.getClientRects().length
            ? rail
            : document.querySelector<HTMLElement>(
                  `[data-furniture-flyout='${id}'] [data-add-furniture]`,
              );
        target?.focus();
    }, [section, sectionFocus]);
    useImperativeHandle(
        handRef,
        () => ({
            dragging: () => drag.current !== null,
            dropHeldPiece: () => {
                if (!pending) return false;
                setPending(null);
                setPreview(null);
                // Reached by the keys and by the «Отменить» button alike.
                setMessage(
                    byPointer(
                        "Предмет убран из руки. Ещё раз «Отменить» (⌘Z или Ctrl+Z) — отменить последнее действие.",
                        "Предмет убран из руки. Ещё раз «Отменить» — отменить последнее действие.",
                    ),
                );
                return true;
            },
            forgetTransient: () => {
                setReposition(null);
                setPreview(null);
                setMessage("");
            },
            takeCopy: (piece) => {
                // As takeInHand below: a copy starts with the automatic turn.
                turnedByHand.current = false;
                setPending({ ...piece, id: "pending-copy", locked: false });
                setSelectedId(null);
                setReposition(null);
                setPreview(null);
                setMessage(
                    byPointer(
                        "Копия в руке. Укажите место на плане. Esc — отмена.",
                        "Копия в руке. Коснитесь свободного места на плане.",
                    ),
                );
            },
            letGo: () => {
                drag.current = null;
                setMoving(false);
                setPending(null);
                setPreview(null);
                setSelectedId(null);
                setReposition(null);
                setMessage("");
            },
            selectedId: () =>
                selectedId && items.some((item) => item.id === selectedId) ? selectedId : null,
        }),
        [items, pending, selectedId, setSelectedId],
    );
    useEffect(() => {
        if (!board || !active || pending) return;
        const clearSelection = (event: PointerEvent) => {
            // Shift starts a frame that adds to the chosen piece: it stays chosen.
            if (event.button !== 0 || event.shiftKey || drag.current) return;
            const target = event.target;
            if (
                target instanceof Element &&
                target.closest("[data-draw-furniture], [data-furniture-keep-selection]")
            )
                return;
            setSelectedId(null);
            setReposition(null);
            setPreview(null);
            setMessage("");
        };
        board.addEventListener("pointerdown", clearSelection, true);
        return () => board.removeEventListener("pointerdown", clearSelection, true);
    }, [board, active, pending, setSelectedId]);
    const point = (clientX: number, clientY: number) => {
        const matrix = board?.getScreenCTM();
        return matrix ? new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse()) : null;
    };
    const error = (item: DrawFurniture) =>
        furnitureError(item, items, walls, thickness, doorObstacles, room, radiatorObstacles);
    const inRoom = (item: DrawFurniture) => !room || furnitureBelongsToRoom(item, room);
    // «Привязки» on: wall and neighbour magnets and «Автоповорот»; Alt flips them
    // for the gesture. Off, the piece follows the 10 mm grid alone.
    const settle = (item: DrawFurniture, alt = false) =>
        placeFurniture(item, items, walls, thickness, {
            magnets: magnetsFor(snapEnabled, alt),
            turn: autoTurn && !turnedByHand.current,
        });
    // Pick up a piece for placing; a new piece starts with the automatic turn.
    const takeInHand = (piece: DrawFurniture) => {
        turnedByHand.current = false;
        setPending(piece);
    };
    const mirror = () => {
        if (!editing || editing.locked) return;
        const next = { ...editing, mirrored: !editing.mirrored };
        if (pending) {
            setPending(next);
            setPreview(null);
        } else update(next);
    };
    /** Saves a change to a piece; false, with a note, when it cannot stand there. */
    const update = (item: DrawFurniture, source?: string): boolean => {
        const stored = items.find((old) => old.id === item.id);
        if (stored?.locked) {
            setMessage("Предмет закреплён. Разблокируйте его для редактирования.");
            return false;
        }
        const reason = error(item);
        if (reason) {
            // A stray stands in no room yet: its steps are kept, as for a turned
            // piece, and saved once it stands free inside the chosen room.
            const stray = Boolean(stored && !inRoom(stored));
            const elsewhere =
                stray && room && !furnitureBelongsToRoom(item, room)
                    ? rooms.find((other) => furnitureBelongsToRoom(item, other))
                    : undefined;
            setMessage(
                elsewhere
                    ? `Это положение не сохранено: предмет попал в «${elsewhere.name}». Чтобы поставить его туда, щёлкните по этой комнате на плане.`
                    : `Это положение не сохранено. ${reason}`,
            );
            if (reposition || stray) setReposition(item);
            return false;
        }
        setReposition(null);
        onChange(
            items.map((old) => (old.id === item.id ? item : old)),
            source,
        );
        setMessage("");
        return true;
    };
    const rotate = () => {
        if (!editing || editing.locked) return;
        const next = { ...editing, rotation: ((editing.rotation + 90) % 360) as Rotation };
        turnedByHand.current = true;
        if (pending) {
            setPending(next);
            setPreview(null);
        } else {
            const rotated = rotatedFurnitureCandidates(editing)[0];
            if (!error(rotated)) update(rotated);
            else {
                setReposition(rotated);
                setPreview(null);
                setMessage(
                    byPointer(
                        "Предмет повёрнут. Перетащите предмет на свободное место. Esc — отменить перестановку.",
                        "Предмет повёрнут. Перетащите его на свободное место.",
                    ),
                );
            }
        }
    };
    useEffect(() => {
        if (!board || !active || !pending) return;
        const candidate = (event: PointerEvent) => {
            const p = point(event.clientX, event.clientY);
            if (!p) return null;
            const geometry = furnitureGeometry(pending);
            return settle(
                {
                    ...pending,
                    x: snap(p.x - geometry.width / 2),
                    y: snap(p.y - geometry.depth / 2),
                },
                event.altKey,
            );
        };
        const move = (event: PointerEvent) => {
            if (event.buttons) return;
            event.stopPropagation();
            setPreview(candidate(event));
        };
        const down = (event: PointerEvent) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            releaseFreeTextFocus();
            const item = candidate(event);
            if (!item) return;
            const reason = error(item);
            if (reason) {
                setMessage(reason);
                return;
            }
            const placed = { ...item, id: `furniture-${crypto.randomUUID()}` };
            onChange([...items, placed]);
            // Shift keeps the same piece in hand for the next spot.
            if (event.shiftKey) {
                setMessage("Предмет добавлен. Укажите следующее место или нажмите Esc.");
                return;
            }
            setSelectedId(placed.id);
            setPending(null);
            setPreview(null);
            setMessage("Предмет добавлен. Потяните его, чтобы переместить.");
        };
        board.addEventListener("pointermove", move, true);
        board.addEventListener("pointerdown", down, true);
        return () => {
            board.removeEventListener("pointermove", move, true);
            board.removeEventListener("pointerdown", down, true);
        };
    });
    useEffect(() => {
        if (!active) return;
        const key = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement;
            // This runs before any dialog sees the key: Delete, R or Ctrl+V
            // pressed in a dialog must not touch the chosen piece behind it.
            if (isBehindModal(target)) return;
            if (target.closest('input,textarea,select,[contenteditable="true"]')) return;
            // A frame selection or a group being pasted: the planner answers the keys.
            if (yieldKeys) return;
            // Cmd+C (Ctrl on Windows) copies the chosen piece into the planner's
            // clipboard; Cmd+V, handled by the planner, takes a copy in hand.
            if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
                if (event.code === "KeyC" && selected && !pending) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    if (onCopy) onCopy([selected]);
                    else clipboard.current = selected;
                    setMessage("Скопировано. ⌘V или Ctrl+V — поставить копию.");
                } else if (event.code === "KeyV" && !onCopy && clipboard.current) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    takeInHand({ ...clipboard.current, id: "pending-copy", locked: false });
                    setSelectedId(null);
                    setReposition(null);
                    setPreview(null);
                    setMessage("Копия в руке. Укажите место на плане. Esc — отмена.");
                }
                return;
            }
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.key === "Escape") {
                event.stopImmediatePropagation();
                drag.current = null;
                setMoving(false);
                setSection(null);
                setPreview(null);
                setPending(null);
                setSelectedId(null);
                setReposition(null);
                setMessage("");
                return;
            }
            if (!editing) return;
            if (
                [
                    "Delete",
                    "Backspace",
                    "r",
                    "R",
                    "к",
                    "К",
                    "e",
                    "E",
                    "у",
                    "У",
                    "ArrowLeft",
                    "ArrowRight",
                    "ArrowUp",
                    "ArrowDown",
                ].includes(event.key)
            ) {
                event.preventDefault();
                event.stopImmediatePropagation();
                if (editing.locked) {
                    setMessage("Предмет закреплён. Разблокируйте его для редактирования.");
                    return;
                }
                if (["r", "R", "к", "К"].includes(event.key)) rotate();
                else if (["e", "E", "у", "У"].includes(event.key)) mirror();
                else if (event.key === "Delete" || event.key === "Backspace") {
                    if (pending) setPending(null);
                    else onChange(items.filter((item) => item.id !== selectedId));
                    setSelectedId(null);
                    setReposition(null);
                    setPreview(null);
                } else if (selected && !pending) {
                    const step = event.shiftKey ? 100 : 10;
                    // Held or tapped arrows in a row are one undo step.
                    update(
                        {
                            ...selected,
                            x:
                                selected.x +
                                (event.key === "ArrowRight"
                                    ? step
                                    : event.key === "ArrowLeft"
                                      ? -step
                                      : 0),
                            y:
                                selected.y +
                                (event.key === "ArrowDown"
                                    ? step
                                    : event.key === "ArrowUp"
                                      ? -step
                                      : 0),
                        },
                        `nudge:${selected.id}`,
                    );
                }
            }
        };
        window.addEventListener("keydown", key, true);
        return () => window.removeEventListener("keydown", key, true);
    });
    /**
     * A press on a piece, or on its size label, picks the piece and may grow
     * into a drag. `onClick` runs when the press never wandered further than
     * a click: a size label then opens its field instead of moving the piece.
     */
    const beginPieceDrag = (
        event: React.PointerEvent<SVGElement>,
        item: DrawFurniture,
        onClick?: () => void,
    ) => {
        if (event.button !== 0 || pending) return;
        onActivate();
        const p = point(event.clientX, event.clientY);
        if (!p) return;
        event.preventDefault();
        event.stopPropagation();
        // Delete, R, the arrows and Ctrl+Z now belong to this piece.
        releaseFreeTextFocus();
        setSelectedId(item.id);
        onPieceSelect?.();
        setMessage(item.locked ? "Предмет закреплён. Разблокируйте его для редактирования." : "");
        if (item.locked) return;
        drag.current = {
            initial: item,
            start: p,
            last: item,
            client: { x: event.clientX, y: event.clientY },
            moved: false,
            onClick,
        };
        turnedByHand.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
    };
    const movePieceDrag = (event: React.PointerEvent<SVGElement>, item: DrawFurniture) => {
        const session = drag.current;
        if (!session || session.initial.id !== item.id) return;
        event.stopPropagation();
        if (
            !session.moved &&
            Math.hypot(event.clientX - session.client.x, event.clientY - session.client.y) <
                CLICK_SLOP_PX
        )
            return;
        session.moved = true;
        const p = point(event.clientX, event.clientY);
        if (!p) return;
        const next = settle(
            {
                ...session.initial,
                x: snap(session.initial.x + p.x - session.start.x),
                y: snap(session.initial.y + p.y - session.start.y),
            },
            event.altKey,
        );
        const reason = error(next);
        // Follow the pointer across obstacles; validate the destination on release.
        session.last = next;
        setMessage(reason ?? "");
        setPreview(next);
        setMoving(true);
    };
    const endPieceDrag = (event: React.PointerEvent<SVGElement>, item: DrawFurniture) => {
        const session = drag.current;
        if (!session || session.initial.id !== item.id) return;
        event.stopPropagation();
        drag.current = null;
        setPreview(null);
        setMoving(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        if (!session.moved) {
            if (session.onClick) session.onClick();
            else if (event.pointerType === "touch") onRoomTap();
            return;
        }
        const { last: next, initial } = session;
        if (next.x !== initial.x || next.y !== initial.y || next.rotation !== initial.rotation)
            update(next);
    };
    const cancelPieceDrag = () => {
        drag.current = null;
        setPreview(null);
        setMoving(false);
    };
    /** The planner's one field, opened over a piece's size label. */
    const editSize = (piece: DrawFurniture, label: "width" | "depth") => {
        if (!onEditDimension) return;
        const geometry = furnitureGeometry(piece);
        const value = Math.round(label === "width" ? geometry.width : geometry.depth);
        onEditDimension({
            key: `furniture-size:${piece.id}:${label}`,
            value,
            label: dimensionMeasureNames({
                type: "furniture-size",
                field: furnitureSizeField(piece.rotation, label),
            }).field,
            at:
                label === "width"
                    ? {
                          x: piece.x + geometry.width / 2,
                          y: piece.y + geometry.depth - 11 * screenUnit,
                      }
                    : {
                          x: piece.x + geometry.width - 11 * screenUnit,
                          y: piece.y + geometry.depth / 2,
                      },
            apply: (next) => {
                const current = items.find((candidate) => candidate.id === piece.id);
                if (!current) return "Этого предмета уже нет на плане.";
                if (current.locked)
                    return "Предмет закреплён. Разблокируйте его для редактирования.";
                if (next < 10 || next > 10000) return "Размер предмета — от 10 до 10 000 мм.";
                const changed = { ...current, [furnitureSizeField(current.rotation, label)]: next };
                const reason = error(changed);
                if (reason) return `С таким размером не помещается. ${reason}`;
                return update(changed) ? null : "Размер не изменён.";
            },
        });
    };
    /** The planner's one field, opened over the gap between a piece and a wall. */
    const editWallGap = (piece: DrawFurniture, gap: FurnitureWallGap) => {
        if (!onEditDimension) return;
        onEditDimension({
            key: `furniture-gap:${piece.id}:${gap.side}`,
            value: Math.round(gap.distance),
            label: `До стены ${SIDE_NAMES[gap.side]}, мм`,
            at:
                gap.axis === "x"
                    ? { x: (gap.from + gap.to) / 2, y: gap.at }
                    : { x: gap.at, y: (gap.from + gap.to) / 2 },
            minimum: 0,
            apply: (next) => {
                const current = items.find((candidate) => candidate.id === piece.id);
                if (!current) return "Этого предмета уже нет на плане.";
                if (current.locked)
                    return "Предмет закреплён. Разблокируйте его для редактирования.";
                const now = furnitureWallGaps(current, walls, thickness).find(
                    (candidate) => candidate.side === gap.side,
                );
                if (!now) return "С этой стороны у предмета больше нет стены.";
                const moved = { ...current, ...furnitureMovedToWallGap(current, now, next) };
                const reason = error(moved);
                if (reason) return `Так предмет не встанет. ${reason}`;
                return update(moved) ? null : "Предмет не сдвинут.";
            },
        });
    };
    const screenUnit = 1 / (board?.getScreenCTM()?.a || 0.1);
    const inspected = active ? preview ?? reposition ?? selected : null;
    const sizedItem =
        active && selected ? (preview?.id === selected.id ? preview : selected) : null;
    const caption = sizedItem
        ? sizeCaptionBounds(sizedItem, screenUnit, board?.viewBox.baseVal)
        : null;
    const symbol = (item: DrawFurniture, ghost = false) => {
        const geometry = furnitureGeometry(item);
        const definition = furnitureDefinition(item.definitionId)!;
        const own = ghost || furnitureEditableInRoom(item, room, rooms);
        // Another room's furniture is judged on its own ground, not this room's;
        // so is a stray off the furniture step, as in the result summary. While
        // furniture is placed, the chosen room judges a stray: it has to come in.
        const judgedHere = ghost || inRoom(item) || (active && own);
        const invalid = Boolean(
            judgedHere
                ? error(item)
                : furnitureError(
                      item,
                      items,
                      walls,
                      thickness,
                      doorObstacles,
                      null,
                      radiatorObstacles,
                  ),
        );
        const editable = active && own && !ghost;
        // The symbol is drawn unflipped and mirrored as a whole.
        const baseGeometry = furnitureGeometry({ ...item, rotation: 0, mirrored: false });
        const transform =
            item.rotation === 90
                ? `translate(${item.depth} 0) rotate(90)`
                : item.rotation === 180
                  ? `translate(${item.width} ${item.depth}) rotate(180)`
                  : item.rotation === 270
                    ? `translate(0 ${item.width}) rotate(270)`
                    : undefined;
        const emphasizeSize = editable && selectedId === item.id;
        return (
            <g
                key={ghost ? "preview" : item.id}
                data-draw-furniture={ghost ? "preview" : item.id}
                data-definition-id={item.definitionId}
                transform={`translate(${item.x} ${item.y})`}
                className={styles.item}
                data-selected={active && selectedId === item.id}
                data-invalid={invalid}
                data-locked={Boolean(item.locked)}
                data-mounting={definition.mounting ?? "floor"}
                style={{
                    pointerEvents: editable && !pending ? "auto" : "none",
                    // Outside the furniture step, or the selected room, pieces stay a quiet layer.
                    opacity: ghost ? 0.65 : editable || presented ? 1 : 0.45,
                    cursor: item.locked ? "pointer" : undefined,
                }}
                data-grouped={groupIds?.has(item.id) ? "true" : undefined}
                role={ghost ? undefined : "button"}
                tabIndex={editable ? 0 : undefined}
                aria-label={ghost ? undefined : definition.label}
                onFocus={() => {
                    onActivate();
                    setSelectedId(item.id);
                    onPieceSelect?.();
                }}
                // Pointer-event handlers: the drag session ref is touched only once an
                // event fires, never while this piece is rendered.
                onPointerDown={(event) => {
                    // eslint-disable-next-line react-hooks/refs
                    if (editable) beginPieceDrag(event, item);
                }}
                // eslint-disable-next-line react-hooks/refs
                onPointerMove={(event) => movePieceDrag(event, item)}
                // eslint-disable-next-line react-hooks/refs
                onPointerUp={(event) => endPieceDrag(event, item)}
                onPointerCancel={(event) => {
                    event.stopPropagation();
                    cancelPieceDrag();
                }}
                onLostPointerCapture={cancelPieceDrag}
            >
                <title>
                    {definition.label} · {item.width} × {item.depth} мм
                </title>
                <g transform={transform}>
                    <g
                        transform={
                            item.mirrored
                                ? `translate(${baseGeometry.width} 0) scale(-1 1)`
                                : undefined
                        }
                    >
                        <FurnitureSymbol
                            definitionId={item.definitionId}
                            rects={baseGeometry.bodyRects}
                            width={baseGeometry.width}
                            depth={baseGeometry.depth}
                        />
                    </g>
                </g>
                {emphasizeSize && caption ? (
                    <g
                        className={styles.selectedSize}
                        aria-hidden="true"
                        pointerEvents="none"
                        transform={`translate(${caption.x + caption.width / 2 - item.x} ${caption.y + caption.depth / 2 - item.y})`}
                    >
                        <rect
                            x={-caption.width / 2}
                            y={-10 * screenUnit}
                            width={caption.width}
                            height={20 * screenUnit}
                            rx={4 * screenUnit}
                        />
                        <text textAnchor="middle" y={4 * screenUnit} fontSize={13 * screenUnit}>
                            <tspan data-furniture-size="width">{Math.round(geometry.width)}</tspan>
                            {" × "}
                            <tspan data-furniture-size="depth">{Math.round(geometry.depth)}</tspan>
                            {" мм"}
                        </text>
                    </g>
                ) : (
                    active &&
                    own &&
                    // Upper units overlie base units: their sizes show when selected.
                    (definition.mounting !== "upper" || selectedId === item.id || ghost) && (
                        // Plan dimensions follow the oriented footprint in millimetres.
                        <g
                            className={styles.sizeLabels}
                            data-compact={
                                Math.min(geometry.width, geometry.depth) < 32 * screenUnit
                            }
                            style={{ fontSize: 12 * screenUnit }}
                        >
                            <text
                                data-furniture-size="width"
                                x={geometry.width / 2}
                                y={geometry.depth - 7 * screenUnit}
                                textAnchor="middle"
                            >
                                {Math.round(geometry.width)}
                            </text>
                            <text
                                data-furniture-size="depth"
                                transform={`translate(${geometry.width - 7 * screenUnit} ${geometry.depth / 2}) rotate(-90)`}
                                textAnchor="middle"
                            >
                                {Math.round(geometry.depth)}
                            </text>
                        </g>
                    )
                )}
            </g>
        );
    };
    const conflicts = inspected
        ? furnitureConflicts(
              inspected,
              items,
              walls,
              thickness,
              doorObstacles,
              room,
              radiatorObstacles,
          )
        : [];
    // What stands on the plan right now, the piece being moved where it is moved to.
    const shown = [
        ...items.map((item) =>
            preview?.id === item.id && !pending
                ? preview
                : reposition?.id === item.id && selectedId === item.id
                  ? reposition
                  : item,
        ),
        ...(pending && preview ? [preview] : []),
    ];
    // Passages are a warning, not a ban: shown for the room's every piece.
    const passages = active ? furniturePassages(shown.filter(inRoom), walls, thickness) : [];
    const blockedPassages = passages.filter(passageBlocked);
    const passageWarnings = inspected
        ? blockedPassages.map((passage, index) => {
              const owner = shown.find((item) => item.id === passage.itemId);
              const name = owner ? furnitureDefinition(owner.definitionId)?.label : "";
              return {
                  number: index + 1,
                  text: `${passage.label}${passage.itemId === inspected.id ? "" : ` у «${name}»`}: свободно ${passage.free} мм из ${passage.need}.`,
              };
          })
        : [];
    const distances =
        selected && !pending && !preview && !reposition
            ? furnitureWallDistances(selected, walls, thickness)
            : [];
    const sideLabels = { left: "Слева", right: "Справа", top: "Сверху", bottom: "Снизу" };
    // A finger needs a 44 px target; a mouse makes do with the label itself.
    const targetPx = isTouchFirst() ? 44 : 22;
    // Dimension lines from a piece to the walls around it, «like doors have»:
    // the chosen piece, live while it is carried, or every piece with
    // «Размеры до стен» switched on.
    const gapPieces = showAllDistances ? shown : inspected ? [inspected] : [];
    const gapEditable = (piece: DrawFurniture) =>
        Boolean(onEditDimension) &&
        active &&
        !pending &&
        !moving &&
        !piece.locked &&
        preview?.id !== piece.id &&
        reposition?.id !== piece.id &&
        items.some((item) => item.id === piece.id) &&
        furnitureEditableInRoom(piece, room, rooms);
    // The chosen piece's size labels open the planner's field on a click. Not
    // while a refused turn waits to be carried to a free spot: those labels
    // describe the turned piece, the plan still holds the unturned one.
    const sizeTargetPiece =
        onEditDimension &&
        active &&
        selected &&
        !pending &&
        !moving &&
        !selected.locked &&
        reposition?.id !== selected.id
            ? selected
            : null;
    const labelWidth = (value: number) => (String(value).length * 7 + 14) * screenUnit;
    const layerHost =
        board?.querySelector<SVGGElement>("[data-draw-furniture-host='true']") ?? board;
    const featuredGroup = featuredFurnitureGroups.find((group) => group.featuredIn === room?.kind);
    const openSection = OFFERED_FURNITURE_MENU.find((menuSection) => menuSection.id === section);
    const autoLayoutOpen = section === AUTO_LAYOUT && Boolean(autoLayout);
    const shortcutsOpen = section === SHORTCUTS;
    const symmetryOpen = section === SYMMETRY && Boolean(symmetry);
    const flyoutOpen = Boolean(
        query.trim() || openSection || autoLayoutOpen || shortcutsOpen || symmetryOpen,
    );
    const furnitureButton = (definition: FurnitureDefinition) => {
        const geometry = getRotatedGeometry(definition, 0);
        return (
            <button
                key={definition.id}
                type="button"
                className={styles.railButton}
                data-add-furniture={definition.id}
                aria-pressed={pending?.definitionId === definition.id}
                onClick={() => {
                    takeInHand({
                        id: "pending",
                        definitionId: definition.id,
                        x: 0,
                        y: 0,
                        width: geometry.width,
                        depth: geometry.depth,
                        rotation: 0,
                    });
                    setSelectedId(null);
                    setReposition(null);
                    setPreview(null);
                    setMessage("");
                    // The menu and the search step aside once a piece is chosen, as in Remplanner.
                    setSection(null);
                    setQuery("");
                }}
            >
                <FurnitureThumbnail definition={definition} />
                <span className={styles.railCopy}>
                    <b>{definition.label}</b>
                    <small>
                        {geometry.width} × {geometry.depth} мм
                    </small>
                </span>
            </button>
        );
    };
    const roomTitle = <span data-furniture-room>{room?.name ?? "Каталог мебели"}</span>;
    const roomPicker =
        roomChoices.length > 1 ? (
            <label className={styles.roomPicker}>
                {roomTitle}
                <span aria-hidden="true">▾</span>
                <select
                    aria-label="Выбрать помещение"
                    value={roomSignature}
                    onChange={(event) => {
                        setPending(null);
                        setPreview(null);
                        setReposition(null);
                        setMessage("");
                        onChooseRoom(event.currentTarget.value);
                    }}
                >
                    {roomChoices.map((choice) => (
                        <option key={choice.signature} value={choice.signature}>
                            {choice.name}
                        </option>
                    ))}
                </select>
            </label>
        ) : (
            roomTitle
        );
    return (
        <>
            {layerHost &&
                createPortal(
                    <g data-draw-furniture-layer="true">
                        {active && symmetryOpen && symmetryAxis && (
                            <line
                                className={styles.symmetryAxisLine}
                                data-furniture-symmetry-axis="true"
                                pointerEvents="none"
                                aria-hidden="true"
                                {...symmetryAxis}
                            />
                        )}
                        <g pointerEvents="none" aria-hidden="true" data-furniture-passages="true">
                            {passages.map((passage, index) => {
                                const blocked = passageBlocked(passage);
                                return (
                                    <g
                                        key={`${passage.itemId}-${index}`}
                                        className={styles.passage}
                                        data-furniture-passage={passage.itemId}
                                        data-passage-blocked={blocked}
                                    >
                                        <rect
                                            x={passage.rect.x}
                                            y={passage.rect.y}
                                            width={passage.rect.width}
                                            height={passage.rect.depth}
                                        />
                                    </g>
                                );
                            })}
                        </g>
                        {[...items]
                            .sort(
                                (first, second) =>
                                    Number(
                                        furnitureDefinition(first.definitionId)?.mounting ===
                                            "upper",
                                    ) -
                                    Number(
                                        furnitureDefinition(second.definitionId)?.mounting ===
                                            "upper",
                                    ),
                            )
                            .map((item) =>
                                symbol(
                                    preview?.id === item.id && !pending
                                        ? preview
                                        : reposition?.id === item.id && selectedId === item.id
                                          ? reposition
                                          : item,
                                ),
                            )}
                        {pending && preview && symbol(preview, true)}
                        {gapPieces.length > 0 && (
                            <g data-furniture-wall-distances="true">
                                {gapPieces.flatMap((piece) => {
                                    const editableGap = gapEditable(piece);
                                    return furnitureWallGaps(piece, walls, thickness)
                                        .filter((gap) => gap.distance >= 1)
                                        .map((gap) => {
                                            const value = Math.round(gap.distance);
                                            const middle = (gap.from + gap.to) / 2;
                                            const horizontal = gap.axis === "x";
                                            const tick = 5 * screenUnit;
                                            const label = horizontal
                                                ? { x: middle, y: gap.at }
                                                : { x: gap.at, y: middle };
                                            const width = labelWidth(value);
                                            const height = 16 * screenUnit;
                                            const hitWidth = Math.max(width, targetPx * screenUnit);
                                            const hitHeight = Math.max(
                                                height,
                                                targetPx * screenUnit,
                                            );
                                            const end = (along: number) =>
                                                horizontal
                                                    ? {
                                                          x1: along,
                                                          y1: gap.at - tick,
                                                          x2: along,
                                                          y2: gap.at + tick,
                                                      }
                                                    : {
                                                          x1: gap.at - tick,
                                                          y1: along,
                                                          x2: gap.at + tick,
                                                          y2: along,
                                                      };
                                            return (
                                                <g
                                                    key={`${piece.id}-${gap.side}`}
                                                    className={styles.wallGap}
                                                    data-furniture-wall-distance={gap.side}
                                                    data-furniture-wall-distance-of={piece.id}
                                                    data-furniture-wall-distance-mm={value}
                                                >
                                                    <g aria-hidden="true" pointerEvents="none">
                                                        <line
                                                            {...(horizontal
                                                                ? {
                                                                      x1: gap.from,
                                                                      y1: gap.at,
                                                                      x2: gap.to,
                                                                      y2: gap.at,
                                                                  }
                                                                : {
                                                                      x1: gap.at,
                                                                      y1: gap.from,
                                                                      x2: gap.at,
                                                                      y2: gap.to,
                                                                  })}
                                                        />
                                                        <line {...end(gap.from)} />
                                                        <line {...end(gap.to)} />
                                                    </g>
                                                    <g
                                                        className={styles.wallGapLabel}
                                                        data-furniture-keep-selection
                                                        data-furniture-wall-distance-label={
                                                            gap.side
                                                        }
                                                        // The planner's field gives the focus back by this key.
                                                        data-dimension-edit-key={
                                                            editableGap
                                                                ? `furniture-gap:${piece.id}:${gap.side}`
                                                                : undefined
                                                        }
                                                        role={editableGap ? "button" : undefined}
                                                        tabIndex={editableGap ? 0 : undefined}
                                                        aria-label={
                                                            editableGap
                                                                ? dimensionEditLabel(
                                                                      value,
                                                                      `расстояние до стены ${SIDE_NAMES[gap.side]}`,
                                                                  )
                                                                : undefined
                                                        }
                                                        aria-hidden={editableGap ? undefined : true}
                                                        style={{
                                                            pointerEvents: editableGap
                                                                ? "auto"
                                                                : "none",
                                                        }}
                                                        onPointerDown={(event) => {
                                                            // The middle button still pans from here.
                                                            if (!editableGap || event.button !== 0)
                                                                return;
                                                            // A click on the number, not a pan or a frame.
                                                            event.preventDefault();
                                                            event.stopPropagation();
                                                        }}
                                                        onClick={() => {
                                                            if (editableGap)
                                                                editWallGap(piece, gap);
                                                        }}
                                                        onKeyDown={(event) => {
                                                            if (
                                                                editableGap &&
                                                                (event.key === "Enter" ||
                                                                    event.key === " ")
                                                            ) {
                                                                event.preventDefault();
                                                                editWallGap(piece, gap);
                                                            }
                                                        }}
                                                    >
                                                        <rect
                                                            className={styles.wallGapHit}
                                                            x={label.x - hitWidth / 2}
                                                            y={label.y - hitHeight / 2}
                                                            width={hitWidth}
                                                            height={hitHeight}
                                                        />
                                                        <rect
                                                            className={styles.wallGapKnockout}
                                                            x={label.x - width / 2}
                                                            y={label.y - height / 2}
                                                            width={width}
                                                            height={height}
                                                            rx={3 * screenUnit}
                                                        />
                                                        <text
                                                            x={label.x}
                                                            y={label.y}
                                                            fontSize={11 * screenUnit}
                                                            textAnchor="middle"
                                                            dominantBaseline="central"
                                                        >
                                                            {value}
                                                        </text>
                                                    </g>
                                                </g>
                                            );
                                        });
                                })}
                            </g>
                        )}
                        {sizeTargetPiece &&
                            (() => {
                                const piece = sizeTargetPiece;
                                const geometry = furnitureGeometry(piece);
                                const definition = furnitureDefinition(piece.definitionId);
                                if (!definition) return null;
                                const across = targetPx * screenUnit;
                                return (
                                    <g data-furniture-size-targets={piece.id}>
                                        {(["width", "depth"] as const).map((label) => {
                                            const value = Math.round(
                                                label === "width" ? geometry.width : geometry.depth,
                                            );
                                            const along = Math.max(labelWidth(value), across);
                                            const box =
                                                label === "width"
                                                    ? {
                                                          x:
                                                              piece.x +
                                                              geometry.width / 2 -
                                                              along / 2,
                                                          y:
                                                              piece.y +
                                                              geometry.depth -
                                                              11 * screenUnit -
                                                              across / 2,
                                                          width: along,
                                                          height: across,
                                                      }
                                                    : {
                                                          x:
                                                              piece.x +
                                                              geometry.width -
                                                              11 * screenUnit -
                                                              across / 2,
                                                          y:
                                                              piece.y +
                                                              geometry.depth / 2 -
                                                              along / 2,
                                                          width: across,
                                                          height: along,
                                                      };
                                            return (
                                                <rect
                                                    key={label}
                                                    className={styles.sizeTarget}
                                                    data-furniture-keep-selection
                                                    data-furniture-size-edit={label}
                                                    data-dimension-edit-key={`furniture-size:${piece.id}:${label}`}
                                                    role="button"
                                                    tabIndex={0}
                                                    aria-label={dimensionEditLabel(
                                                        value,
                                                        dimensionMeasureNames({
                                                            type: "furniture-size",
                                                            field: furnitureSizeField(
                                                                piece.rotation,
                                                                label,
                                                            ),
                                                        }).action,
                                                    )}
                                                    {...box}
                                                    onPointerDown={(event) =>
                                                        beginPieceDrag(event, piece, () =>
                                                            editSize(piece, label),
                                                        )
                                                    }
                                                    onPointerMove={(event) =>
                                                        movePieceDrag(event, piece)
                                                    }
                                                    onPointerUp={(event) =>
                                                        endPieceDrag(event, piece)
                                                    }
                                                    onPointerCancel={cancelPieceDrag}
                                                    onLostPointerCapture={cancelPieceDrag}
                                                    onKeyDown={(event) => {
                                                        if (
                                                            event.key === "Enter" ||
                                                            event.key === " "
                                                        ) {
                                                            event.preventDefault();
                                                            editSize(piece, label);
                                                        }
                                                    }}
                                                />
                                            );
                                        })}
                                    </g>
                                );
                            })()}
                        {/* What is left of a blocked passage reads over the pieces in it. */}
                        <g pointerEvents="none" aria-hidden="true" className={styles.passage}>
                            {passages.filter(passageBlocked).map((passage, index) => (
                                <text
                                    key={`${passage.itemId}-${index}`}
                                    data-furniture-passage-free={passage.itemId}
                                    x={passage.rect.x + passage.rect.width / 2}
                                    y={passage.rect.y + passage.rect.depth / 2}
                                    fontSize={11 * screenUnit}
                                    textAnchor="middle"
                                    dominantBaseline="middle"
                                >
                                    {Math.round(passage.free)} из {Math.round(passage.need)} мм
                                </text>
                            ))}
                        </g>
                        <g pointerEvents="none" aria-hidden="true" data-furniture-conflicts="true">
                            {conflicts.map((conflict, index) => (
                                <rect
                                    key={index}
                                    data-furniture-conflict={conflict.kind}
                                    x={conflict.rect.x}
                                    y={conflict.rect.y}
                                    width={conflict.rect.width}
                                    height={conflict.rect.depth}
                                    fill="#d13c2926"
                                    stroke="#bd3424"
                                    strokeWidth={2}
                                    strokeDasharray="6 4"
                                    vectorEffect="non-scaling-stroke"
                                />
                            ))}
                            {inspected && conflicts.length > 0 && (
                                <g
                                    transform={`translate(${inspected.x} ${inspected.y - 32 * screenUnit})`}
                                >
                                    <rect
                                        width={245 * screenUnit}
                                        height={26 * screenUnit}
                                        rx={4 * screenUnit}
                                        fill="#fff8f3"
                                        stroke="#bd3424"
                                        strokeWidth={screenUnit}
                                    />
                                    <text
                                        x={8 * screenUnit}
                                        y={17 * screenUnit}
                                        fontSize={12 * screenUnit}
                                        fill="#8f271c"
                                    >
                                        {conflicts[0].kind === "door"
                                            ? "Освободите проход перед дверью"
                                            : conflicts[0].kind === "wall"
                                              ? "Предмет пересекает стену"
                                              : conflicts[0].kind === "room"
                                                ? "За пределами выбранной комнаты"
                                                : conflicts[0].kind === "radiator"
                                                  ? "Закрывает радиатор"
                                                  : "Место занято другой мебелью"}
                                    </text>
                                </g>
                            )}
                        </g>
                    </g>,
                    layerHost,
                )}
            {board &&
                blockedPassages.length > 0 &&
                createPortal(
                    <PassageMeasurements
                        passages={blockedPassages}
                        unit={screenUnit}
                        bounds={board.viewBox.baseVal}
                        caption={caption}
                    />,
                    board.querySelector("[data-passage-measurements-host]") ?? board,
                )}
            {active && (
                <aside
                    className={styles.furniture}
                    aria-label="Мебель на чертеже"
                    data-editing={Boolean(editing)}
                    data-flyout-open={flyoutOpen}
                    data-moving={moving}
                    data-draw-room-bottom-sheet
                    data-section-open={Boolean(
                        (openSection || autoLayoutOpen || shortcutsOpen || symmetryOpen) &&
                            !query.trim(),
                    )}
                    data-searching={Boolean(query.trim())}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    {/* Sections in a dark rail, like the doors and windows step. */}
                    <nav
                        key={roomSignature}
                        className={styles.rail}
                        aria-label="Разделы каталога"
                        data-open={Boolean(
                            openSection ||
                                autoLayoutOpen ||
                                shortcutsOpen ||
                                symmetryOpen ||
                                query.trim(),
                        )}
                    >
                        <div className={styles.railIntro}>
                            {!editing && roomPicker}
                            <button
                                type="button"
                                className={styles.railKeys}
                                data-furniture-shortcuts
                                aria-expanded={shortcutsOpen}
                                aria-label="Быстрые клавиши"
                                title="Быстрые клавиши"
                                onClick={() => {
                                    setQuery("");
                                    setSection(shortcutsOpen ? null : SHORTCUTS);
                                }}
                            >
                                <svg viewBox="0 0 26 26" aria-hidden="true">
                                    <rect x="2" y="7" width="22" height="13" rx="2" />
                                    <path d="M6 11h2M10 11h2M14 11h2M18 11h2M8 15h10" />
                                </svg>
                                Клавиши
                            </button>
                        </div>
                        {/* The magnifier shows in the folded rail; the field opens with it. */}
                        <label className={styles.railSearch}>
                            <svg
                                className={styles.thumbnail}
                                viewBox="0 0 26 26"
                                aria-hidden="true"
                            >
                                <circle cx="11" cy="11" r="7" />
                                <path d="m16 16 6 6" />
                            </svg>
                            <input
                                ref={searchInput}
                                aria-label="Поиск мебели"
                                placeholder="Найти мебель"
                                value={query}
                                onFocus={() => setSearchFocused(true)}
                                onBlur={() => setSearchFocused(false)}
                                onChange={(event) => {
                                    setQuery(event.target.value);
                                    setSection(null);
                                }}
                            />
                        </label>
                        {featuredGroup && !editing && !flyoutOpen && (
                            <section
                                className={styles.featuredGroup}
                                aria-label={featuredGroup.label}
                            >
                                <h3>{featuredGroup.label}</h3>
                                <div>
                                    {menuGroupDefinitions(featuredGroup).map(furnitureButton)}
                                </div>
                            </section>
                        )}
                        {furnitureMenuOrder(room?.kind).map((menuSection) => (
                            <button
                                key={menuSection.id}
                                type="button"
                                className={styles.railButton}
                                data-furniture-section={menuSection.id}
                                data-furniture-section-items={menuSection.groups
                                    .flatMap((group) => group.ids)
                                    .join(" ")}
                                aria-expanded={openSection?.id === menuSection.id}
                                onClick={() => {
                                    setQuery("");
                                    setSection(
                                        openSection?.id === menuSection.id ? null : menuSection.id,
                                    );
                                }}
                            >
                                <FurnitureThumbnail
                                    definition={furnitureDefinition(menuSection.icon)!}
                                />
                                <span className={styles.railCopy}>
                                    <b>{menuSection.label}</b>
                                    <small>
                                        {menuSection.groups.map((group) => group.label).join(", ")}
                                    </small>
                                </span>
                            </button>
                        ))}
                        {autoLayout && (
                            <button
                                type="button"
                                className={styles.railButton}
                                data-furniture-auto-layout
                                aria-expanded={autoLayoutOpen}
                                onClick={() => {
                                    setQuery("");
                                    setSection(autoLayoutOpen ? null : AUTO_LAYOUT);
                                }}
                            >
                                <svg
                                    className={styles.thumbnail}
                                    viewBox="0 0 26 26"
                                    aria-hidden="true"
                                >
                                    <path d="M4 22 16 10M14 8l4 4" />
                                    <path d="M19 2.5v4M17 4.5h4M22.5 10v3M21 11.5h3M9.5 3v3M8 4.5h3" />
                                </svg>
                                <span className={styles.railCopy}>
                                    <b>Авторасстановка</b>
                                    <small>Переставить мебель этой комнаты</small>
                                </span>
                            </button>
                        )}
                        {symmetry && (
                            <button
                                type="button"
                                className={styles.railButton}
                                data-furniture-symmetry
                                aria-expanded={symmetryOpen}
                                onClick={() => {
                                    setQuery("");
                                    setSection(symmetryOpen ? null : SYMMETRY);
                                }}
                            >
                                <svg
                                    className={styles.thumbnail}
                                    viewBox="0 0 26 26"
                                    aria-hidden="true"
                                >
                                    <path d="M13 2v22" strokeDasharray="3 2" />
                                    <path d="M10 6 3 19h7Z" />
                                    <path d="m16 6 7 13h-7Z" />
                                </svg>
                                <span className={styles.railCopy}>
                                    <b>Симметрия</b>
                                    <small>Отразить половину комнаты</small>
                                </span>
                            </button>
                        )}
                    </nav>
                    {query.trim() ? (
                        <div
                            className={styles.flyout}
                            role="region"
                            aria-label="Найденная мебель"
                            data-furniture-search
                        >
                            <header>
                                <b>Поиск</b>
                                <button
                                    type="button"
                                    aria-label="Закрыть поиск"
                                    onClick={() => setQuery("")}
                                >
                                    ×
                                </button>
                            </header>
                            {searchFurnitureMenu(query).map(furnitureButton)}
                            {searchFurnitureMenu(query).length === 0 && <p>Ничего не найдено.</p>}
                        </div>
                    ) : shortcutsOpen ? (
                        <div
                            className={styles.flyout}
                            role="region"
                            aria-label="Быстрые клавиши"
                            data-furniture-flyout={SHORTCUTS}
                        >
                            <header>
                                <b>Быстрые клавиши</b>
                                <button
                                    type="button"
                                    aria-label="Закрыть раздел"
                                    onClick={() => setSection(null)}
                                >
                                    ×
                                </button>
                            </header>
                            <dl className={styles.shortcuts}>
                                {SHORTCUT_LIST.map(([keys, action]) => (
                                    <div key={keys}>
                                        <dt>
                                            <kbd>{keys}</kbd>
                                        </dt>
                                        <dd>{action}</dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    ) : symmetryOpen ? (
                        <div
                            className={styles.flyout}
                            role="region"
                            aria-label="Симметрия"
                            data-furniture-flyout={SYMMETRY}
                        >
                            <header>
                                <b>Симметрия</b>
                                <button
                                    type="button"
                                    aria-label="Закрыть раздел"
                                    onClick={() => setSection(null)}
                                >
                                    ×
                                </button>
                            </header>
                            {symmetry}
                        </div>
                    ) : autoLayoutOpen ? (
                        <div
                            className={styles.flyout}
                            role="region"
                            aria-label="Авторасстановка"
                            data-furniture-flyout={AUTO_LAYOUT}
                        >
                            <header>
                                <b>Авторасстановка</b>
                                <button
                                    type="button"
                                    aria-label="Закрыть раздел"
                                    onClick={() => setSection(null)}
                                >
                                    ×
                                </button>
                            </header>
                            {autoLayout}
                        </div>
                    ) : (
                        openSection && (
                            // Like Remplanner: the section's groups open beside the rail.
                            <div
                                className={styles.flyout}
                                role="region"
                                aria-label={openSection.label}
                                data-furniture-flyout={openSection.id}
                            >
                                <header>
                                    <b>{openSection.label}</b>
                                    <button
                                        type="button"
                                        aria-label="Закрыть раздел"
                                        onClick={() => setSection(null)}
                                    >
                                        ×
                                    </button>
                                </header>
                                {openSection.groups.map((group) => (
                                    <section key={group.label}>
                                        <h3>{group.label}</h3>
                                        {menuGroupDefinitions(group).map(furnitureButton)}
                                    </section>
                                ))}
                            </div>
                        )
                    )}
                    {/* The piece's parameters, as Remplanner shows them: only while one is chosen. */}
                    {editing ? (
                        <div className={styles.panel} data-plan-fields="true">
                            <header>
                                <b>{furnitureDefinition(editing.definitionId)?.label}</b>
                                <button onClick={rotate} disabled={Boolean(editing.locked)}>
                                    Повернуть ↻
                                </button>
                                {!pending && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            takeInHand({
                                                ...editing,
                                                id: "pending-copy",
                                                locked: false,
                                            });
                                            setSelectedId(null);
                                            setReposition(null);
                                            setPreview(null);
                                            setMessage(
                                                byPointer(
                                                    "Копия готова. Укажите свободное место на плане. Esc — отмена.",
                                                    "Копия готова. Коснитесь свободного места на плане.",
                                                ),
                                            );
                                        }}
                                    >
                                        Копировать
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className={styles.backToCatalogue}
                                    onClick={() => {
                                        flushSync(() => {
                                            setPending(null);
                                            setSelectedId(null);
                                            setReposition(null);
                                            setPreview(null);
                                            setMessage("");
                                            setQuery("");
                                            setSection(null);
                                        });
                                        searchInput.current?.focus({ preventScroll: true });
                                    }}
                                >
                                    К каталогу
                                </button>
                            </header>
                            {roomChoices.length > 1 && roomPicker}
                            {passageWarnings.length > 0 && (
                                <ul
                                    className={styles.passageWarnings}
                                    data-furniture-passage-warning
                                >
                                    {passageWarnings.map((warning) => (
                                        <li key={warning.number}>
                                            <span>{warning.number}</span>
                                            {warning.text}
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {editing && (
                                <section className={styles.properties}>
                                    {isSchematicFurnitureSource(
                                        furnitureDefinition(editing.definitionId)!.source,
                                    ) && (
                                        <small>
                                            Типовые габариты. Уточните размеры вашего предмета
                                            {editing.definitionId.startsWith("dining-")
                                                ? ": вместе со стульями"
                                                : editing.definitionId.startsWith("desk")
                                                  ? ": вместе со стулом"
                                                  : ""}
                                            .
                                        </small>
                                    )}
                                    {furnitureDefinition(editing.definitionId)?.sizes && (
                                        <div
                                            className={styles.presets}
                                            role="group"
                                            aria-label="Типовые размеры"
                                        >
                                            {furnitureDefinition(editing.definitionId)!.sizes!.map(
                                                ({ width, depth }) => (
                                                    <button
                                                        key={`${width}x${depth}`}
                                                        type="button"
                                                        data-furniture-preset={`${width}x${depth}`}
                                                        disabled={Boolean(editing.locked)}
                                                        aria-pressed={
                                                            editing.width === width &&
                                                            editing.depth === depth
                                                        }
                                                        onClick={() => {
                                                            const next = {
                                                                ...editing,
                                                                width,
                                                                depth,
                                                            };
                                                            if (pending) {
                                                                setPending(next);
                                                                setPreview(null);
                                                            } else update(next);
                                                        }}
                                                    >
                                                        {width} × {depth}
                                                    </button>
                                                ),
                                            )}
                                        </div>
                                    )}
                                    <div className={styles.sizes}>
                                        {(["width", "depth"] as const).map((field) => (
                                            <label key={`${editing.id}-${field}`}>
                                                {field === "width" ? "Ширина, мм" : "Глубина, мм"}
                                                <input
                                                    key={`${editing.id}-${editing[field]}`}
                                                    type="number"
                                                    min={10}
                                                    max={10000}
                                                    step={10}
                                                    disabled={Boolean(editing.locked)}
                                                    defaultValue={editing[field]}
                                                    onBlur={(event) => {
                                                        const value = Number(event.target.value);
                                                        if (
                                                            !Number.isFinite(value) ||
                                                            value < 10 ||
                                                            value > 10000
                                                        ) {
                                                            event.target.value = String(
                                                                editing[field],
                                                            );
                                                            return;
                                                        }
                                                        const next = { ...editing, [field]: value };
                                                        if (pending) {
                                                            setPending(next);
                                                            setPreview(null);
                                                        } else {
                                                            update(next);
                                                            if (error(next))
                                                                event.target.value = String(
                                                                    editing[field],
                                                                );
                                                        }
                                                    }}
                                                    onKeyDown={(event) => {
                                                        if (event.key === "Enter")
                                                            event.currentTarget.blur();
                                                        // Typed but not applied: Ctrl+Z drops the typing first.
                                                        else
                                                            revertDraftOnUndo(
                                                                event,
                                                                event.currentTarget.defaultValue,
                                                            );
                                                    }}
                                                />
                                            </label>
                                        ))}
                                    </div>
                                    {distances.length > 0 && (
                                        <fieldset className={styles.distances}>
                                            <legend>До стен, мм</legend>
                                            <div className={styles.sizes}>
                                                {distances.map((entry) => (
                                                    <label key={entry.side}>
                                                        {sideLabels[entry.side]}
                                                        <input
                                                            aria-label={`До стены ${sideLabels[entry.side].toLowerCase()}, мм`}
                                                            key={`${selected!.id}-${entry.distance}-${entry.side}`}
                                                            type="number"
                                                            disabled={Boolean(editing.locked)}
                                                            min={0}
                                                            step={10}
                                                            defaultValue={Math.round(
                                                                entry.distance,
                                                            )}
                                                            onBlur={(event) => {
                                                                const value = Number(
                                                                    event.target.value,
                                                                );
                                                                if (
                                                                    !event.target.value.trim() ||
                                                                    !Number.isFinite(value) ||
                                                                    value < 0
                                                                ) {
                                                                    event.target.value = String(
                                                                        Math.round(entry.distance),
                                                                    );
                                                                    return;
                                                                }
                                                                const next = {
                                                                    ...selected!,
                                                                    [entry.axis]:
                                                                        selected![entry.axis] +
                                                                        entry.direction *
                                                                            (value -
                                                                                entry.distance),
                                                                };
                                                                update(next);
                                                                if (error(next))
                                                                    event.target.value = String(
                                                                        Math.round(entry.distance),
                                                                    );
                                                            }}
                                                            onKeyDown={(event) => {
                                                                if (event.key === "Enter")
                                                                    event.currentTarget.blur();
                                                                else
                                                                    revertDraftOnUndo(
                                                                        event,
                                                                        event.currentTarget
                                                                            .defaultValue,
                                                                    );
                                                            }}
                                                        />
                                                    </label>
                                                ))}
                                            </div>
                                        </fieldset>
                                    )}
                                    <div className={styles.actions}>
                                        <button
                                            onClick={mirror}
                                            disabled={Boolean(editing.locked)}
                                            aria-pressed={Boolean(editing.mirrored)}
                                        >
                                            Зеркально ⇋
                                        </button>
                                        <button
                                            disabled={Boolean(editing.locked)}
                                            onClick={() => {
                                                if (pending) setPending(null);
                                                else
                                                    onChange(
                                                        items.filter(
                                                            (item) => item.id !== selectedId,
                                                        ),
                                                    );
                                                setSelectedId(null);
                                                setReposition(null);
                                                setPreview(null);
                                            }}
                                        >
                                            {pending ? "Отменить" : "Удалить"}
                                        </button>
                                    </div>
                                    {!pending && (
                                        <div className={styles.actions}>
                                            <button
                                                aria-pressed={Boolean(editing.locked)}
                                                disabled={Boolean(reposition)}
                                                onClick={() => {
                                                    onChange(
                                                        items.map((item) =>
                                                            item.id === editing.id
                                                                ? { ...item, locked: !item.locked }
                                                                : item,
                                                        ),
                                                    );
                                                    setMessage(
                                                        editing.locked
                                                            ? "Предмет разблокирован."
                                                            : "Предмет закреплён. Его нельзя случайно сдвинуть или удалить.",
                                                    );
                                                }}
                                            >
                                                {editing.locked ? "Разблокировать" : "Закрепить"}
                                            </button>
                                        </div>
                                    )}
                                </section>
                            )}
                            {turnsToWall(editing.definitionId) && (
                                <label className={styles.toggle}>
                                    <input
                                        type="checkbox"
                                        id="furniture-auto-turn"
                                        checked={autoTurn}
                                        onChange={(event) => {
                                            setAutoTurn(event.target.checked);
                                            try {
                                                localStorage.setItem(
                                                    AUTO_TURN_KEY,
                                                    event.target.checked ? "on" : "off",
                                                );
                                            } catch {
                                                // A private window keeps the choice for this visit only.
                                            }
                                        }}
                                    />
                                    Автоповорот к стене
                                </label>
                            )}
                            <p role="status">
                                {message ||
                                    (pending
                                        ? byPointer(
                                              "Щёлкните по свободному месту. У стены предмет развернётся и прилипнет к ней. R — поворот, Shift — несколько, Alt — без магнитов, Esc — отмена.",
                                              "Коснитесь свободного места на плане. У стены предмет развернётся и прилипнет к ней.",
                                          )
                                        : byPointer(
                                              "Потяните предмет, чтобы переместить. Alt — без магнитов. R — повернуть, E — зеркально.",
                                              "Потяните предмет пальцем, чтобы переместить.",
                                          ))}
                            </p>
                        </div>
                    ) : (
                        // Nothing chosen: a note such as «вне комнаты» shows over the drawing.
                        message && (
                            <p role="status" className={styles.toast}>
                                {message}
                            </p>
                        )
                    )}
                </aside>
            )}
            {!active && roomChoices.length > 1 && (
                <aside className={styles.furniture} aria-label="Выбор помещения">
                    <div className={styles.unavailablePicker}>{roomPicker}</div>
                </aside>
            )}
        </>
    );
}
