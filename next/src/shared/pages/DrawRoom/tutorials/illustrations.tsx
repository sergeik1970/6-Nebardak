import React, { useId, type ReactElement } from "react";
import { BrandLogo } from "@/shared/components/BrandLogo";
import type { TutorialIllustrationId } from "./tutorials";
import styles from "./tutorials.module.scss";

/*
 * Drawn by hand as inline SVG in the planner's drafting style: thin ink lines,
 * dark hatched load-bearing walls and light partitions as on the canvas,
 * slash-tick dimensions and the brand orange for
 * whatever the step is about. Raster pictures would need rights paperwork.
 * Every picture shares one 320×200 box so steps do not jump in height.
 */

interface ArtProps {
    /** `url(#…)` of this picture's own hatch pattern: ids must be unique per page. */
    hatch: string;
}

const Dim = ({
    x1,
    y1,
    x2,
    y2,
    label,
    after = false,
}: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    label?: string;
    /** Below a horizontal line or right of a vertical one, instead of above / left. */
    after?: boolean;
}) => {
    const horizontal = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
    const tick = (x: number, y: number) => `M${x - 4} ${y + 4}L${x + 4} ${y - 4}`;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const offset = after ? 13 : -5;
    return (
        <g className={styles.dim}>
            <path d={`M${x1} ${y1}L${x2} ${y2}${tick(x1, y1)}${tick(x2, y2)}`} />
            {label ? (
                horizontal ? (
                    <text x={mx} y={my + offset} textAnchor="middle">
                        {label}
                    </text>
                ) : (
                    <text
                        x={mx}
                        y={my + offset}
                        textAnchor="middle"
                        transform={`rotate(-90 ${mx} ${my})`}
                    >
                        {label}
                    </text>
                )
            ) : null}
        </g>
    );
};

const Cursor = ({ x, y }: { x: number; y: number }) => (
    <path className={styles.cursor} d={`M${x} ${y}l0 17l4.5 -4.2l3 7l3 -1.4l-3 -7l6.2 0Z`} />
);

/** A load-bearing wall piece: dark grey under a dark hatch, as the planner draws it. */
const Wall = ({
    hatch,
    ...rect
}: {
    hatch: string;
    x: number;
    y: number;
    width: number;
    height: number;
}) => (
    <g>
        <rect className={styles.wall} {...rect} />
        <rect className={styles.hatched} style={{ fill: hatch }} {...rect} />
    </g>
);

const gridPath = (step: number) => {
    let d = "";
    for (let x = step; x < 320; x += step) d += `M${x} 0V200`;
    for (let y = step; y < 200; y += step) d += `M0 ${y}H320`;
    return d;
};

const DrawWalls = () => (
    <>
        <path className={styles.grid} d={gridPath(20)} />
        <path className={styles.wallLine} d="M60 150V50H200V110" />
        <path className={`${styles.accent} ${styles.dash}`} d="M200 110H258" />
        {[
            [60, 150],
            [60, 50],
            [200, 50],
            [200, 110],
        ].map(([x, y]) => (
            <circle key={`${x}-${y}`} className={styles.vertex} cx={x} cy={y} r={4} />
        ))}
        <Dim x1={38} y1={150} x2={38} y2={50} label="2 500" />
        <Dim x1={60} y1={30} x2={200} y2={30} label="3 500" />
        <rect className={styles.inputBox} x={214} y={124} width={78} height={24} rx={4} />
        <text className={styles.accentLabel} x={222} y={140}>
            1 500 ↵
        </text>
        <Cursor x={258} y={110} />
    </>
);

const WallTypes = ({ hatch }: ArtProps) => (
    <>
        <path className={styles.wall} fillRule="evenodd" d="M20 20H220V180H20ZM32 32V168H208V32Z" />
        <path
            className={styles.hatched}
            style={{ fill: hatch }}
            fillRule="evenodd"
            d="M20 20H220V180H20ZM32 32V168H208V32Z"
        />
        <Wall hatch={hatch} x={114} y={32} width={12} height={136} />
        <rect className={styles.partition} x={126} y={98} width={82} height={4} />
        <Wall hatch={hatch} x={236} y={58} width={28} height={12} />
        <text className={styles.label} x={236} y={88}>
            несущая
        </text>
        <rect className={styles.partition} x={236} y={114} width={28} height={4} />
        <text className={styles.label} x={236} y={136}>
            ненесущая
        </text>
    </>
);

const DimensionEdit = ({ hatch }: ArtProps) => (
    <>
        <Wall hatch={hatch} x={40} y={124} width={200} height={14} />
        <rect
            className={`${styles.accent} ${styles.dash}`}
            x={240}
            y={124}
            width={40}
            height={14}
        />
        <path className={styles.accent} d="M246 160H276M270 155L276 160L270 165" />
        <Dim x1={40} y1={96} x2={240} y2={96} />
        <rect className={styles.inputBox} x={106} y={74} width={68} height={24} rx={4} />
        <text className={styles.accentLabel} x={140} y={91} textAnchor="middle">
            4 000
        </text>
        <path className={styles.ink} d="M166 79V93" />
        <Cursor x={156} y={92} />
    </>
);

const FrameSelect = () => (
    <>
        <rect className={styles.wallLine} x={20} y={20} width={280} height={160} />
        <rect className={styles.selected} x={60} y={50} width={50} height={40} rx={3} />
        <rect className={styles.selected} x={50} y={120} width={80} height={36} rx={4} />
        <rect className={styles.selected} x={150} y={128} width={30} height={30} rx={4} />
        <rect className={styles.furniture} x={208} y={40} width={70} height={92} rx={3} />
        <path className={styles.ink} d="M214 46H272V64H214Z" />
        <rect className={styles.marquee} x={40} y={38} width={152} height={130} />
        <Cursor x={192} y={168} />
    </>
);

const OpeningMeasure = () => (
    <>
        <path className={styles.thickInk} d="M10 184H310M16 14V184M16 14H310" />
        <rect className={styles.glass} x={130} y={50} width={110} height={84} />
        <path className={styles.muted} d="M136 56H234V128H136ZM185 56V128" />
        <rect className={styles.accentSoft} x={122} y={134} width={126} height={6} />
        <path
            className={`${styles.muted} ${styles.dash}`}
            d="M130 140V166M240 46V30M248 134H262M248 50H262"
        />
        <Dim x1={130} y1={36} x2={240} y2={36} label="ширина" />
        {/* One chain up the right side, as on a drawing: sill height, then the opening. */}
        <Dim x1={256} y1={134} x2={256} y2={50} label="высота" after />
        <Dim x1={256} y1={184} x2={256} y2={134} label="Н под." after />
        <Dim x1={16} y1={160} x2={130} y2={160} label="от угла" />
    </>
);

const RevealDepth = ({ hatch }: ArtProps) => (
    <>
        <text className={styles.mutedLabel} x={44} y={104}>
            улица
        </text>
        <text className={styles.mutedLabel} x={232} y={104}>
            комната
        </text>
        <Wall hatch={hatch} x={120} y={10} width={60} height={42} />
        <Wall hatch={hatch} x={120} y={149} width={60} height={41} />
        <rect className={styles.paper} x={128} y={52} width={12} height={90} />
        <path className={styles.glassLine} d="M134 52V142" />
        <path className={`${styles.muted} ${styles.dash}`} d="M180 52V142" />
        <rect className={styles.accentSoft} x={140} y={142} width={58} height={7} />
        <Dim x1={140} y1={96} x2={180} y2={96} label="откос" />
        <text className={styles.smallLabel} x={186} y={66}>
            плоскость стены
        </text>
        <path className={styles.muted} d="M194 150L220 170" />
        <text className={styles.label} x={222} y={176}>
            подоконник
        </text>
    </>
);

const RadiatorWindow = ({ hatch }: ArtProps) => (
    <>
        <text className={styles.smallLabel} x={160} y={30} textAnchor="middle">
            окно
        </text>
        <Wall hatch={hatch} x={10} y={40} width={90} height={24} />
        <Wall hatch={hatch} x={220} y={40} width={90} height={24} />
        <path className={styles.glassLine} d="M100 40H220M100 52H220M100 64H220" />
        <path className={styles.ink} d="M100 40V64M220 40V64" />
        <rect className={styles.radiator} x={117} y={68} width={86} height={12} />
        <Dim x1={117} y1={100} x2={203} y2={100} label="850" after />
        <Dim x1={218} y1={68} x2={218} y2={80} label="80" after />
        <text className={styles.mutedLabel} x={160} y={160} textAnchor="middle">
            комната
        </text>
    </>
);

const NarrowDoor = ({ hatch }: ArtProps) => (
    <>
        <Wall hatch={hatch} x={178} y={10} width={16} height={66} />
        <Wall hatch={hatch} x={178} y={136} width={16} height={54} />
        <path className={styles.thickInk} d="M194 76H254" />
        <path className={`${styles.muted} ${styles.dash}`} d="M254 76A60 60 0 0 1 194 136" />
        <Dim x1={168} y1={136} x2={168} y2={76} label="≤ 700" />
        {/* A sofa in plan, drawn exploded: back and arms come off to pass the door. */}
        <rect className={styles.accentSoft} x={40} y={50} width={92} height={14} rx={3} />
        <rect className={styles.accentSoft} x={22} y={70} width={12} height={56} rx={3} />
        <rect className={styles.accentSoft} x={138} y={70} width={12} height={56} rx={3} />
        <rect className={styles.furniture} x={40} y={70} width={92} height={56} rx={3} />
        <path className={styles.muted} d="M86 70V126" />
        <text className={styles.accentLabel} x={85} y={160} textAnchor="middle">
            только в разобранном
        </text>
        <text className={styles.accentLabel} x={85} y={174} textAnchor="middle">
            виде
        </text>
    </>
);

const Rooms = () => (
    <>
        <rect className={styles.accentSoft} x={23} y={23} width={144} height={154} />
        <rect className={styles.wallLine} x={20} y={20} width={280} height={160} />
        <path className={styles.thickInk} d="M170 20V118M170 152V180" />
        <text className={styles.label} x={95} y={94} textAnchor="middle">
            Спальня
        </text>
        <text className={styles.mutedLabel} x={95} y={110} textAnchor="middle">
            14,2 м²
        </text>
        <text className={styles.label} x={235} y={94} textAnchor="middle">
            Кухня
        </text>
        <text className={styles.mutedLabel} x={235} y={110} textAnchor="middle">
            9,8 м²
        </text>
        <Cursor x={112} y={132} />
    </>
);

const LogoButton = () => (
    <>
        <rect className={styles.brandButton} x={52} y={70} width={216} height={60} rx={30} />
        <BrandLogo
            layout="symbol"
            x={70}
            y={78}
            width={44}
            height={44}
            stroke="none"
            className={styles.onBrand}
        />
        <text className={styles.buttonText} x={124} y={105}>
            Расставить
        </text>
        <Cursor x={236} y={116} />
        <text className={styles.mutedLabel} x={160} y={164} textAnchor="middle">
            тест → три варианта
        </text>
    </>
);

const VARIANT_FURNITURE: [number, number, number, number][][] = [
    [
        [10, 10, 30, 40],
        [50, 56, 26, 14],
    ],
    [
        [44, 10, 30, 40],
        [10, 58, 34, 12],
    ],
    [
        [10, 36, 40, 30],
        [56, 10, 18, 30],
    ],
];

const Variants = () => (
    <>
        {VARIANT_FURNITURE.map((pieces, index) => {
            const x = 16 + index * 100;
            return (
                <g key={x}>
                    <rect
                        className={index === 1 ? styles.cardActive : styles.card}
                        x={x}
                        y={16}
                        width={88}
                        height={100}
                        rx={6}
                    />
                    <rect className={styles.ink} x={x + 6} y={22} width={76} height={74} />
                    {pieces.map(([px, py, w, h]) => (
                        <rect
                            key={`${px}-${py}`}
                            className={styles.accentSoft}
                            x={x + 6 + px * 0.9}
                            y={22 + py * 0.9}
                            width={w * 0.9}
                            height={h * 0.9}
                        />
                    ))}
                    <text className={styles.smallLabel} x={x + 44} y={110} textAnchor="middle">
                        {`Вариант ${index + 1}`}
                    </text>
                </g>
            );
        })}
        <rect className={styles.brandButton} x={10} y={140} width={72} height={28} rx={14} />
        <text className={styles.buttonText} x={46} y={158} textAnchor="middle">
            Выбрать
        </text>
        <rect className={styles.outlineButton} x={88} y={140} width={124} height={28} rx={14} />
        <text className={styles.pillText} x={150} y={157.5} textAnchor="middle">
            Сгенерировать ещё
        </text>
        <rect className={styles.outlineButton} x={218} y={140} width={92} height={28} rx={14} />
        <text className={styles.pillText} x={264} y={157.5} textAnchor="middle">
            Редактировать
        </text>
    </>
);

const PdfSheet = () => (
    <>
        <rect className={styles.paper} x={40} y={14} width={240} height={172} />
        <rect className={styles.muted} x={56} y={20} width={218} height={160} />
        <rect className={styles.wallLine} x={70} y={40} width={116} height={86} />
        <path className={styles.thickInk} d="M128 40V126" />
        <Dim x1={70} y1={30} x2={186} y2={30} />
        <rect className={styles.furniture} x={78} y={48} width={34} height={44} rx={2} />
        <path className={styles.ink} d="M82 52H108V60H82Z" />
        <rect className={styles.furniture} x={136} y={100} width={42} height={18} rx={3} />
        <circle className={styles.tag} cx={95} cy={76} r={7} />
        <text className={styles.tagText} x={95} y={79.5} textAnchor="middle">
            1
        </text>
        <circle className={styles.tag} cx={157} cy={109} r={7} />
        <text className={styles.tagText} x={157} y={112.5} textAnchor="middle">
            2
        </text>
        <path className={styles.muted} d="M200 40H266M200 52H266M200 64H266M200 76H266M222 40V76" />
        <text className={styles.redText} x={200} y={92}>
            Узкий проём!
        </text>
        <path className={styles.muted} d="M196 144H274M196 156H274M196 168H274M226 144V180" />
        <rect className={styles.muted} x={196} y={136} width={78} height={44} />
    </>
);

const Sketch = () => (
    <>
        <rect
            className={styles.paper}
            x={50}
            y={16}
            width={220}
            height={168}
            transform="rotate(-2 160 100)"
        />
        <path
            className={styles.hand}
            d="M92 52Q150 48 228 54Q232 104 226 150Q160 154 94 148Q88 100 92 52Z"
        />
        <path className={styles.handAccent} d="M138 50L182 52M138 56L182 57" />
        <path className={styles.hand} d="M118 149A20 20 0 0 1 138 129" />
        <text className={styles.handText} x={160} y={42} textAnchor="middle">
            3400
        </text>
        <text
            className={styles.handText}
            x={74}
            y={104}
            textAnchor="middle"
            transform="rotate(-90 74 104)"
        >
            2750
        </text>
        <text className={styles.handAccentText} x={160} y={74} textAnchor="middle">
            окно 1400
        </text>
        <g transform="rotate(-35 250 160)">
            <rect className={styles.accentSoft} x={214} y={154} width={66} height={10} />
            <path className={styles.ink} d="M214 154L200 159L214 164" />
        </g>
    </>
);

const TapeWall = ({ hatch }: ArtProps) => (
    <>
        <Wall hatch={hatch} x={16} y={16} width={14} height={168} />
        <Wall hatch={hatch} x={290} y={16} width={14} height={168} />
        <path className={styles.thickInk} d="M16 16H304M16 184H304" />
        <path className={`${styles.muted} ${styles.dash}`} d="M30 34H290M30 166H290" />
        <text className={styles.mutedLabel} x={160} y={28} textAnchor="middle">
            2 760
        </text>
        <rect className={styles.tapeCase} x={30} y={95} width={24} height={18} rx={3} />
        <path className={styles.tape} d="M54 104H290M288 98V110" />
        <text className={styles.accentLabel} x={160} y={98} textAnchor="middle">
            2 750
        </text>
        <rect className={styles.highlight} x={132} y={146} width={56} height={16} rx={4} />
        <text className={styles.accentLabel} x={160} y={158} textAnchor="middle">
            2 745
        </text>
        <text className={styles.smallAccent} x={194} y={158}>
            ← меньшее
        </text>
        <Dim x1={276} y1={184} x2={276} y2={104} label="≈ 1 м" />
    </>
);

const Diagonals = () => (
    <>
        <path className={styles.wall} fillRule="evenodd" d="M48 20H272V176H48ZM58 30V166H262V30Z" />
        <path className={styles.diagonal} d="M58 30L262 166M262 30L58 166" />
        <path
            className={styles.muted}
            d="M58 42H70V30M250 30V42H262M262 154H250V166M70 166V154H58"
        />
        <text className={styles.accentLabel} x={96} y={46} textAnchor="middle">
            D1
        </text>
        <text className={styles.accentLabel} x={224} y={46} textAnchor="middle">
            D2
        </text>
        <text className={styles.label} x={160} y={195} textAnchor="middle">
            D1 = D2 — углы прямые
        </text>
    </>
);

const WallThickness = ({ hatch }: ArtProps) => (
    <>
        <Wall hatch={hatch} x={10} y={76} width={120} height={48} />
        <Wall hatch={hatch} x={190} y={76} width={120} height={48} />
        <path className={styles.thickInk} d="M190 124V184" />
        <path className={`${styles.muted} ${styles.dash}`} d="M130 124A60 60 0 0 0 190 184" />
        <Dim x1={140} y1={124} x2={140} y2={76} label="толщина" after />
        <text className={styles.mutedLabel} x={160} y={50} textAnchor="middle">
            мерьте в дверном проёме
        </text>
        <text className={styles.smallLabel} x={14} y={148}>
            перегородка 80–120 мм
        </text>
        <text className={styles.smallLabel} x={14} y={163}>
            кирпич 250–640 мм
        </text>
        <text className={styles.smallLabel} x={14} y={178}>
            панель от 140–200 мм
        </text>
    </>
);

const MATERIALS = [
    { name: "кирпич", cue: "красная пыль", sample: "brick", dust: "dustBrick" },
    { name: "бетон", cue: "серая, + магнит", sample: "concrete", dust: "dustConcrete" },
    { name: "газобетон", cue: "белая, мягкая", sample: "aerated", dust: "dustAerated" },
    { name: "гипсокартон", cue: "пустой звук", sample: "drywall", dust: null },
] as const;

const WallMaterial = () => (
    <>
        {MATERIALS.map((material, index) => {
            const x = 6 + index * 78;
            const cx = x + 38;
            return (
                <g key={material.name}>
                    {material.sample === "drywall" ? (
                        <>
                            <rect className={styles.board} x={x + 8} y={20} width={6} height={80} />
                            <rect
                                className={styles.board}
                                x={x + 62}
                                y={20}
                                width={6}
                                height={80}
                            />
                            <path
                                className={styles.muted}
                                d={`M${x + 14} 24H${x + 62}M${x + 14} 96H${x + 62}`}
                            />
                            <path
                                className={styles.accent}
                                d={`M${cx - 10} 50Q${cx - 4} 60 ${cx - 10} 70M${cx} 44Q${cx + 8} 60 ${cx} 76M${cx + 10} 38Q${cx + 20} 60 ${cx + 10} 82`}
                            />
                        </>
                    ) : (
                        <>
                            <rect
                                className={styles[material.sample]}
                                x={x + 8}
                                y={20}
                                width={60}
                                height={80}
                            />
                            {material.sample === "brick" ? (
                                <path
                                    className={styles.mortar}
                                    d={`M${x + 8} 40H${x + 68}M${x + 8} 60H${x + 68}M${x + 8} 80H${x + 68}M${cx} 20V40M${x + 23} 40V60M${x + 53} 40V60M${cx} 60V80M${x + 23} 80V100M${x + 53} 80V100`}
                                />
                            ) : null}
                            {material.sample === "concrete" ? (
                                <path
                                    className={styles.rebar}
                                    d={`M${x + 8} 42H${x + 68}M${x + 8} 78H${x + 68}`}
                                />
                            ) : null}
                            {material.sample === "aerated"
                                ? [
                                      [16, 30],
                                      [40, 36],
                                      [56, 28],
                                      [24, 58],
                                      [48, 66],
                                      [30, 86],
                                      [58, 88],
                                  ].map(([dx, dy]) => (
                                      <circle
                                          key={`${dx}-${dy}`}
                                          className={styles.pore}
                                          cx={x + dx}
                                          cy={dy}
                                          r={2.2}
                                      />
                                  ))
                                : null}
                            <path
                                className={styles[material.dust]}
                                d={`M${x + 14} 124Q${cx} 100 ${x + 62} 124Z`}
                            />
                        </>
                    )}
                    <text className={styles.label} x={cx} y={146} textAnchor="middle">
                        {material.name}
                    </text>
                    <text className={styles.smallLabel} x={cx} y={162} textAnchor="middle">
                        {material.cue}
                    </text>
                </g>
            );
        })}
    </>
);

interface IllustrationEntry {
    /** What the picture shows, for screen readers. */
    label: string;
    Art: (props: ArtProps) => ReactElement;
}

export const TUTORIAL_ILLUSTRATIONS: Record<TutorialIllustrationId, IllustrationEntry> = {
    "draw-walls": {
        label: "Контур из трёх стен по сетке: углы отмечены точками, следующая стена задаётся набранной длиной 1500.",
        Art: DrawWalls,
    },
    "wall-types": {
        label: "План: несущие стены тёмные, с плотной штриховкой; ненесущая перегородка светлая и тонкая.",
        Art: WallTypes,
    },
    "dimension-edit": {
        label: "Число размера над стеной открыто для ввода: новое значение удлиняет стену.",
        Art: DimensionEdit,
    },
    "frame-select": {
        label: "Рамка выделения охватывает три предмета мебели; кровать вне рамки не выделена.",
        Art: FrameSelect,
    },
    "opening-measure": {
        label: "Окно в стене: ширина, высота проёма, высота подоконника от пола и расстояние от угла.",
        Art: OpeningMeasure,
    },
    "reveal-depth": {
        label: "Разрез стены с окном: глубина откоса — от плоскости стены до рамы; подоконник выступает дальше в комнату.",
        Art: RevealDepth,
    },
    "radiator-window": {
        label: "План: под окном радиатор — красный прямоугольник 850 на 80 мм.",
        Art: RadiatorWindow,
    },
    "narrow-door": {
        label: "Проём шириной не больше 700 мм: диван пройдёт в него только в разобранном виде.",
        Art: NarrowDoor,
    },
    rooms: {
        label: "План из двух помещений, спальня выбрана и подсвечена.",
        Art: Rooms,
    },
    "logo-button": {
        label: "Кнопка с логотипом и надписью «Расставить»: тест о семье, затем три варианта.",
        Art: LogoButton,
    },
    variants: {
        label: "Три варианта расстановки и кнопки «Выбрать», «Сгенерировать ещё», «Редактировать».",
        Art: Variants,
    },
    "pdf-sheet": {
        label: "Лист чертежа: план с размерами, мебель с номерами, спецификация с красным примечанием и штамп.",
        Art: PdfSheet,
    },
    sketch: {
        label: "Набросок плана от руки с размерами в миллиметрах и карандаш.",
        Art: Sketch,
    },
    "tape-wall": {
        label: "Рулетка между стенами на высоте около метра; у пола и у потолка размеры другие, берётся меньший.",
        Art: TapeWall,
    },
    diagonals: {
        label: "Комната с двумя диагоналями: если они равны, углы прямые.",
        Art: Diagonals,
    },
    "wall-thickness": {
        label: "Толщина стены, измеренная в дверном проёме, и типичные толщины перегородок и несущих стен.",
        Art: WallThickness,
    },
    "wall-material": {
        label: "Пыль от сверла: красная — кирпич, серая — бетон, белая — газобетон; гипсокартон звучит пусто.",
        Art: WallMaterial,
    },
};

/** One tutorial picture, sized by its container. */
export function TutorialIllustration({
    id,
    className,
}: {
    id: TutorialIllustrationId;
    className?: string;
}) {
    const { label, Art } = TUTORIAL_ILLUSTRATIONS[id];
    // useId gives ":r1:"; colons are not safe inside url(#…).
    const hatchId = `tutorial-hatch-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
    return (
        <svg
            className={className ? `${styles.art} ${className}` : styles.art}
            viewBox="0 0 320 200"
            role="img"
            aria-label={label}
            focusable="false"
            data-tutorial-illustration={id}
        >
            <defs>
                <pattern
                    id={hatchId}
                    width={6}
                    height={6}
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                >
                    <path className={styles.hatchLine} d="M0 0V6" />
                </pattern>
            </defs>
            <Art hatch={`url(#${hatchId})`} />
        </svg>
    );
}
