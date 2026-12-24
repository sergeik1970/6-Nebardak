import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSubscription, useSubscription } from "./useSubscription";

const auth = vi.hoisted(() => ({
    user: null as { subscriptionActiveUntil?: string | null } | null,
    isLoading: false,
}));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));

const NOW = Date.parse("2026-12-10T12:00:00.000Z");

const Probe = () => <output>{JSON.stringify(useSubscription())}</output>;
const probe = () =>
    JSON.parse(
        renderToStaticMarkup(<Probe />)
            .replace(/^<output>|<\/output>$/g, "")
            .replace(/&quot;/g, '"'),
    );

describe("subscription state", () => {
    beforeEach(() => {
        auth.user = null;
        auth.isLoading = false;
    });

    it("is active until the reported end", () => {
        const until = "2027-01-10T12:00:00.000Z";
        expect(readSubscription({ subscriptionActiveUntil: until }, false, NOW)).toEqual({
            active: true,
            activeUntil: until,
            loading: false,
        });
    });

    it("keeps an expired end date but is no longer active", () => {
        const until = "2026-12-01T00:00:00.000Z";
        expect(readSubscription({ subscriptionActiveUntil: until }, false, NOW)).toEqual({
            active: false,
            activeUntil: until,
            loading: false,
        });
    });

    it.each([
        ["a guest", null],
        ["a user without a subscription", { subscriptionActiveUntil: null }],
        ["an API that predates payments", {}],
        ["a damaged date", { subscriptionActiveUntil: "soon" }],
    ])("reads %s as no subscription", (_label, user) => {
        expect(readSubscription(user, false, NOW)).toEqual({
            active: false,
            activeUntil: null,
            loading: false,
        });
    });

    it("comes from the signed-in session and says while it still loads", () => {
        auth.isLoading = true;
        expect(probe()).toEqual({ active: false, activeUntil: null, loading: true });

        auth.isLoading = false;
        auth.user = { subscriptionActiveUntil: "2999-01-01T00:00:00.000Z" };
        expect(probe()).toEqual({
            active: true,
            activeUntil: "2999-01-01T00:00:00.000Z",
            loading: false,
        });
    });
});
