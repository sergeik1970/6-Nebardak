import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TUTORIAL_ILLUSTRATIONS, TutorialIllustration } from "./illustrations";
import TutorialButton from "./TutorialButton";
import TutorialDialog, { TutorialTopicIndex } from "./TutorialDialog";
import { TUTORIAL_ILLUSTRATION_IDS, getTutorialTopic, getTutorialTopics } from "./tutorials";

const noop = () => undefined;

describe("TutorialDialog", () => {
    it("renders nothing inside the dialog while closed", () => {
        const markup = renderToStaticMarkup(
            <TutorialDialog open={false} topic="walls" onClose={noop} />,
        );
        expect(markup).toMatch(/^<dialog/);
        expect(markup).not.toContain("data-tutorial-topic");
        expect(markup).not.toContain("Далее");
    });

    it("opens on the first step with the counter, the index button and «Далее»", () => {
        const markup = renderToStaticMarkup(<TutorialDialog open topic="walls" onClose={noop} />);
        const walls = getTutorialTopic("walls");

        expect(markup).toContain(`>${walls.title}</h2>`);
        expect(markup).toContain('data-tutorial-topic="walls"');
        expect(markup).toContain(`Шаг 1 из ${walls.steps.length}`);
        expect(markup).toContain(">Все темы<");
        expect(markup).toContain(">Далее<");
        expect(markup).not.toContain(">Назад<");
        expect(markup).not.toContain(">Готово<");
        expect(markup).toContain(`>${walls.steps[0].title}</h3>`);
        expect(markup).toContain('aria-label="Закрыть обучение"');
        // One progress button per step, the current one marked.
        expect(markup.match(/aria-label="Шаг \d+: /g)).toHaveLength(walls.steps.length);
        expect(markup).toContain('aria-current="step"');
        expect(markup).toContain(`data-tutorial-illustration="${walls.steps[0].illustration}"`);
    });

    it("offers «Назад» and «Готово» on the last step", () => {
        const openings = getTutorialTopic("openings");
        const markup = renderToStaticMarkup(
            <TutorialDialog
                open
                topic="openings"
                initialStep={openings.steps.length - 1}
                onClose={noop}
            />,
        );
        expect(markup).toContain(`Шаг ${openings.steps.length} из ${openings.steps.length}`);
        expect(markup).toContain(">Назад<");
        expect(markup).toContain(">Готово<");
        expect(markup).not.toContain(">Далее<");
    });

    it("clamps a step past the end and shows warnings and topic links", () => {
        const markup = renderToStaticMarkup(
            <TutorialDialog open topic="wall-material" initialStep={99} onClose={noop} />,
        );
        expect(markup).toContain('data-tutorial-note="warning"');
        expect(markup).toContain("без согласования запрещено");
        expect(markup).toContain('data-tutorial-related="walls"');
        expect(markup).toContain(">Готово<");
    });

    it("lists every topic in the index, grouped, with the current one marked", () => {
        const markup = renderToStaticMarkup(
            <TutorialTopicIndex topics={getTutorialTopics()} current="openings" onPick={noop} />,
        );
        for (const topic of getTutorialTopics())
            expect(markup).toContain(`data-tutorial-topic-option="${topic.id}"`);
        expect(markup).toContain('aria-label="Вкладки планировщика"');
        expect(markup).toContain('aria-label="Перед тем как рисовать"');
        expect(markup).toMatch(/aria-current="true"[^>]*data-tutorial-topic-option="openings"/);
        expect(markup.match(/aria-current=/g)).toHaveLength(1);
        expect(markup).toContain("6 шагов");
    });
});

describe("TutorialButton", () => {
    it("is a «?» icon named after its topic", () => {
        const markup = renderToStaticMarkup(<TutorialButton topic="walls" onOpen={noop} />);
        expect(markup).toContain('aria-label="Как пользоваться: Стены"');
        expect(markup).toContain('aria-haspopup="dialog"');
        expect(markup).toContain('data-tutorial-button="walls"');
        expect(markup).toContain('type="button"');
        expect(markup).toContain("<svg");
    });

    it("becomes a text link when given a label", () => {
        const markup = renderToStaticMarkup(
            <TutorialButton topic="measure" onOpen={noop}>
                Как измерить стены
            </TutorialButton>,
        );
        expect(markup).toContain(">Как измерить стены</button>");
        expect(markup).not.toContain("aria-label=");
        expect(markup).not.toContain("<svg");
    });
});

describe("tutorial illustrations", () => {
    it.each([...TUTORIAL_ILLUSTRATION_IDS])("draws %s as a labelled vector picture", (id) => {
        const markup = renderToStaticMarkup(<TutorialIllustration id={id} />);
        expect(markup).toMatch(/^<svg[^>]*role="img"/);
        expect(markup).toContain(`aria-label="${TUTORIAL_ILLUSTRATIONS[id].label}"`);
        expect(markup).toContain('viewBox="0 0 320 200"');
        // Vector only: a raster file would need rights paperwork.
        expect(markup).not.toMatch(/<image\b|<img\b|data:image/);
        expect((markup.match(/<(path|rect|circle|line|text)\b/g) ?? []).length).toBeGreaterThan(4);
    });

    it("gives each picture its own hatch pattern id", () => {
        const markup = renderToStaticMarkup(
            <>
                <TutorialIllustration id="wall-types" />
                <TutorialIllustration id="reveal-depth" />
            </>,
        );
        const ids = (markup.match(/<pattern id="[^"]+"/g) ?? []).map((match) =>
            match.slice('<pattern id="'.length, -1),
        );
        expect(ids).toHaveLength(2);
        expect(ids[0]).not.toBe(ids[1]);
        for (const id of ids) {
            expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
            expect(markup).toContain(`url(#${id})`);
        }
    });
});
