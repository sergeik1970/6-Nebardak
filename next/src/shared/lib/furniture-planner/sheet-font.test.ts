import { describe, expect, it } from "vitest";
import {
    FALLBACK_FACE,
    SHEET_FONT_FAMILY,
    SHEET_FONT_STACK,
    SHEET_FONT_URL,
    faceMetrics,
    loadSheetFont,
    sheetFontFace,
    sheetFontStack,
    textUnits,
} from "./sheet-font";

const respond = (body: Uint8Array | null, ok = true) =>
    (async () => ({
        ok,
        arrayBuffer: async () => (body ?? new Uint8Array()).buffer,
    })) as unknown as typeof fetch;

describe("sheet lettering", () => {
    it("measures the drafting faces narrower than the installed fallback", () => {
        expect(faceMetrics(sheetFontFace("osifont", "data:,")).advance).toBe(0.5);
        expect(faceMetrics(sheetFontFace(SHEET_FONT_FAMILY, "data:,")).advance).toBeLessThan(0.5);
        expect(faceMetrics()).toBe(FALLBACK_FACE);
        expect(FALLBACK_FACE.advance).toBeGreaterThan(0.5);
        // An unknown face is measured as the fallback, on the safe side.
        expect(faceMetrics(sheetFontFace("Something", "data:,"))).toBe(FALLBACK_FACE);
    });

    it("widens bold only for the fallback, whose bold is a wider face", () => {
        // The drafting faces have one weight: bold is the same letters, thickened.
        expect(faceMetrics(sheetFontFace(SHEET_FONT_FAMILY, "data:,")).bold).toBe(1);
        expect(faceMetrics(sheetFontFace("osifont", "data:,")).bold).toBe(1);
        // Arial Bold ran 6-9 % wider than Arial on the schedule headers in Edge.
        expect(FALLBACK_FACE.bold).toBeGreaterThanOrEqual(1.06);
    });

    it("counts narrow and wide letters apart", () => {
        expect(textUnits("Кат.*")).toBeLessThan(textUnits("помещ"));
        expect(textUnits("щ")).toBeGreaterThan(textUnits("о"));
        expect(textUnits("1:50")).toBe(3.5);
    });

    it("keeps the drafting stack behind any embedded face", () => {
        expect(SHEET_FONT_STACK).toBe("osifont, 'GOST type B', ISOCPEUR, Arial, sans-serif");
        expect(sheetFontStack()).toBe(SHEET_FONT_STACK);
        expect(sheetFontStack(sheetFontFace("osifont", "data:,"))).toBe(SHEET_FONT_STACK);
        expect(sheetFontStack(sheetFontFace(SHEET_FONT_FAMILY, "data:,"))).toBe(
            `'GOST 2.304-81 type A', ${SHEET_FONT_STACK}`,
        );
        // A family name cannot break out of the attribute or the CSS rule.
        expect(sheetFontFace(`x"';}<`, "data:,").family).toBe("x");
    });

    it("serves the font the site ships for the sheets", () => {
        expect(SHEET_FONT_URL).toBe("/fonts/gost-2.304-81/GOST2.304-81TypeA-Regular.ttf");
    });

    it("inlines a fetched font as a data URL in an @font-face rule", async () => {
        const font = await loadSheetFont(
            "/fonts/osifont/osifont.woff2",
            "osifont",
            respond(new Uint8Array([104, 105])),
        );
        expect(font).toEqual({
            family: "osifont",
            css: '@font-face{font-family:"osifont";src:url("data:font/woff2;base64,aGk=");}',
        });
    });

    it("gives up quietly so the drawings still export", async () => {
        expect(await loadSheetFont(undefined, undefined, respond(null, false))).toBeUndefined();
        expect(
            await loadSheetFont(undefined, undefined, respond(new Uint8Array())),
        ).toBeUndefined();
        const broken = (async () => {
            throw new Error("offline");
        }) as unknown as typeof fetch;
        expect(await loadSheetFont(undefined, undefined, broken)).toBeUndefined();
    });
});
