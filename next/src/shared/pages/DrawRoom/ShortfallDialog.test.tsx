import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RoomOutcome } from "./furnish-apartment";
import ShortfallDialog from "./ShortfallDialog";

const room: RoomOutcome = {
    signature: "room",
    name: "Спальня",
    kind: "bedroom",
    suggested: false,
    status: "furnished",
    message: "",
    requested: [
        { definitionId: "double-bed", count: 1 },
        { definitionId: "sofa-three", count: 1 },
        { definitionId: "bedside-table", count: 2 },
        { definitionId: "tv", count: 1 },
    ],
    changes: [
        {
            kind: "smaller",
            definitionId: "sofa-three",
            from: "Диван на 3 места",
            to: "Диван на 2 места",
            reason: "диван на 3 места не помещается",
        },
        { kind: "left-out", definitionId: "bedside-table", count: 1, reason: "тумбам тесно" },
        { kind: "left-out", definitionId: "bedside-table", count: 1, reason: "тумбам тесно" },
    ],
    unplaced: [{ definitionId: "tv", count: 1 }],
};

const render = () =>
    renderToStaticMarkup(
        <ShortfallDialog
            open
            rooms={[room]}
            notes={["Не хватило комнат: 1 стол не поставлено."]}
            onRecount={() => undefined}
            onClose={() => undefined}
        />,
    );

describe("«Не всё поместилось»", () => {
    it("says each thing given up once", () => {
        const markup = render();

        expect(markup.match(/Прикроватная тумба/g)).toHaveLength(1);
        expect(markup).toContain("Без предмета «Прикроватная тумба» (2 шт.): тумбам тесно.");
        expect(markup).toContain("Не нашлось места: Телевизор.");
        expect(markup).toContain("Не хватило комнат: 1 стол не поставлено.");
    });

    it("marks what is missing in words that fit any piece", () => {
        const markup = render();

        // «Телевизор не поместилось» did not agree; the plan is what it speaks of now.
        expect(markup).not.toContain("не поместилось</small>");
        expect(markup).toContain("Телевизор<small>нет на плане</small>");
        // A smaller sofa is still on the plan: no mark.
        expect(markup).toMatch(/Диван<\/span>/);
    });
});
