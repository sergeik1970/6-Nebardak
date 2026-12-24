import React, { useEffect, useRef } from "react";
import { BrandLogo } from "@/shared/components/BrandLogo";
import styles from "./furnish-variants.module.scss";

export interface FurnishVariantTab {
    /** Where the main room's main piece stands, e.g. «Кровать у левой стены». */
    label: string;
    /** Pieces on the plan in this variant. */
    pieces: number;
}

const piecesText = (count: number) => {
    const tens = count % 100;
    const ones = count % 10;
    const word =
        tens >= 11 && tens <= 14
            ? "предметов"
            : ones === 1
              ? "предмет"
              : ones >= 2 && ones <= 4
                ? "предмета"
                : "предметов";
    return `${count} ${word}`;
};

/**
 * The variants StilFanya arranged from the test, shown on the plan before
 * anything is saved: tabs to look at each, then choose one, ask for more,
 * edit one by hand or leave the plan as it was.
 */
export default function FurnishVariantsBar({
    variants,
    active,
    onSelect,
    running,
    progress,
    status,
    briefSummary,
    shortfall,
    shortfallOpen = false,
    focusRequest,
    onShowShortfall,
    onChoose,
    onMore,
    onEdit,
    onCancel,
    onEditAnswers,
    onRetakeTest,
    onShake,
    shakeUndoable = false,
    allowNarrowPassage = false,
    onAllowNarrowPassage,
    onAbort,
}: {
    variants: FurnishVariantTab[];
    active: number;
    onSelect: (index: number) => void;
    running: boolean;
    progress: { done: number; total: number; roomName: string } | null;
    /** A line for the person: notes of the brief, «nothing new», an error. */
    status: string;
    briefSummary: string;
    /** Some room did not get everything it asked for. */
    shortfall: boolean;
    /**
     * «Не всё поместилось» is asked for. Written on the bar in the same render
     * as the tabs, while the dialog itself opens an effect later.
     */
    shortfallOpen?: boolean;
    /** Changes when focus should land on the shown variant's tab. */
    focusRequest: number;
    onShowShortfall: () => void;
    onChoose: () => void;
    onMore: () => void;
    onEdit: () => void;
    onCancel: () => void;
    onEditAnswers: () => void;
    /** «Пройти тест заново»: the family test from the start, then new variants. */
    onRetakeTest: () => void;
    /** «Встряхнуть»: new variants from other catalogue pieces and spots. */
    onShake: () => void;
    /** The variants on show came from «Встряхнуть»: Ctrl+Z brings the earlier ones back. */
    shakeUndoable?: boolean;
    /** «Разрешить проходы 600 мм»: narrower passages where 700 mm does not fit. */
    allowNarrowPassage?: boolean;
    onAllowNarrowPassage: (allow: boolean) => void;
    onAbort: () => void;
}) {
    const tabs = useRef<(HTMLButtonElement | null)[]>([]);
    const region = useRef<HTMLElement>(null);
    useEffect(() => {
        if (!focusRequest) return;
        (tabs.current[active] ?? region.current)?.focus();
        // Only a new request moves focus; switching tabs keeps it where the person is.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusRequest]);
    const shown = variants[active];
    const select = (index: number) => {
        const next = (index + variants.length) % variants.length;
        onSelect(next);
        tabs.current[next]?.focus();
    };

    return (
        <section
            ref={region}
            className={styles.bar}
            aria-labelledby="furnish-variants-title"
            data-furnish-variants="true"
            // On a phone the plan is framed above this sheet, as above the catalogue.
            data-draw-room-bottom-sheet
            data-running={running}
            data-shortfall-open={shortfallOpen && !running}
            tabIndex={-1}
            // Delete, R or the arrows pressed on these buttons are not meant for
            // the plan behind; Esc and Ctrl+Z reach the planner before this.
            onKeyDown={(event) => event.stopPropagation()}
        >
            <header className={styles.head}>
                <BrandLogo className={styles.mark} layout="symbol" />
                <div className={styles.titles}>
                    <h2 className={styles.title} id="furnish-variants-title">
                        {running ? "Расставляем мебель по тесту" : "Варианты расстановки"}
                    </h2>
                    <p className={styles.brief}>
                        <span data-furnish-brief-summary>{briefSummary}</span>{" "}
                        {running ? null : (
                            <>
                                <button
                                    type="button"
                                    className={styles.link}
                                    onClick={onEditAnswers}
                                >
                                    Изменить ответы
                                </button>{" "}
                                ·{" "}
                                <button
                                    type="button"
                                    className={styles.link}
                                    data-furnish-retake-test="true"
                                    aria-haspopup="dialog"
                                    onClick={onRetakeTest}
                                >
                                    Пройти тест заново
                                </button>
                            </>
                        )}
                    </p>
                </div>
            </header>
            {running ? (
                <div className={styles.progress}>
                    <p role="status">
                        {progress && progress.total > 0
                            ? `Комната ${Math.min(progress.done + 1, progress.total)} из ${progress.total}${progress.roomName ? `: ${progress.roomName}` : ""}`
                            : "Подбираем мебель…"}
                    </p>
                    <progress
                        aria-label="Ход расстановки"
                        max={progress?.total || 1}
                        value={progress?.done ?? 0}
                    />
                    <div className={styles.actions}>
                        <button type="button" onClick={onAbort}>
                            Прервать
                        </button>
                    </div>
                </div>
            ) : (
                <>
                    <div
                        className={styles.tabs}
                        role="tablist"
                        aria-label="Варианты"
                        onKeyDown={(event) => {
                            // The plan's own arrow keys must not move anything behind the bar.
                            const keys: Record<string, number> = {
                                ArrowRight: active + 1,
                                ArrowDown: active + 1,
                                ArrowLeft: active - 1,
                                ArrowUp: active - 1,
                                Home: 0,
                                End: variants.length - 1,
                            };
                            if (!(event.key in keys)) return;
                            event.preventDefault();
                            event.stopPropagation();
                            select(keys[event.key]);
                        }}
                    >
                        {variants.map((variant, index) => (
                            <button
                                key={index}
                                ref={(node) => {
                                    tabs.current[index] = node;
                                }}
                                type="button"
                                role="tab"
                                id={`furnish-variant-tab-${index}`}
                                className={styles.tab}
                                aria-selected={index === active}
                                aria-controls="furnish-variant-panel"
                                tabIndex={index === active ? 0 : -1}
                                data-furnish-variant={index}
                                onClick={() => onSelect(index)}
                            >
                                <b>Вариант {index + 1}</b>
                                {variant.label ? <small>{variant.label}</small> : null}
                            </button>
                        ))}
                    </div>
                    <div
                        className={styles.panel}
                        role="tabpanel"
                        id="furnish-variant-panel"
                        aria-labelledby={`furnish-variant-tab-${active}`}
                    >
                        <p>
                            {shown
                                ? `${shown.label || "Мебель расставлена"} · ${piecesText(shown.pieces)} на плане.`
                                : null}
                        </p>
                        <p className={styles.hint}>
                            Это просмотр: план не изменится, пока вы не выберете вариант.
                        </p>
                        {status ? <p className={styles.status}>{status}</p> : null}
                        {shortfall ? (
                            <button
                                type="button"
                                className={styles.link}
                                aria-haspopup="dialog"
                                onClick={onShowShortfall}
                            >
                                Что не поместилось
                            </button>
                        ) : null}
                    </div>
                    <label className={styles.passageOption}>
                        <input
                            type="checkbox"
                            data-furnish-narrow-passage="true"
                            checked={allowNarrowPassage}
                            onChange={(event) => onAllowNarrowPassage(event.target.checked)}
                        />
                        <span>
                            Разрешить проходы 600 мм, если не хватает места
                            <small>Обычно проход — 700 мм. Варианты пересчитаются.</small>
                        </span>
                    </label>
                    <div className={styles.actions}>
                        <button type="button" data-variant="primary" onClick={onChoose}>
                            Выбрать
                        </button>
                        <button
                            type="button"
                            data-furnish-shake="true"
                            title={
                                shakeUndoable
                                    ? "Другая мебель из каталога и другие места. Прежние варианты вернёт Ctrl+Z"
                                    : "Другая мебель из каталога и другие места"
                            }
                            onClick={onShake}
                        >
                            Встряхнуть
                        </button>
                        <button type="button" onClick={onMore}>
                            Сгенерировать ещё
                        </button>
                        <button type="button" onClick={onEdit}>
                            Редактировать
                        </button>
                        <button type="button" onClick={onCancel}>
                            Отмена
                        </button>
                    </div>
                </>
            )}
        </section>
    );
}
