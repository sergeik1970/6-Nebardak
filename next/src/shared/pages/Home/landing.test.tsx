import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

// next/image wants Next's runtime config; a plain <img> is all these tests read.
vi.mock("next/image", () => ({
    default: ({
        priority: _priority,
        ...props
    }: React.ComponentProps<"img"> & { priority?: boolean }) => React.createElement("img", props),
}));
vi.mock("@/contexts/AuthContext", () => ({
    useAuth: () => ({ user: null, isAuthenticated: false, logout: vi.fn() }),
}));
vi.mock("@/contexts/AuthModalContext", () => ({
    useAuthModal: () => ({ openAuthModal: vi.fn() }),
}));

import Compare, { usPrice } from "./components/Compare";
import Hero from "./components/Hero";
import HowItWorks from "./components/HowItWorks";
import { landingImages } from "./landing-images";

const HOME_IMAGES = path.join(process.cwd(), "public/images/Home");
const LANDING_SCSS = path.join(process.cwd(), "src/shared/pages/Home/_landing.scss");

/** Every match of a global pattern (the project compiles to ES5: no iterator spread). */
const matches = (text: string, pattern: RegExp) => Array.from(text.matchAll(pattern));

/** The text a screen reader gets: alt and aria-label stand in for their element. */
const accessibleText = (html: string) =>
    html
        .replace(/<svg[^>]*aria-label="([^"]*)"[\s\S]*?<\/svg>/g, " $1 ")
        .replace(/<img[^>]*alt="([^"]*)"[^>]*>/g, " $1 ")
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim();

const inner = (html: string, open: RegExp) => {
    const start = html.search(open);
    expect(start).toBeGreaterThanOrEqual(0);
    const tag = html.slice(start).match(/^<(\w+)/)?.[1] ?? "";
    const end = html.indexOf(`</${tag}>`, start);
    return html.slice(start, end + tag.length + 3);
};

describe("home hero", () => {
    it("names the page with the StilFanya logo and the hidden description", () => {
        const markup = renderToStaticMarkup(<Hero />);
        const heading = inner(markup, /<h1[^>]*id="hero-title"/);

        expect(accessibleText(heading)).toBe(
            "StilFanya — дизайн-проект комнаты: стиль интерьера и планировка мебели",
        );
        // The horizontal logo, drawn in the heading's own (white) colour.
        expect(heading).toMatch(/<svg[^>]*viewBox="0 0 851.85 336"[^>]*role="img"/);
        expect(heading).toContain('fill="currentColor"');
        expect(markup).not.toMatch(/StyleFinder|StileFinder|landing-logo/);
    });

    it("keeps the test as the first call to action", () => {
        const markup = renderToStaticMarkup(<Hero />);

        expect(markup).toMatch(/<a[^>]*href="\/test"[^>]*>Начать тестирование<\/a>/);
    });
});

describe("home steps", () => {
    it("labels every «Перейти» with where it leads", () => {
        const markup = renderToStaticMarkup(<HowItWorks />);
        const links = matches(markup, /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g).map(
            ([, href, body]) => [href, accessibleText(body)],
        );

        expect(links).toEqual([
            ["/test", "Перейти к тесту стиля"],
            ["/questionnaire", "Перейти к тесту о вещах"],
            ["/planner", "Перейти в планировщик комнаты"],
        ]);
    });
});

describe("home comparison", () => {
    const markup = renderToStaticMarkup(<Compare />);

    it("compares Стильфаня with a design studio under one heading", () => {
        expect(accessibleText(inner(markup, /<h2[^>]*id="compare-title"/))).toBe(
            "Дизайн-проект: Стильфаня и дизайн-студия",
        );
        const titles = matches(markup, /<h3[^>]*>([\s\S]*?)<\/h3>/g).map(([, body]) =>
            // Only the plain copy counts; the lettered one is hidden from readers.
            accessibleText(body.replace(/<span aria-hidden="true"[\s\S]*?<\/span><\/span>/, "")),
        );
        expect(titles).toEqual(["Стильфаня", "Дизайн-студия"]);
        expect(markup).not.toMatch(/StyleFinder/);
    });

    it("keeps the copy's spelling fixes", () => {
        const text = accessibleText(markup);

        // Payments are off in this build: the price line stays as it was.
        expect(text).toContain("От 790 руб. за дизайн-проект");
        expect(usPrice(true)).toBe("Подписка 500 руб. в месяц");
        expect(text).toContain("От 90 000 руб. за дизайн-проект (30 м²)");
        expect(text).toContain("Доп. планы работ по отделке");
        expect(text).toContain("Для комнаты 15 м²");
    });

    it("names each term for screen readers", () => {
        const terms = matches(markup, /<dt>([\s\S]*?)<\/dt>/g).map(([, body]) =>
            accessibleText(body),
        );

        expect(terms).toEqual(["Стоимость", "Срок", "Подход", "Стоимость", "Срок", "Подход"]);
    });
});

describe("landing images", () => {
    const files = fs.readdirSync(HOME_IMAGES).filter((name) => name.startsWith("landing-"));
    const scss = fs.readFileSync(LANDING_SCSS, "utf8");
    const used: string[] = Object.values(landingImages)
        .map((image) => path.basename(image.src))
        .concat(matches(scss, /\/images\/Home\/(landing-[^")]+)/g).map(([, name]) => name));

    it("ships every picture the landing uses and nothing it does not", () => {
        expect(used.filter((name) => !files.includes(name))).toEqual([]);
        expect(files.filter((name) => !used.includes(name))).toEqual([]);
    });

    // A grey first row in the designer's PNG once drew a blue-grey line where
    // the first two screens meet, and a dark seam down the phone's tiled stone.
    it.each(used.filter((name) => name.startsWith("landing-marble")))(
        "%s has stone right up to every edge",
        async (name) => {
            const { data, info } = await sharp(path.join(HOME_IMAGES, name))
                .removeAlpha()
                .raw()
                .toBuffer({ resolveWithObject: true });
            const { width, height } = info;
            const mean = (pixels: Array<[number, number]>) =>
                [0, 1, 2].map(
                    (channel) =>
                        pixels.reduce(
                            (sum, [x, y]) => sum + data[(y * width + x) * 3 + channel],
                            0,
                        ) / pixels.length,
                );
            const row = (y: number) => mean(Array.from({ length: width }, (_, x) => [x, y]));
            const column = (x: number) => mean(Array.from({ length: height }, (_, y) => [x, y]));
            const distance = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));

            for (const [edge, inside] of [
                [row(0), row(8)],
                [row(height - 1), row(height - 9)],
                [column(0), column(8)],
                [column(width - 1), column(width - 9)],
            ]) {
                expect(distance(edge, inside)).toBeLessThan(12);
            }
        },
    );
});
