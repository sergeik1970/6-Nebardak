import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { CsrfGuard } from "./csrf.guard";
import { SkipCsrf } from "./skip-csrf.decorator";

class Handlers {
    regular(): void {}

    @SkipCsrf()
    callback(): void {}
}

@SkipCsrf()
class MarkedController {
    regular(): void {}
}

function makeContext(
    method: string,
    headers: Record<string, string>,
    // eslint-disable-next-line @typescript-eslint/ban-types
    handler: Function = Handlers.prototype.regular,
    // eslint-disable-next-line @typescript-eslint/ban-types
    controller: Function = Handlers,
): ExecutionContext {
    return {
        getType: () => "http",
        getHandler: () => handler,
        getClass: () => controller,
        switchToHttp: () => ({
            getRequest: () => ({ method, headers }),
        }),
    } as unknown as ExecutionContext;
}

describe("CsrfGuard", () => {
    const guard = new CsrfGuard(new Reflector());
    const originalEnvironment = {
        NODE_ENV: process.env.NODE_ENV,
        PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN,
    };

    beforeEach(() => {
        process.env.NODE_ENV = "test";
        process.env.PUBLIC_ORIGIN = "https://stylefinder.example";
    });

    afterAll(() => {
        for (const [key, value] of Object.entries(originalEnvironment)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    it.each(["GET", "HEAD", "OPTIONS"])(
        "lets safe %s requests through",
        (method) => {
            expect(guard.canActivate(makeContext(method, {}))).toBe(true);
        },
    );

    it("accepts a same-origin state change with the marker header", () => {
        expect(
            guard.canActivate(
                makeContext("POST", {
                    origin: "https://stylefinder.example",
                    "sec-fetch-site": "same-origin",
                    "x-requested-with": "stylefinder",
                }),
            ),
        ).toBe(true);
    });

    it("accepts a non-browser client that sends the header without Origin", () => {
        expect(
            guard.canActivate(
                makeContext("DELETE", { "x-requested-with": "stylefinder" }),
            ),
        ).toBe(true);
    });

    it.each([
        ["no marker header", { origin: "https://stylefinder.example" }],
        [
            "a wrong marker value",
            {
                origin: "https://stylefinder.example",
                "x-requested-with": "XMLHttpRequest",
            },
        ],
        [
            "a foreign Origin",
            {
                origin: "https://evil.example",
                "x-requested-with": "stylefinder",
            },
        ],
        [
            "a cross-site fetch",
            {
                "sec-fetch-site": "cross-site",
                "x-requested-with": "stylefinder",
            },
        ],
        [
            "a sibling-subdomain fetch",
            {
                "sec-fetch-site": "same-site",
                "x-requested-with": "stylefinder",
            },
        ],
    ])("rejects a state change with %s", (_label, headers) => {
        expect(() => guard.canActivate(makeContext("POST", headers))).toThrow(
            ForbiddenException,
        );
    });

    it("lets a handler marked @SkipCsrf() through without the marker or a same Origin", () => {
        expect(
            guard.canActivate(
                makeContext(
                    "POST",
                    {
                        origin: "https://auth.robokassa.ru",
                        "sec-fetch-site": "cross-site",
                    },
                    Handlers.prototype.callback,
                ),
            ),
        ).toBe(true);
    });

    it("does not let a class-level marker exempt every handler", () => {
        expect(() =>
            guard.canActivate(
                makeContext(
                    "POST",
                    {},
                    MarkedController.prototype.regular,
                    MarkedController,
                ),
            ),
        ).toThrow(ForbiddenException);
    });
});
