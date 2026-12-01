import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearBriefDraft, saveBriefDraft } from "@/shared/lib/furniture-planner/pending-brief";
import BriefPage from ".";

vi.mock("next/router", () => ({ useRouter: () => ({ push: () => Promise.resolve(true) }) }));
vi.mock("@/shared/components/Footer", () => ({ default: () => null }));
vi.mock("@/shared/lib/project-scope/ProjectScope", () => ({ useProjectId: () => null }));

describe("the test page", () => {
    afterEach(() => clearBriefDraft());

    it("names itself without a step number of its own", () => {
        const markup = renderToStaticMarkup(<BriefPage />);

        expect(markup).toContain("Тест о вещах");
        // The project's steps above it already count «1 Стиль, 2 Планировка, 3 Итог».
        expect(markup).not.toMatch(/Шаг \d/);
    });

    it("opens with what was typed before the page reopened", () => {
        // Typed as a guest; the page then reopened (here, with no store at all: memory carries it).
        saveBriefDraft({ version: 1, adults: 4, desks: 1 }, null);

        const markup = renderToStaticMarkup(<BriefPage />);

        expect(markup).toContain("Сколько именно взрослых");
        expect(markup).toMatch(/-desks" checked="" value="1"/);
    });
});
