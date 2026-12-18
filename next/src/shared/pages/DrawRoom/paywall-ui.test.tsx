import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createSampleRoomScene } from "./paywall";
import { purchaseStep } from "./PlannerPurchase";
import ProjectTools, { DEFAULT_DRAWING_LAYERS } from "./ProjectTools";
import ResultPanel from "./ResultPanel";
import { HELP_TOUR_ITEMS, helpTourItems } from "./tutorials/help-tour";

vi.mock("@/shared/lib/analytics", () => ({ trackGoal: () => undefined }));

const noop = () => undefined;

const renderTools = (locked?: boolean) =>
    renderToStaticMarkup(
        <ProjectTools
            scene={createSampleRoomScene()}
            onLoad={noop}
            onClear={noop}
            status="saved"
            layers={DEFAULT_DRAWING_LAYERS}
            onLayers={noop}
            measuring={false}
            onMeasure={noop}
            locked={locked}
        />,
    );

describe("planner paywall controls", () => {
    it("keeps the project menu as it was without the lock", () => {
        const html = renderTools();
        expect(html).toContain("Открыть файл чертежа");
        expect(html).toContain("Очистить чертёж…");
        expect(html).not.toContain("комнату-образец");
    });

    it("opens no drawing file and clears back to the sample when locked", () => {
        const html = renderTools(true);
        expect(html).toContain("Скачать чертёж");
        expect(html).not.toContain("Открыть файл чертежа");
        expect(html).toMatch(/<input type="file"[^>]*disabled=""/);
        expect(html).toContain("Вернуть комнату-образец…");
        expect(html).not.toContain("Очистить чертёж…");
    });

    it("shows an extra offer under the result only when given one", () => {
        const props = {
            furnitureOnly: false,
            onToggleFurnitureOnly: noop,
            rooms: [],
            unassigned: [],
            conflictCount: 0,
            status: "",
            busy: false,
            onDownload: noop,
            onPrint: noop,
        };
        expect(renderToStaticMarkup(<ResultPanel {...props} />)).not.toContain(
            "data-planner-paywall",
        );
        const html = renderToStaticMarkup(
            <ResultPanel
                {...props}
                extra={
                    <button type="button" data-planner-paywall="designer">
                        Доработка
                    </button>
                }
            />,
        );
        expect(html).toContain('data-planner-paywall="designer"');
        expect(html.indexOf("Печать")).toBeLessThan(html.indexOf("Доработка"));
    });

    it("asks a guest to sign in before the checkout", () => {
        expect(purchaseStep(false)).toBe("sign-in");
        expect(purchaseStep(true)).toBe("checkout");
    });

    it("keeps the help tour off the closed tabs when locked", () => {
        expect(helpTourItems(false)).toBe(HELP_TOUR_ITEMS);
        expect(helpTourItems(true)).toBe(helpTourItems(true));
        const other = helpTourItems(true).find((item) => item.id === "other-tabs");
        expect(other?.text).not.toMatch(/стены|двери/i);
        expect(helpTourItems(true).map((item) => item.id)).toEqual(
            HELP_TOUR_ITEMS.map((item) => item.id),
        );
    });
});
