import { checkedWish } from "./furnish-wish.controller";

describe("checkedWish", () => {
    const valid = {
        desk: true,
        order: ["open-center", "daylight"],
        unsupported: false,
    };
    it("keeps only recognised settings and preserves priority", () => {
        expect(checkedWish({ ...valid, placements: [1] })).toEqual(valid);
    });
    it.each([
        {},
        null,
        { ...valid, desk: "yes" },
        { ...valid, order: ["remove-door"] },
        { ...valid, order: ["daylight", "daylight"] },
    ])("rejects invalid answers", (value) => {
        expect(() => checkedWish(value)).toThrow();
    });
});
