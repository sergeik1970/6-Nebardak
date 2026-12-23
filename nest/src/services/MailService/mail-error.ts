/** SMTP codes and commands are short labels: "EAUTH", "AUTH CRAM-MD5". */
const LABEL = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;

/**
 * Why a letter was not sent, for the log. nodemailer's code, SMTP reply code
 * and command tell a wrong password from a refused address or a dead relay.
 * Never the message or the response: a mail server may quote the recipient's
 * address in them.
 */
export function mailErrorDetails(
    error: unknown,
): Record<string, string | number> {
    const details: Record<string, string | number> = {
        reason: error instanceof Error ? error.name : "unknown",
    };
    if (typeof error !== "object" || error === null) return details;

    const { code, responseCode, command } = error as Record<string, unknown>;
    if (typeof code === "string" && LABEL.test(code)) details.code = code;
    if (typeof responseCode === "number") details.responseCode = responseCode;
    if (typeof command === "string" && LABEL.test(command)) {
        details.command = command;
    }
    return details;
}
