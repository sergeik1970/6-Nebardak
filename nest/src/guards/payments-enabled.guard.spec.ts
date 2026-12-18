import { NotFoundException } from "@nestjs/common";
import { PaymentsEnabledGuard } from "./payments-enabled.guard";

describe("PaymentsEnabledGuard", () => {
    const originalValue = process.env.PAYMENTS_ENABLED;
    const guard = new PaymentsEnabledGuard();

    afterEach(() => {
        if (originalValue === undefined) {
            delete process.env.PAYMENTS_ENABLED;
        } else {
            process.env.PAYMENTS_ENABLED = originalValue;
        }
    });

    it.each([undefined, "", "false"])(
        "hides every payments route while PAYMENTS_ENABLED=%p",
        (value) => {
            if (value === undefined) delete process.env.PAYMENTS_ENABLED;
            else process.env.PAYMENTS_ENABLED = value;

            expect(() => guard.canActivate()).toThrow(NotFoundException);
        },
    );

    it("allows payments routes only when explicitly enabled", () => {
        process.env.PAYMENTS_ENABLED = "true";

        expect(guard.canActivate()).toBe(true);
    });
});
