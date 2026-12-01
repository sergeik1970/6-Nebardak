/**
 * Lettering for the drawing sheets. A sheet is rasterised from an SVG image,
 * which cannot reach the page's web fonts, so a drafting face has to travel
 * inside the SVG as a data URL. Without one the stack falls back to whatever
 * the machine has installed, which is how the sheets looked before.
 */

export interface PlanSheetFont {
    /** The family its @font-face rule declares, e.g. "osifont". */
    family: string;
    /** A complete @font-face rule with the font inlined as a data URL. */
    css: string;
}

/** The drafting faces in the order a designer would pick them, then a plain fallback. */
export const SHEET_FONT_STACK = "osifont, 'GOST type B', ISOCPEUR, Arial, sans-serif";
/**
 * The face shipped with the site for the sheets: GOST 2.304-81 type A
 * (Apache 2.0, embedding allowed), in public/fonts. The name is ours: an
 * @font-face rule may call the face anything.
 */
export const SHEET_FONT_FAMILY = "GOST 2.304-81 type A";
/** Where the font file is served from; a missing file just leaves the fallback stack. */
export const SHEET_FONT_URL = "/fonts/gost-2.304-81/GOST2.304-81TypeA-Regular.ttf";

/**
 * How a face fills its em: the average advance of one letter, its capital
 * height, and how much wider its bold runs.
 */
export interface FaceMetrics {
    advance: number;
    cap: number;
    bold: number;
}

/**
 * Per family, lower-cased. GOST type A was measured from its file (about 0.37
 * em per letter of Russian text, capitals 0.637 em); osifont and the others
 * are the usual figures for ISO 3098 lettering. Each comes in one weight, so
 * its bold is drawn thicker but no wider.
 */
const FACES: Record<string, FaceMetrics> = {
    "gost 2.304-81 type a": { advance: 0.38, cap: 0.637, bold: 1 },
    osifont: { advance: 0.5, cap: 0.7, bold: 1 },
    isocpeur: { advance: 0.5, cap: 0.7, bold: 1 },
    "gost type b": { advance: 0.55, cap: 0.7, bold: 1 },
};
/**
 * Arial, the widest face the stack can fall back to. Without an embedded face
 * nobody knows which installed one will draw, so estimates stay on the safe side.
 * Its bold is a face of its own, 6-9 % wider in Edge on the schedules' headers.
 */
export const FALLBACK_FACE: FaceMetrics = { advance: 0.55, cap: 0.716, bold: 1.09 };

export const faceMetrics = (font?: PlanSheetFont): FaceMetrics =>
    (font && FACES[font.family.toLowerCase()]) ?? FALLBACK_FACE;

/**
 * A string's width in average letters: stops, brackets and spaces take about
 * half a letter, «ш», «м» and their like a third more, other capitals a fifth.
 * Narrow headers decide on a millimetre, so a plain count is not enough.
 */
export const textUnits = (value: string) =>
    Array.from(value).reduce(
        (sum, letter) =>
            sum +
            (/[\s.,:;!'"|*()[\]\-iIlгjtf]/.test(letter)
                ? 0.5
                : /[мшщжфюыМШЩЖФЮЫmwMW]/.test(letter)
                  ? 1.35
                  : letter !== letter.toLowerCase()
                    ? 1.2
                    : 1),
        0,
    );

const safeFamily = (family: string) => family.replace(/[^\w .-]/g, "").trim();

/** The embedded face goes first; the stack still covers glyphs it lacks. */
export const sheetFontStack = (font?: PlanSheetFont) => {
    const family = font ? safeFamily(font.family) : "";
    return family && family.toLowerCase() !== "osifont"
        ? `'${family}', ${SHEET_FONT_STACK}`
        : SHEET_FONT_STACK;
};

export const sheetFontFace = (family: string, dataUrl: string): PlanSheetFont => {
    const name = safeFamily(family);
    return { family: name, css: `@font-face{font-family:"${name}";src:url("${dataUrl}");}` };
};

const FONT_TYPES: Record<string, string> = {
    woff2: "font/woff2",
    woff: "font/woff",
    otf: "font/otf",
    ttf: "font/ttf",
};

const toBase64 = (bytes: Uint8Array) => {
    let binary = "";
    // Chunked: one call with a whole font's bytes overflows the call stack.
    for (let index = 0; index < bytes.length; index += 0x8000) {
        binary += String.fromCharCode(...Array.from(bytes.subarray(index, index + 0x8000)));
    }
    return btoa(binary);
};

/**
 * Fetches the drafting face for embedding. Any failure resolves to nothing:
 * the drawings must still export, only in the fallback lettering.
 */
export const loadSheetFont = async (
    url = SHEET_FONT_URL,
    family = SHEET_FONT_FAMILY,
    fetcher: typeof fetch = fetch,
): Promise<PlanSheetFont | undefined> => {
    try {
        const response = await fetcher(url);
        if (!response.ok) return undefined;
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!bytes.length) return undefined;
        const extension = /\.(\w+)(?:[?#].*)?$/.exec(url)?.[1]?.toLowerCase() ?? "";
        const type = FONT_TYPES[extension] ?? "font/ttf";
        return sheetFontFace(family, `data:${type};base64,${toBase64(bytes)}`);
    } catch {
        return undefined;
    }
};
