import { EventEmitter } from "node:events";
import { request } from "node:https";
import { RelayRobokassaTransport } from "./robokassa-transport";

jest.mock("node:https", () => ({ request: jest.fn() }));

class FakeRequest extends EventEmitter {
    body = "";
    destroy = jest.fn((error?: Error) => {
        if (error) this.emit("error", error);
    });
    end(body: string): void {
        this.body = body;
    }
}

const requestMock = request as unknown as jest.Mock;

describe("RelayRobokassaTransport", () => {
    beforeEach(() => requestMock.mockReset());

    it("connects to the relay but speaks TLS and HTTP to auth.robokassa.ru", async () => {
        const outgoing = new FakeRequest();
        requestMock.mockImplementation((_options, onResponse) => {
            setImmediate(() => {
                const incoming = Object.assign(new EventEmitter(), {
                    statusCode: 200,
                    destroy: jest.fn(),
                });
                onResponse(incoming);
                incoming.emit("data", Buffer.from("OK1005"));
                incoming.emit("end");
            });
            return outgoing;
        });

        const response = await new RelayRobokassaTransport(
            "robokassa-relay",
            8443,
        ).postForm("/Merchant/Recurring", "MerchantLogin=shop&OutSum=500.00");

        expect(response).toEqual({ status: 200, body: "OK1005" });
        const options = requestMock.mock.calls[0][0];
        expect(options).toMatchObject({
            host: "robokassa-relay",
            port: 8443,
            servername: "auth.robokassa.ru",
            method: "POST",
            path: "/Merchant/Recurring",
            headers: {
                Host: "auth.robokassa.ru",
                "Content-Type": "application/x-www-form-urlencoded",
                "Content-Length": 32,
            },
        });
        // Certificate checks stay on: nothing turns rejectUnauthorized off.
        expect(options.rejectUnauthorized).toBeUndefined();
        expect(outgoing.body).toBe("MerchantLogin=shop&OutSum=500.00");
    });

    it("fails when the relay cannot be reached", async () => {
        requestMock.mockImplementation(() => {
            const outgoing = new FakeRequest();
            setImmediate(() =>
                outgoing.emit("error", new Error("connect ECONNREFUSED")),
            );
            return outgoing;
        });

        await expect(
            new RelayRobokassaTransport("robokassa-relay", 8443).postForm(
                "/Merchant/Recurring",
                "",
            ),
        ).rejects.toThrow("ECONNREFUSED");
    });

    it("gives up on a request that times out", async () => {
        const outgoing = new FakeRequest();
        requestMock.mockImplementation(() => {
            setImmediate(() => outgoing.emit("timeout"));
            return outgoing;
        });

        await expect(
            new RelayRobokassaTransport("robokassa-relay", 8443).postForm(
                "/Merchant/Recurring",
                "",
            ),
        ).rejects.toMatchObject({
            message: "Robokassa request timed out",
            code: "ETIMEDOUT",
        });
    });
});
