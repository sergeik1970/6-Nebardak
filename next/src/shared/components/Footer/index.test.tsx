import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Footer from ".";

const textOf = (html: string) => html.replace(/<[^>]+>/g, "").trim();

describe("Footer", () => {
    it("titles the footer with the hare and the product name", () => {
        const markup = renderToStaticMarkup(<Footer />);
        const title = markup.match(/<a[^>]*href="\/"[^>]*>([\s\S]*?)<\/a>/);

        expect(textOf(title?.[1] ?? "")).toBe("StilFanya");
        expect(title?.[1]).toMatch(/<svg[^>]*aria-hidden="true"/);
    });

    it("shows the seller's details that Robokassa's moderation looks for", () => {
        const text = textOf(renderToStaticMarkup(<Footer />));

        expect(text).toContain("Общество с ограниченной ответственностью «НПП ЮВЕЛИРСОФТ»");
        expect(text).toContain("ИНН 4401040304, ОГРН 1034408638142");
        expect(text).toContain("contact@stylefinder.online");
    });

    it("names StilFanya in every contact label and nowhere the old brand", () => {
        const markup = renderToStaticMarkup(<Footer />);

        expect(markup).toContain('aria-label="Контакты StilFanya"');
        expect(markup).toContain(
            'aria-label="Написать StilFanya в Telegram, откроется в новой вкладке"',
        );
        expect(markup).toContain('aria-label="Позвонить в StilFanya по номеру +7 905 150-52-04"');
        expect(markup).not.toContain("StyleFinder");
    });
});
