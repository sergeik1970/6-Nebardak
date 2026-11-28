import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/contexts/AuthContext", () => ({
    useAuth: () => ({ user: null, isAuthenticated: false, logout: vi.fn() }),
}));

import Navigation from ".";

const textOf = (html: string) => html.replace(/<[^>]+>/g, "").trim();

describe("Navigation", () => {
    it("links home with the hare and the visible product name", () => {
        const markup = renderToStaticMarkup(<Navigation />);
        const home = markup.match(
            /<a[^>]*aria-label="StilFanya — перейти на главную"[^>]*>([\s\S]*?)<\/a>/,
        );

        expect(home).not.toBeNull();
        expect(home?.[0]).toContain('href="/"');
        expect(textOf(home?.[1] ?? "")).toBe("StilFanya");
        // The name is already in the label, so the drawing stays out of the accessibility tree.
        expect(home?.[1]).toMatch(/<svg[^>]*viewBox="0 0 400 403.35"[^>]*aria-hidden="true"/);
    });

    it("titles the mobile menu with the product name and drops the old brand", () => {
        const markup = renderToStaticMarkup(<Navigation />);
        const dialog = markup.slice(markup.indexOf('id="mobile-navigation"'));
        const title = dialog.match(/<a[^>]*>([\s\S]*?)<\/a>/);

        expect(textOf(title?.[1] ?? "")).toBe("StilFanya");
        expect(title?.[1]).toMatch(/<svg[^>]*aria-hidden="true"/);
        expect(markup).not.toMatch(/StyleFinder|logo\.fd48b8dd1023/);
    });
});
