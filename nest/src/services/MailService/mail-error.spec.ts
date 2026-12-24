import { mailErrorDetails } from "./mail-error";

describe("mailErrorDetails", () => {
    it("names the SMTP failure without quoting the server", () => {
        const error = Object.assign(
            new Error("Invalid login: 535 maria@example.com rejected"),
            {
                code: "EAUTH",
                response: "535 maria@example.com rejected",
                responseCode: 535,
                command: "AUTH PLAIN",
            },
        );

        const details = mailErrorDetails(error);

        expect(details).toEqual({
            reason: "Error",
            code: "EAUTH",
            responseCode: 535,
            command: "AUTH PLAIN",
        });
    });

    it("leaves out what the error does not have", () => {
        expect(mailErrorDetails(new TypeError("x"))).toEqual({
            reason: "TypeError",
        });
        expect(mailErrorDetails("maria@example.com")).toEqual({
            reason: "unknown",
        });
        expect(mailErrorDetails(null)).toEqual({ reason: "unknown" });
    });

    it("drops a code or a command that is not a plain label", () => {
        const error = Object.assign(new Error("x"), {
            code: { address: "maria@example.com" },
            responseCode: "550 maria@example.com",
            command: "RCPT TO:<maria@example.com>",
        });

        expect(mailErrorDetails(error)).toEqual({ reason: "Error" });
    });
});
