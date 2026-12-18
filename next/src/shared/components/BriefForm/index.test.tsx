import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import BriefForm, { draftFromBrief } from ".";

const render = (initial?: Parameters<typeof draftFromBrief>[0], variant?: "page" | "dialog") =>
    renderToStaticMarkup(
        <BriefForm
            id="apartment-brief"
            value={draftFromBrief(initial)}
            onChange={() => undefined}
            onSubmit={() => undefined}
            variant={variant}
        />,
    );

const count = (markup: string, pattern: RegExp) => (markup.match(pattern) ?? []).length;

describe("BriefForm", () => {
    it("keeps the hooks the planner's tests rely on", () => {
        const markup = render();

        expect(markup).toContain('id="apartment-brief"');
        expect(markup).toContain('data-apartment-brief="true"');
        expect(count(markup, /data-brief-priority="/g)).toBe(6);
        expect(markup).toContain('aria-label="Выше: Больше мест хранения"');
        expect(markup).toContain('aria-label="Ниже: Больше спальное место"');
        expect(markup).toContain("Что важнее, если места не хватит");
    });

    it("keeps the arrows at either end of the ranking focusable", () => {
        const markup = render();
        const arrows = Array.from(
            markup.matchAll(/<button type="button" aria-label="(Выше|Ниже): [^"]*"[^>]*>/g),
            ([tag]) => tag,
        );

        expect(arrows).toHaveLength(12);
        // A disabled button drops the keyboard to the page once its item reaches the end.
        expect(arrows.some((tag) => tag.includes('disabled=""'))).toBe(false);
        expect(arrows[0]).toContain('aria-disabled="true"');
        expect(arrows[1]).toContain('aria-disabled="false"');
        expect(arrows[11]).toContain('aria-disabled="true"');
        // The new order is said aloud.
        expect(markup).toContain('role="status" data-brief-ranking-status="true"');
    });

    it("asks every question of the team's test in three blocks", () => {
        const markup = render();

        for (const block of ["sleep", "work", "storage", "priorities"])
            expect(markup).toContain(`data-brief-block="${block}"`);
        for (const question of [
            "adults",
            "babies",
            "children",
            "sofaSeats",
            "armchairs",
            "bedsideTables",
            "tv",
            "desks",
            "dressingTable",
            "longHangers",
            "shortHangers",
            "shelfBlocks",
            "shoePairs",
            "bulkyItems",
            "bookMeters",
        ])
            expect(markup).toContain(`data-brief-question="${question}"`);
        // The team's rules are shown, not only applied.
        expect(markup).toContain(
            "1 вешалка ≈ 12 см штанги: 20 вешалок = 2,4 м штанги = шкаф 1,2 м в два яруса или шкаф 2,4 м",
        );
        expect(markup).toContain("1 пара ≈ 25 см полки: 20 пар = 5 полок по 1 м");
        expect(markup).toContain("1 м полки ≈ 30 книг");
        expect(markup).toContain("Каждая — минимум 0,5 м² пола или антресоль 40 см высотой");
    });

    it("leaves storage unanswered by default and says how wardrobes are then chosen", () => {
        const markup = render();

        // Nothing in block 3 is ticked until the person answers.
        const storageBlock = markup.slice(markup.indexOf('data-brief-block="storage"'));
        expect(
            storageBlock.slice(0, storageBlock.indexOf('data-brief-block="priorities"')),
        ).not.toMatch(/checked=""/);
        expect(markup).toContain("Без ответов шкафы подберём по площади комнат");
    });

    it("shows the wardrobe total and books apart once storage is answered", () => {
        const markup = render({ version: 1, storage: { longHangers: "10-20" } });

        expect(markup).toContain("Шкафы высотой 2200 мм:");
        expect(markup).toContain("4,4 м");
        expect(markup).toContain("Книги отдельно:");
        expect(markup).toContain("Очистить ответы о хранении");
        // «Очистить» goes with the answers; the total it leaves behind can take the focus.
        expect(markup).toMatch(/<p class="[^"]*" aria-live="polite" tabindex="-1">Шкафы высотой/);
    });

    it("opens the exact-number field only for «3+»", () => {
        expect(render()).not.toContain("Сколько именно взрослых");
        expect(render({ version: 1, adults: 4 })).toContain("Сколько именно взрослых");
    });

    it("ticks the saved answers", () => {
        const markup = render({ version: 1, tv: "none", bedsideTables: "two", sofaSeats: 3 });

        expect(markup).toMatch(/-tv" checked="" value="none"/);
        expect(markup).toMatch(/-bedsideTables" checked="" value="two"/);
        expect(markup).toMatch(/-sofaSeats" checked="" value="3"/);
    });
});
