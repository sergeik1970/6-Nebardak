import { describe, expect, it } from "vitest";
import { TUTORIAL_ILLUSTRATIONS } from "./illustrations";
import {
    TUTORIAL_ILLUSTRATION_IDS,
    TUTORIAL_STEP_LIMITS,
    TUTORIAL_TOPIC_IDS,
    formatStepCount,
    getTutorialTopic,
    getTutorialTopics,
    tutorialStepShowing,
    tutorialTitle,
    tutorialTopicForStep,
    type TutorialIllustrationId,
    type TutorialTopic,
} from "./tutorials";

const mouse = getTutorialTopics((text) => text);
const touch = getTutorialTopics((_, text) => text);
const allText = (topics: readonly TutorialTopic[]) =>
    topics
        .flatMap((topic) => [
            topic.title,
            topic.summary,
            ...topic.steps.flatMap((step) => [step.title, step.text, step.note?.text ?? ""]),
        ])
        .join("\n");
const topicText = (topic: TutorialTopic) => allText([topic]);

describe("tutorial topics", () => {
    it("lists every topic once, tabs before guides", () => {
        expect(mouse.map((topic) => topic.id)).toEqual([...TUTORIAL_TOPIC_IDS]);
        expect(mouse.map((topic) => topic.kind)).toEqual([
            "tab",
            "tab",
            "tab",
            "tab",
            "tab",
            "guide",
            "guide",
        ]);
    });

    it.each([
        ["mouse", mouse],
        ["touch", touch],
    ] as const)(
        "gives each topic a title, a one-line summary and 3–6 steps (%s wording)",
        (_, topics) => {
            for (const topic of topics) {
                expect(topic.title.trim()).not.toBe("");
                expect(topic.summary.trim()).not.toBe("");
                expect(topic.summary).not.toContain("\n");
                expect(topic.steps.length).toBeGreaterThanOrEqual(TUTORIAL_STEP_LIMITS.minimum);
                expect(topic.steps.length).toBeLessThanOrEqual(TUTORIAL_STEP_LIMITS.maximum);
                for (const step of topic.steps) {
                    expect(step.title.trim()).not.toBe("");
                    expect(step.text.trim()).not.toBe("");
                    // Short enough to read at a glance next to the picture.
                    expect(step.text.length).toBeLessThanOrEqual(330);
                }
                // Step titles key the progress buttons.
                expect(new Set(topic.steps.map((step) => step.title)).size).toBe(
                    topic.steps.length,
                );
            }
        },
    );

    it("draws every illustration a step refers to, and uses every drawing", () => {
        const referenced = mouse
            .flatMap((topic) => topic.steps.map((step) => step.illustration))
            .filter((id): id is TutorialIllustrationId => Boolean(id));
        for (const id of referenced) expect(TUTORIAL_ILLUSTRATIONS[id]).toBeDefined();
        const used = referenced.filter((id, position) => referenced.indexOf(id) === position);
        expect(used.sort()).toEqual([...TUTORIAL_ILLUSTRATION_IDS].sort());
        expect(Object.keys(TUTORIAL_ILLUSTRATIONS).sort()).toEqual(
            [...TUTORIAL_ILLUSTRATION_IDS].sort(),
        );
    });

    it("links only to other existing topics", () => {
        for (const topic of mouse)
            for (const step of topic.steps)
                if (step.related) {
                    expect(TUTORIAL_TOPIC_IDS).toContain(step.related);
                    expect(step.related).not.toBe(topic.id);
                }
    });

    it("speaks of a finger and no keyboard shortcuts on touch screens", () => {
        const text = allText(touch);
        expect(text).not.toMatch(/Ctrl|⌘|Delete|Enter|\bEsc\b|\bAlt\b|клик|R поворачивает/i);
        expect(text).toContain("Отменить");
        expect(allText(mouse)).toContain("Ctrl+Shift+Z");
        expect(allText(mouse)).toMatch(/кликните/);
    });
});

describe("tutorial content", () => {
    const text = (id: (typeof TUTORIAL_TOPIC_IDS)[number]) =>
        topicText(getTutorialTopic(id, (m) => m));

    it("walls: drawing, size template, wall type, snapping, dimensions, frame and undo", () => {
        const walls = text("walls");
        for (const phrase of [
            "«Стена»",
            "набрать длину",
            "«Комната по размерам»",
            "в метрах",
            "толщина",
            "«Выбрать»",
            "«Несущая», «Ненесущая (перегородка)» или «Не знаю»",
            "несущие стены тёмные, перегородки — светлые",
            "«Привязки»",
            "меню «Вид»",
            "по сетке 10 мм",
            "числу размера",
            "рамкой",
            "«Копировать», «Вырезать» и «Удалить»",
            "Ctrl+Z",
            "Ctrl+Shift+Z",
        ])
            expect(walls).toContain(phrase);
    });

    it("names the planner's real controls, as the planner labels them", () => {
        // Each of these is a visible label in the planner; a rename there must
        // be carried over here, or the tutorial sends people to a missing button.
        const everything = allText(mouse);
        for (const label of [
            "«Привязки»",
            "«Копировать»",
            "«Вырезать»",
            "«Удалить»",
            "«Несущая»",
            "«Ненесущая (перегородка)»",
            "«Не знаю»",
            "«Расставить»",
            "«Выбрать»",
            "«Сгенерировать ещё»",
            "«Редактировать»",
            "«Добавить радиатор»",
            "«Радиатор»",
            "«Скачать чертежи (PDF)»",
            "«Печать»",
            "«Скачать чертёж»",
        ])
            expect(everything).toContain(label);
        // Labels the planner no longer has.
        expect(everything).not.toMatch(/Подобрать мебель|кнопку с логотипом «/);
        expect(allText(touch)).toContain("«Расставить»");
    });

    it("openings: kinds, sizes, sill, reveal depth, radiators and the narrow-door warning", () => {
        const openings = text("openings");
        for (const phrase of [
            "одностворчатые",
            "двустворчатые",
            "раздвижные",
            "двухстворчатые раздвижные",
            "балконные",
            "отступ",
            "«Н под.»",
            "Глубина откоса — расстояние от плоскости стены до окна",
            "подоконник обычно выступает дальше откоса",
            "850×80",
            "700 мм",
            "полотно 600",
            "в разобранном виде",
        ])
            expect(openings).toContain(phrase);
        const narrow = getTutorialTopic("openings").steps.find((step) => step.note);
        expect(narrow?.note?.tone).toBe("warning");
    });

    it("furnish: the logo button and the three variant actions", () => {
        const furnish = text("furnish");
        for (const phrase of [
            "«Расставить»",
            "логотипом",
            "«Каталог»",
            "«Встряхнуть»",
            "«Пройти тест заново»",
            "600 мм",
            "«Симметрия»",
            "три варианта",
            "«Выбрать»",
            "«Сгенерировать ещё»",
            "«Редактировать»",
            "меню с мебелью",
        ])
            expect(furnish).toContain(phrase);
    });

    it("result: PDF, the red narrow-door note and printing", () => {
        const result = text("result");
        for (const phrase of ["PDF", "красное примечание", "разобранном виде", "«Печать»", "100 %"])
            expect(result).toContain(phrase);
    });

    it("measure: tools, heights, diagonals, openings, thickness, radiators, millimetres", () => {
        const measure = text("measure");
        for (const phrase of [
            "рулетка",
            "лазерный дальномер",
            "от стены до стены",
            "около 1 м",
            "у пола и у потолка",
            "самое маленькое",
            "обе диагонали",
            "высоту подоконника",
            "глубину откоса",
            "Толщину стены",
            "Высоту потолка",
            "радиатор",
            "миллиметрах",
            // The room template is the one place that takes metres.
            "«Комната по размерам» просит метры",
            "план",
        ])
            expect(measure).toContain(phrase);
    });

    it("wall material: load-bearing cues, BTI plan, materials and the safety note", () => {
        const material = text("wall-material");
        for (const phrase of [
            "Внешние стены",
            "между квартирами",
            "80–120 мм",
            "от 250 до 640 мм",
            "140–200 мм",
            "БТИ",
            "заштрихованы",
            "управляющей компании",
            "гипсокартон",
            "Красная пыль — кирпич",
            "бетон или железобетон",
            "магнит",
            "газобетон, пенобетон или гипс",
            "розетку",
            "без согласования запрещено",
        ])
            expect(material).toContain(phrase);
        const safety = getTutorialTopic("wall-material").steps.at(-1);
        expect(safety?.note?.tone).toBe("warning");
    });
});

describe("tutorial helpers", () => {
    it("maps planner steps to topics", () => {
        expect(tutorialTopicForStep("walls")).toBe("walls");
        expect(tutorialTopicForStep("furniture")).toBe("furnish");
        expect(tutorialTopicForStep("furnish")).toBe("furnish");
        expect(tutorialTopicForStep("result")).toBe("result");
        expect(tutorialTopicForStep("unknown")).toBeNull();
    });

    it("finds the step that shows a picture, for links straight to one answer", () => {
        const openings = getTutorialTopic("openings", (m) => m);
        const reveal = tutorialStepShowing("openings", "reveal-depth");
        expect(openings.steps[reveal].title).toBe("Глубина откоса");
        expect(tutorialStepShowing("walls", "draw-walls")).toBe(0);
        // A picture the topic does not show falls back to its first step.
        expect(tutorialStepShowing("rooms", "reveal-depth")).toBe(0);
    });

    it("names topics without reading the pointer", () => {
        expect(tutorialTitle("openings")).toBe("Двери и окна");
        expect(tutorialTitle("measure")).toBe("Как измерить стены");
    });

    it("counts steps in Russian", () => {
        expect(formatStepCount(1)).toBe("1 шаг");
        expect(formatStepCount(3)).toBe("3 шага");
        expect(formatStepCount(5)).toBe("5 шагов");
        expect(formatStepCount(11)).toBe("11 шагов");
        expect(formatStepCount(22)).toBe("22 шага");
    });
});
