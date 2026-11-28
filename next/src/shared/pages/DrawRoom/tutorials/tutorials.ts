import { BRAND_NAME_RU } from "@/shared/components/BrandLogo";
import { byPointer } from "../pointer-wording";

/**
 * Picks the mouse or the touch wording of a sentence. The planner passes
 * `byPointer`; tests pass a fixed picker so both wordings stay covered.
 */
export type PointerWording = (mouse: string, touch: string) => string;

/** Planner tabs first, then the two field guides, in the order the index lists them. */
export const TUTORIAL_TOPIC_IDS = [
    "walls",
    "openings",
    "rooms",
    "furnish",
    "result",
    "measure",
    "wall-material",
] as const;
export type TutorialTopicId = (typeof TUTORIAL_TOPIC_IDS)[number];

export const TUTORIAL_ILLUSTRATION_IDS = [
    "draw-walls",
    "wall-types",
    "dimension-edit",
    "frame-select",
    "opening-measure",
    "reveal-depth",
    "radiator-window",
    "narrow-door",
    "rooms",
    "logo-button",
    "variants",
    "pdf-sheet",
    "sketch",
    "tape-wall",
    "diagonals",
    "wall-thickness",
    "wall-material",
] as const;
export type TutorialIllustrationId = (typeof TUTORIAL_ILLUSTRATION_IDS)[number];

export interface TutorialStep {
    title: string;
    /** One to three short sentences. */
    text: string;
    illustration?: TutorialIllustrationId;
    /** A warning is shown in red: it guards money, furniture that will not fit, or safety. */
    note?: { tone: "tip" | "warning"; text: string };
    /** Another topic this step leans on; the dialog offers a jump to it. */
    related?: TutorialTopicId;
}

export interface TutorialTopic {
    id: TutorialTopicId;
    title: string;
    summary: string;
    /** "tab" topics explain a planner tab; "guide" topics are about the real flat. */
    kind: "tab" | "guide";
    steps: readonly TutorialStep[];
}

/** Steps per topic: fewer says too little, more and people stop reading. */
export const TUTORIAL_STEP_LIMITS = { minimum: 3, maximum: 6 } as const;

/**
 * Everything the tutorial says, built per call because some sentences depend
 * on the pointer: phones have no hover, Esc, Shift or keyboard shortcuts.
 */
export const getTutorialTopics = (pick: PointerWording = byPointer): readonly TutorialTopic[] => {
    return [
        {
            id: "walls",
            title: "Стены",
            summary: "Как нарисовать контур квартиры, задать толщину и тип стен.",
            kind: "tab",
            steps: [
                {
                    title: "Нарисуйте контур",
                    text: pick(
                        "Выберите инструмент «Стена» и кликайте по сетке: каждый клик ставит угол. Можно вести стену и с зажатой кнопкой мыши, а после первой точки — просто набрать длину и нажать Enter. Кликните в первую точку, чтобы замкнуть контур; Esc отменяет недорисованную стену.",
                        "Выберите инструмент «Стена» и ведите пальцем по сетке — стена рисуется сразу за ним. Следующую начинайте от конца предыдущей, а последнюю доведите до первой точки, чтобы замкнуть контур.",
                    ),
                    illustration: "draw-walls",
                },
                {
                    title: "Или задайте комнату размерами",
                    text: `${pick("Кнопка «Комната по размерам» вверху", "Кнопка с прямоугольником вверху — «Комната по размерам» —")} сразу строит прямоугольную комнату с дверью, окном и радиатором под ним: введите ширину и глубину в метрах, измеренные от стены до стены. Потом стены можно двигать и дорисовывать.`,
                    related: "measure",
                },
                {
                    title: "Толщина и тип стены",
                    text: `В режиме «Выбрать» ${pick("кликните по стене", "нажмите на стену")} — откроется её карточка. В ней задаются толщина и тип: «Несущая», «Ненесущая (перегородка)» или «Не знаю», если ещё не проверили. На плане несущие стены тёмные, перегородки — светлые.`,
                    illustration: "wall-types",
                    related: "wall-material",
                },
                {
                    title: "Привязки",
                    text: pick(
                        "Пока «Привязки» включены, стены, проёмы и мебель липнут к соседям: к концам и сторонам стен, к углам. Если это мешает, выключите «Привязки» вверху или в меню «Вид» — тогда всё встаёт только по сетке 10 мм. Alt при переносе меняет режим на время.",
                        "Пока «Привязки» включены, стены, проёмы и мебель липнут к соседям: к концам и сторонам стен, к углам. Если это мешает, выключите «Привязки» в меню «Вид» — тогда всё встаёт только по сетке 10 мм.",
                    ),
                },
                {
                    title: "Любой размер можно исправить",
                    text: pick(
                        "Кликните по числу размера на чертеже, введите новое значение в миллиметрах и нажмите Enter — стена подвинется сама.",
                        "Нажмите на число размера на чертеже, введите новое значение в миллиметрах и подтвердите ввод — стена подвинется сама.",
                    ),
                    illustration: "dimension-edit",
                },
                {
                    title: "Несколько объектов сразу и отмена",
                    text: pick(
                        "В режиме «Выбрать» обведите рамкой несколько объектов — над ними появятся «Копировать», «Вырезать» и «Удалить» (Ctrl+C, Ctrl+X, Delete); стены и проёмы можно только удалить. Ctrl+Z (на Mac — ⌘Z) отменяет последний шаг, Ctrl+Shift+Z возвращает его — на любой вкладке.",
                        "Рамку вокруг нескольких объектов рисуют стилусом или мышью (палец двигает поле). Над выделенным появятся «Копировать», «Вырезать» и «Удалить»; стены и проёмы можно только удалить. Кнопки «Отменить» и «Вернуть» вверху экрана работают на любой вкладке.",
                    ),
                    illustration: "frame-select",
                },
            ],
        },
        {
            id: "openings",
            title: "Двери и окна",
            summary: "Как поставить двери, окна и радиаторы и задать их размеры.",
            kind: "tab",
            steps: [
                {
                    title: "Поставьте проём",
                    text: `Откройте вкладку «Двери и окна», выберите дверь или окно и ${pick("кликните по стене", "нажмите на стену")} там, где нужен проём. Окна ставятся только во внешние стены. Поставленный проём можно передвинуть вдоль стены.`,
                },
                {
                    title: "Тип двери",
                    text: "Двери бывают распашные одностворчатые, балконные, двустворчатые, раздвижные и двухстворчатые раздвижные. Тип можно сменить в карточке двери, там же выбираются петли и сторона открывания.",
                },
                {
                    title: "Ширина и отступ",
                    text: `${pick("Кликните по проёму", "Нажмите на проём")}: в карточке задайте его ширину и отступ от угла стены в миллиметрах. Ширина — это размер проёма в стене, от откоса до откоса.`,
                    illustration: "narrow-door",
                    note: {
                        tone: "warning",
                        text: "Проём не шире 700 мм (под дверное полотно 600) — предупредим: диван, кровать или шкаф пройдут в него только в разобранном виде. Учтите это при покупке.",
                    },
                },
                {
                    title: "Высота проёма и подоконник",
                    text: "В карточке окна задайте высоту проёма и высоту подоконника от пола — на чертеже она подписана «Н под.». У двери тоже есть высота проёма.",
                    illustration: "opening-measure",
                },
                {
                    title: "Глубина откоса",
                    text: "Глубину откоса нужно измерить и вписать самому. Глубина откоса — расстояние от плоскости стены до окна; подоконник обычно выступает дальше откоса, поэтому мерьте до рамы.",
                    illustration: "reveal-depth",
                },
                {
                    title: "Радиаторы",
                    text: `Под каждым новым окном сразу появляется радиатор 850×80 мм — красный прямоугольник. ${pick("Кликните по нему", "Нажмите на него")}, чтобы изменить размеры и отступ, или удалите, если батареи там нет; вернёт его «Добавить радиатор» в карточке окна. Отдельный радиатор ставит инструмент «Радиатор».`,
                    illustration: "radiator-window",
                },
            ],
        },
        {
            id: "rooms",
            title: "Помещения",
            summary: "Как назвать комнаты и зачем выбирать их тип.",
            kind: "tab",
            steps: [
                {
                    title: "Комнаты появляются сами",
                    text: `Когда контур замкнут, перегородки делят его на помещения. Откройте вкладку «Помещения» и ${pick("кликните по комнате", "нажмите на комнату")} на плане.`,
                    illustration: "rooms",
                },
                {
                    title: "Название и тип",
                    text: "В карточке помещения дайте ему название и выберите тип: спальня, гостиная, кухня-гостиная, кухня, детская, кабинет, прихожая, санузел или другое.",
                },
                {
                    title: "Зачем нужен тип",
                    text: `От типа зависит, какую мебель предложит ${BRAND_NAME_RU}: в спальню — кровать и шкаф, на кухню — гарнитур и стол, в прихожую — вешалку и обувницу. Без типа подбор угадывает назначение по размеру комнаты.`,
                },
                {
                    title: "Проверьте до расстановки",
                    text: "Названия помещений попадут на чертёж в PDF. Если вы сменили тип комнаты, подберите мебель для неё заново.",
                    related: "furnish",
                },
            ],
        },
        {
            id: "furnish",
            title: "Расстановка мебели",
            summary: `Как ${BRAND_NAME_RU} подбирает мебель и как выбрать вариант.`,
            kind: "tab",
            steps: [
                {
                    title: "Кнопка «Расставить»",
                    text: `Нажмите «Расставить» — кнопку с логотипом ${BRAND_NAME_RU} среди вкладок. В первый раз она откроет короткий тест о семье: кто живёт в квартире, что важно разместить, сколько нужно места для хранения. Ответы сохранятся вместе с планом.`,
                    illustration: "logo-button",
                },
                {
                    title: "Три варианта",
                    text: `По вашим ответам ${BRAND_NAME_RU} расставит мебель и покажет три варианта. Переключайтесь между ними и смотрите на плане, какой удобнее: пока вы не выбрали, план не меняется.`,
                    illustration: "variants",
                },
                {
                    title: "«Выбрать»",
                    text: pick(
                        "Кнопка «Выбрать» оставляет вариант на плане. Передумали — Ctrl+Z вернёт всё как было.",
                        "Кнопка «Выбрать» оставляет вариант на плане. Передумали — кнопка «Отменить» вернёт всё как было.",
                    ),
                },
                {
                    title: "«Сгенерировать ещё»",
                    text: "Если ни один вариант не нравится, нажмите «Сгенерировать ещё» — появятся новые, не похожие на прежние. Если других не найдётся, панель вариантов так и скажет.",
                },
                {
                    title: "«Редактировать»",
                    text: pick(
                        "Кнопка «Редактировать» оставляет вариант на плане и открывает меню с мебелью: добавляйте, двигайте и удаляйте предметы сами. Мебель притягивается к стенам, R поворачивает предмет, Delete удаляет. Карандаш рядом с «Расставить» открывает это меню без теста.",
                        "Кнопка «Редактировать» оставляет вариант на плане и открывает меню с мебелью: добавляйте, двигайте и удаляйте предметы сами. Повернуть или удалить предмет можно в его карточке. Карандаш рядом с «Расставить» открывает это меню без теста.",
                    ),
                },
            ],
        },
        {
            id: "result",
            title: "Итог",
            summary: "Как получить чертежи в PDF и распечатать их.",
            kind: "tab",
            steps: [
                {
                    title: "Откройте «Итог»",
                    text: "Когда мебель расставлена, перейдите на вкладку «Итог»: там список мебели по комнатам и кнопки для чертежей.",
                },
                {
                    title: "Чертежи в PDF",
                    text: "Кнопка «Скачать чертежи (PDF)» сохранит листы А3: план с размерами от стены до стены, несущие и ненесущие стены, мебель условными знаками с номерами и спецификацию.",
                    illustration: "pdf-sheet",
                },
                {
                    title: "Узкие проёмы",
                    text: "Если в квартире есть проём не шире 700 мм, под таблицей спецификации появится красное примечание.",
                    note: {
                        tone: "warning",
                        text: "Крупная мебель — диваны, кровати, шкафы — пройдёт в такой проём только в разобранном виде. Учтите это при покупке.",
                    },
                },
                {
                    title: "Печать",
                    text: "Кнопка «Печать» отправит листы на принтер. Чтобы масштаб на бумаге был верным, печатайте на А3 в масштабе 100 %, без подгонки по размеру листа.",
                },
                {
                    title: "Сохраните проект",
                    text: "Проект сохраняется в этом браузере сам. Чтобы перенести его на другой компьютер, в меню «Проект» нажмите «Скачать чертёж» и откройте файл там.",
                },
            ],
        },
        {
            id: "measure",
            title: "Как измерить стены",
            summary: "Что понадобится и в каком порядке мерить, чтобы план совпал с квартирой.",
            kind: "guide",
            steps: [
                {
                    title: "Подготовьтесь",
                    text: "Понадобятся рулетка на 5 м или лазерный дальномер, бумага и карандаш. Сначала от руки нарисуйте план — стены, двери, окна — и подписывайте размеры прямо на нём. Пишите в миллиметрах, как в карточках планировщика: 2 м 75 см — это 2750 мм; только «Комната по размерам» просит метры — 2,75.",
                    illustration: "sketch",
                },
                {
                    title: "От стены до стены",
                    text: "Мерьте внутри комнаты, от стены до стены, на высоте около 1 м. Повторите у пола и у потолка: стены редко бывают ровными. В план записывайте самое маленькое число.",
                    illustration: "tape-wall",
                },
                {
                    title: "Каждая стена и обе диагонали",
                    text: "Обойдите комнату по кругу и измерьте каждую стену. Затем измерьте обе диагонали: если они равны, углы прямые; если разница больше 10–20 мм, комната не прямоугольная.",
                    illustration: "diagonals",
                },
                {
                    title: "Двери и окна",
                    text: "Для каждого проёма запишите ширину, высоту и расстояние от ближайшего угла. У окна — ещё высоту подоконника от пола и глубину откоса: от плоскости стены до рамы.",
                    illustration: "opening-measure",
                },
                {
                    title: "Толщина стен и высота потолка",
                    text: "Толщину стены удобно мерить в дверном проёме: от одной стороны стены до другой. Высоту потолка измерьте в нескольких местах комнаты.",
                    illustration: "wall-thickness",
                    related: "wall-material",
                },
                {
                    title: "Радиаторы",
                    text: "У радиатора запишите ширину, глубину — насколько он выступает от стены — и расстояние от угла или от края окна.",
                    illustration: "radiator-window",
                },
            ],
        },
        {
            id: "wall-material",
            title: "Как определить материал стены",
            summary: "Как понять, несущая ли стена и из чего она сделана.",
            kind: "guide",
            steps: [
                {
                    title: "Где обычно несущие стены",
                    text: "Внешние стены дома и стены между квартирами почти всегда несущие. Внутри квартиры несущей может оказаться любая стена, поэтому проверяйте.",
                    illustration: "wall-types",
                },
                {
                    title: "Подскажет толщина",
                    text: "Перегородки обычно 80–120 мм. Несущая кирпичная стена — от 250 до 640 мм, бетонная панель — от 140–200 мм и толще. Толщину удобно мерить в дверном проёме.",
                    illustration: "wall-thickness",
                },
                {
                    title: "Посмотрите документы",
                    text: "Надёжнее всего план БТИ или технический паспорт квартиры: несущие стены там нарисованы толще или заштрихованы. Если документов нет, спросите в управляющей компании.",
                },
                {
                    title: "Постучите и посмотрите на срез",
                    text: "Глухой, пустой звук — скорее всего гипсокартон: внутри каркас и пустота. Материал видно и на срезе стены в проёме или в отверстии под розетку во время ремонта.",
                },
                {
                    title: "Пыль от сверла и магнит",
                    text: "Красная пыль — кирпич. Серая, а сверло идёт туго — бетон или железобетон; магнит на такой стене находит арматуру. Белая и мягкая — газобетон, пенобетон или гипс.",
                    illustration: "wall-material",
                },
                {
                    title: "Перед перепланировкой",
                    text: `Отметьте тип в карточке стены: ${BRAND_NAME_RU} нарисует несущие стены тёмными, а перегородки светлыми. Перед любой перепланировкой сверьтесь с документами.`,
                    note: {
                        tone: "warning",
                        text: "Сносить, резать или ослаблять несущие стены без согласования запрещено: это опасно для всего дома.",
                    },
                    related: "walls",
                },
            ],
        },
    ];
};

export const getTutorialTopic = (
    id: TutorialTopicId,
    pick: PointerWording = byPointer,
): TutorialTopic => getTutorialTopics(pick).find((topic) => topic.id === id)!;

/**
 * A topic's title. Titles never depend on the pointer, so this is safe during
 * the server render and does not read the media query on every button render.
 */
export const tutorialTitle = (id: TutorialTopicId): string =>
    getTutorialTopic(id, (mouse) => mouse).title;

/**
 * The zero-based step of a topic that shows a picture, for a link straight to
 * one answer (the window card's reveal depth). Keyed by the picture rather
 * than a number, so reordering the steps cannot send the link astray; the
 * first step when no step shows it.
 */
export const tutorialStepShowing = (
    id: TutorialTopicId,
    illustration: TutorialIllustrationId,
): number =>
    Math.max(
        0,
        getTutorialTopic(id, (mouse) => mouse).steps.findIndex(
            (step) => step.illustration === illustration,
        ),
    );

export const isTutorialTopicId = (value: unknown): value is TutorialTopicId =>
    typeof value === "string" && (TUTORIAL_TOPIC_IDS as readonly string[]).includes(value);

/**
 * The topic for a planner step. The furniture step is still called
 * "furniture" in the planner, while the tutorial speaks of the furnishing flow.
 */
export const tutorialTopicForStep = (step: string): TutorialTopicId | null => {
    if (step === "furniture") return "furnish";
    return isTutorialTopicId(step) ? step : null;
};

/** «3 шага», «5 шагов»: the index shows how long each topic is. */
export const formatStepCount = (count: number): string => {
    const lastTwo = count % 100;
    const last = count % 10;
    if (lastTwo >= 11 && lastTwo <= 14) return `${count} шагов`;
    if (last === 1) return `${count} шаг`;
    if (last >= 2 && last <= 4) return `${count} шага`;
    return `${count} шагов`;
};
