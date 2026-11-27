import { afterEach, describe, expect, it, vi } from "vitest";
import { metrikaSafeUrl } from "./metrika";

describe("metrikaSafeUrl", () => {
    it("drops the one-time token of password-reset and e-mail links", () => {
        expect(metrikaSafeUrl("https://stylefinder.online/auth/reset?token=secret-123")).toBe(
            "https://stylefinder.online/auth/reset",
        );
        expect(metrikaSafeUrl("https://stylefinder.online/auth/verify?token=abc#done")).toBe(
            "https://stylefinder.online/auth/verify",
        );
    });

    it("keeps traffic-source tags and drops project ids and other state", () => {
        expect(
            metrikaSafeUrl(
                "https://stylefinder.online/test?project=42&utm_source=vk&utm_campaign=spring&yclid=7",
            ),
        ).toBe("https://stylefinder.online/test?utm_source=vk&utm_campaign=spring&yclid=7");
    });

    it("returns an empty string for something that is not a URL", () => {
        expect(metrikaSafeUrl("not a url")).toBe("");
    });
});

describe("sendMetrikaHit", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    it("sends neither the token nor a token-bearing referrer of our own", async () => {
        const ym = vi.fn();
        vi.stubGlobal("window", {
            ym,
            location: { origin: "https://stylefinder.online", hostname: "stylefinder.online" },
        });
        vi.stubGlobal("document", {
            createElement: () => ({}),
            head: { appendChild: () => undefined },
        });
        const { loadMetrika, sendMetrikaHit } = await import("./metrika");
        loadMetrika(1);
        sendMetrikaHit(
            "https://stylefinder.online/auth/reset?token=secret",
            "https://yandex.ru/search/?text=stylefinder",
        );
        sendMetrikaHit(
            "https://stylefinder.online/projects",
            "https://stylefinder.online/auth/reset?token=secret",
        );
        const hits = ym.mock.calls.filter((call) => call[1] === "hit");
        expect(hits).toEqual([
            [
                1,
                "hit",
                "https://stylefinder.online/auth/reset",
                { referer: "https://yandex.ru/search/?text=stylefinder" },
            ],
            [
                1,
                "hit",
                "https://stylefinder.online/projects",
                { referer: "https://stylefinder.online/auth/reset" },
            ],
        ]);
        expect(JSON.stringify(ym.mock.calls)).not.toContain("secret");
    });
});
