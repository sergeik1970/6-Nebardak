import { DataSource } from "typeorm";
import { SubscriptionLookup } from "./subscription-lookup.service";

describe("SubscriptionLookup", () => {
    const original = {
        PAYMENTS_ENABLED: process.env.PAYMENTS_ENABLED,
        ROBOKASSA_TEST_MODE: process.env.ROBOKASSA_TEST_MODE,
    };

    afterAll(() => {
        for (const [key, value] of Object.entries(original)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    const lookup = () => {
        const query = jest.fn().mockResolvedValue([]);
        const service = new SubscriptionLookup({
            query,
        } as unknown as DataSource);
        return { service, query };
    };

    it("answers null without a query while payments are off", async () => {
        process.env.PAYMENTS_ENABLED = "false";
        const { service, query } = lookup();

        await expect(service.activeUntil(7)).resolves.toBeNull();
        expect(query).not.toHaveBeenCalled();
    });

    it.each([
        ["true", true],
        ["false", false],
    ])(
        "ignores test months unless the shop is in test mode (%s)",
        async (testMode, expected) => {
            process.env.PAYMENTS_ENABLED = "true";
            process.env.ROBOKASSA_TEST_MODE = testMode;
            const { service, query } = lookup();

            await service.isActive(7);

            expect(query.mock.calls[0][0]).toContain(
                `(NOT "is_test" OR $2::boolean)`,
            );
            expect(query.mock.calls[0][1]).toEqual([7, expected]);
        },
    );
});
