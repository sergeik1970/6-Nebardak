import { afterEach, expect, it, vi } from "vitest";
import { trackGoal } from ".";

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it("counts a completion without Yandex or cookies and retries the same receipt", async () => {
    vi.useFakeTimers();
    const send = vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue({ status: 204 });
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal("fetch", send);
    vi.stubGlobal("window", { crypto: globalThis.crypto, addEventListener: vi.fn() });
    vi.stubGlobal("sessionStorage", storage);

    trackGoal("login");
    expect(send).not.toHaveBeenCalled();
    trackGoal("test_complete", { style: "must-not-be-sent" });
    await vi.advanceTimersByTimeAsync(1100);
    expect(send).toHaveBeenCalledTimes(2);
    const [url, options] = send.mock.calls[0];
    expect(url).toBe("/api/site-traffic/action");
    expect(options).toMatchObject({ credentials: "omit", keepalive: true, mode: "same-origin" });
    expect(JSON.parse(options.body)).toEqual({ action: "test_complete", id: expect.any(String) });
    expect(send.mock.calls[1][1].body).toBe(options.body);
    expect(storage.removeItem).toHaveBeenCalled();
    trackGoal("test_complete");
    expect(send.mock.calls[2][1].body).not.toBe(options.body);
});

it("closes an error response, whose unread body would keep the request open", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn().mockResolvedValue(undefined);
    const send = vi
        .fn()
        .mockResolvedValueOnce({ status: 404, body: { cancel } })
        .mockResolvedValue({ status: 204, body: null });
    vi.stubGlobal("fetch", send);
    vi.stubGlobal("window", { crypto: globalThis.crypto, addEventListener: vi.fn() });
    vi.stubGlobal("sessionStorage", { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() });

    trackGoal("test_start");
    await vi.advanceTimersByTimeAsync(1100);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
});
