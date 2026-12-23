import { request } from "node:https";
import { ROBOKASSA_HOST } from "./robokassa";

export interface RobokassaResponse {
    status: number;
    body: string;
}

/** Server-to-server calls to auth.robokassa.ru; tests replace it. */
export interface RobokassaTransport {
    postForm(path: string, body: string): Promise<RobokassaResponse>;
}

/** Calls to Robokassa's receipt service (robofiscal.ts); tests replace it. */
export interface ReceiptTransport {
    postToken(path: string, body: string): Promise<RobokassaResponse>;
}

/** Tests replace the relay transports through these tokens. */
export const ROBOKASSA_TRANSPORT = Symbol("ROBOKASSA_TRANSPORT");
export const RECEIPT_TRANSPORT = Symbol("RECEIPT_TRANSPORT");

const RECEIPT_HOST = "ws.roboxchange.com";
const RECEIPT_RELAY_HOST = "robokassa-receipt-relay";
const RECEIPT_RELAY_PORT = 8443;

/** Set on an error that came before the server could get the request. */
const NOT_SENT = Symbol("NOT_SENT");

/** True when the request surely never reached Robokassa. */
export const wasNotSent = (error: unknown): boolean =>
    typeof error === "object" && error !== null && NOT_SENT in error;

const TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 64 * 1024;

/**
 * Nest has no internet route of its own: the robokassa-relay container
 * passes raw TCP to auth.robokassa.ru:443. TLS runs end to end, so the
 * certificate is still checked against Robokassa's name.
 */
export class RelayRobokassaTransport implements RobokassaTransport {
    constructor(
        private readonly relayHost: string,
        private readonly relayPort: number,
    ) {}

    postForm(path: string, body: string): Promise<RobokassaResponse> {
        return postThroughRelay({
            relayHost: this.relayHost,
            relayPort: this.relayPort,
            host: ROBOKASSA_HOST,
            path,
            contentType: "application/x-www-form-urlencoded",
            body,
        });
    }
}

/** The same through robokassa-receipt-relay to ws.roboxchange.com:443. */
export class RelayReceiptTransport implements ReceiptTransport {
    postToken(path: string, body: string): Promise<RobokassaResponse> {
        return postThroughRelay({
            relayHost: RECEIPT_RELAY_HOST,
            relayPort: RECEIPT_RELAY_PORT,
            host: RECEIPT_HOST,
            path,
            contentType: "application/json; charset=utf-8",
            body,
        });
    }
}

function postThroughRelay(input: {
    relayHost: string;
    relayPort: number;
    host: string;
    path: string;
    contentType: string;
    body: string;
}): Promise<RobokassaResponse> {
    return new Promise((resolve, reject) => {
        // The relay accepts the connection even when Robokassa is out of
        // reach, so only a finished TLS handshake lets the request out.
        let handshakeDone = false;
        const outgoing = request(
            {
                host: input.relayHost,
                port: input.relayPort,
                servername: input.host,
                method: "POST",
                path: input.path,
                headers: {
                    Host: input.host,
                    "Content-Type": input.contentType,
                    "Content-Length": Buffer.byteLength(input.body),
                },
                timeout: TIMEOUT_MS,
                // A new connection each time, never one from the pool.
                agent: false,
            },
            (incoming) => {
                const chunks: Buffer[] = [];
                let size = 0;
                incoming.on("data", (chunk: Buffer) => {
                    size += chunk.length;
                    if (size > MAX_RESPONSE_BYTES) {
                        incoming.destroy(
                            new Error("Robokassa response too large"),
                        );
                        return;
                    }
                    chunks.push(chunk);
                });
                incoming.on("end", () =>
                    resolve({
                        status: incoming.statusCode ?? 0,
                        body: Buffer.concat(chunks).toString("utf8"),
                    }),
                );
                incoming.on("error", reject);
            },
        );
        outgoing.on("timeout", () =>
            outgoing.destroy(
                Object.assign(new Error("Robokassa request timed out"), {
                    code: "ETIMEDOUT",
                }),
            ),
        );
        outgoing.on("socket", (socket) =>
            socket.once("secureConnect", () => {
                handshakeDone = true;
            }),
        );
        outgoing.on("error", (error) =>
            reject(
                handshakeDone
                    ? error
                    : Object.assign(error, { [NOT_SENT]: true }),
            ),
        );
        outgoing.end(input.body);
    });
}
