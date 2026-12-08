import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import FurnishVariantsBar from "./FurnishVariantsBar";

const noop = () => undefined;

const render = (props: Partial<React.ComponentProps<typeof FurnishVariantsBar>> = {}) =>
    renderToStaticMarkup(
        <FurnishVariantsBar
            variants={[
                { label: "Кровать у левой стены", pieces: 5 },
                { label: "Кровать у окна", pieces: 4 },
            ]}
            active={0}
            onSelect={noop}
            running={false}
            progress={null}
            status=""
            briefSummary="2 взрослых"
            shortfall={false}
            focusRequest={0}
            onShowShortfall={noop}
            onChoose={noop}
            onMore={noop}
            onEdit={noop}
            onCancel={noop}
            onEditAnswers={noop}
            onRetakeTest={noop}
            onShake={noop}
            onAllowNarrowPassage={noop}
            onAbort={noop}
            {...props}
        />,
    );

describe("FurnishVariantsBar", () => {
    it("offers «Встряхнуть» beside «Сгенерировать ещё»", () => {
        const markup = render();
        expect(markup).toContain('data-furnish-shake="true"');
        expect(markup).toContain(">Встряхнуть<");
        expect(markup.indexOf("Встряхнуть")).toBeLessThan(markup.indexOf("Сгенерировать ещё"));
    });

    it("says Ctrl+Z brings back the variants from before a shake", () => {
        expect(render()).not.toContain("Прежние варианты вернёт Ctrl+Z");
        expect(render({ shakeUndoable: true })).toContain("Прежние варианты вернёт Ctrl+Z");
    });

    it("offers to retake the test from the start", () => {
        const markup = render();
        expect(markup).toContain('data-furnish-retake-test="true"');
        expect(markup).toContain(">Пройти тест заново<");
    });

    it("has the 600 mm passage checkbox, off unless asked for", () => {
        const off = render();
        expect(off).toContain("Разрешить проходы 600 мм, если не хватает места");
        expect(off).not.toMatch(/data-furnish-narrow-passage="true"[^>]*checked/);
        expect(render({ allowNarrowPassage: true })).toMatch(
            /type="checkbox"[^>]*checked=""[^>]*data-furnish-narrow-passage|data-furnish-narrow-passage="true"[^>]*checked=""/,
        );
    });

    it("hides the choices while the variants are being made", () => {
        const markup = render({ running: true });
        expect(markup).not.toContain("Встряхнуть");
        expect(markup).not.toContain("Пройти тест заново");
        expect(markup).not.toContain("600 мм");
    });
});
