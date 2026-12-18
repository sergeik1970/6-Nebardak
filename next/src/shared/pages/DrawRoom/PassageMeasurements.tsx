import type { Rect } from "@/shared/lib/furniture-planner";
import type { FurniturePassage } from "./furniture";
import styles from "./furniture.module.scss";

/** Small numbered callouts share their numbers with the warnings in the selected piece's card. */
export default function PassageMeasurements({
    passages,
    unit,
    bounds,
    caption,
}: {
    passages: FurniturePassage[];
    unit: number;
    bounds: DOMRect;
    caption: Rect | null;
}) {
    const badges: { x: number; y: number }[] = [];
    return (
        <g data-draw-furniture-layer="true" pointerEvents="none" className={styles.passageMeasures}>
            {passages.map(({ crossing, itemId, free, need, label }, index) => {
                if (!crossing) return null;
                const { x1, y1, x2, y2 } = crossing;
                const x = (x1 + x2) / 2,
                    y = (y1 + y2) / 2;
                const vertical = x1 === x2;
                const tickX = vertical ? 3 * unit : 0,
                    tickY = vertical ? 0 : 3 * unit;
                const ruler = `M${x1} ${y1}L${x2} ${y2} M${x1 - tickX} ${y1 - tickY}l${2 * tickX} ${2 * tickY} M${x2 - tickX} ${y2 - tickY}l${2 * tickX} ${2 * tickY}`;
                const offsets = [
                    [16, -14],
                    [-16, -14],
                    [16, 14],
                    [-16, 14],
                    [0, -32],
                    [0, 32],
                ];
                const candidates = offsets.map(([dx, dy]) => ({
                    x: Math.max(
                        bounds.x + 9 * unit,
                        Math.min(x + dx * unit, bounds.x + bounds.width - 9 * unit),
                    ),
                    y: Math.max(
                        bounds.y + 9 * unit,
                        Math.min(y + dy * unit, bounds.y + bounds.height - 9 * unit),
                    ),
                }));
                const clearOfCaption = candidates.filter(
                    (p) =>
                        !caption ||
                        p.x < caption.x - 9 * unit ||
                        p.x > caption.x + caption.width + 9 * unit ||
                        p.y < caption.y - 9 * unit ||
                        p.y > caption.y + caption.depth + 9 * unit,
                );
                const badge =
                    clearOfCaption.find((p) =>
                        badges.every((b) => Math.hypot(p.x - b.x, p.y - b.y) >= 18 * unit),
                    ) ??
                    clearOfCaption[0] ??
                    candidates[0];
                badges.push(badge);
                return (
                    <g
                        key={`${itemId}-${label}-${index}`}
                        role="img"
                        aria-label={`Проход ${index + 1}. ${label}. Свободно ${free} мм из ${need}.`}
                    >
                        <title data-furniture-passage-free={itemId}>
                            {free} из {need} мм
                        </title>
                        <line x1={x} y1={y} x2={badge.x} y2={badge.y} />
                        <path d={ruler} className={styles.rulerOutline} />
                        <path d={ruler} data-passage-crossing={index + 1} />
                        <circle cx={badge.x} cy={badge.y} r={8 * unit} />
                        <text
                            x={badge.x}
                            y={badge.y}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={11 * unit}
                        >
                            {index + 1}
                        </text>
                    </g>
                );
            })}
        </g>
    );
}
