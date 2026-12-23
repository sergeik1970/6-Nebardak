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

/** Tests replace the relay transport through this token. */
export const ROBOKASSA_TRANSPORT = Symbol("ROBOKASSA_TRANSPORT");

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
        return new Promise((resolve, reject) => {
            const outgoing = request(
                {
                    host: this.relayHost,
                    port: this.relayPort,
                    servername: ROBOKASSA_HOST,
                    method: "POST",
                    path,
                    headers: {
                        Host: ROBOKASSA_HOST,
                        "Content-Type": "application/x-www-form-urlencoded",
                        "Content-Length": Buffer.byteLength(body),
                    },
                    timeout: TIMEOUT_MS,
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
            outgoing.on("error", reject);
            outgoing.end(body);
        });
    }
}
