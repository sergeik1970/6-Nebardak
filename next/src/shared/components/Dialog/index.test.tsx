import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Dialog from ".";

const noop = () => undefined;

describe("Dialog", () => {
    it("keeps the markup every existing caller relies on", () => {
        const markup = renderToStaticMarkup(
            <Dialog open title="Узкий проём" onCancel={noop} actions={<button>Понятно</button>}>
                <p>Текст</p>
            </Dialog>,
        );
        // dialog > h2 (named by aria-labelledby), body, actions — and nothing else.
        expect(markup).toMatch(
            /^<dialog aria-labelledby="([^"]+)"(?: class="[^"]*")?><h2(?: class="[^"]*")? id="\1">Узкий проём<\/h2><div(?: class="[^"]*")?><p>Текст<\/p><\/div><div(?: class="[^"]*")?><button>Понятно<\/button><\/div><\/dialog>$/,
        );
    });

    it("renders a mandatory dialog without a dismiss button", () => {
        const markup = renderToStaticMarkup(
            <Dialog open title="Выбор" closeLabel="Закрыть" actions={<button>Да</button>}>
                Текст
            </Dialog>,
        );
        expect(markup).not.toContain('aria-label="Закрыть"');
    });

    it("adds the × button and the wide variant only when asked", () => {
        const plain = renderToStaticMarkup(
            <Dialog open title="T" onCancel={noop} actions={null}>
                x
            </Dialog>,
        );
        const wide = renderToStaticMarkup(
            <Dialog
                open
                title="T"
                onCancel={noop}
                onClose={noop}
                size="wide"
                closeLabel="Закрыть обучение"
                isolateKeys
                actions={null}
            >
                x
            </Dialog>,
        );

        expect(plain).not.toContain("<button");
        expect(wide).toMatch(
            /<button type="button"(?: class="[^"]*")? aria-label="Закрыть обучение" title="Закрыть обучение">/,
        );
        // The title still names the dialog when it shares a row with the button.
        const labelledBy = wide.match(/aria-labelledby="([^"]+)"/)?.[1];
        expect(wide).toContain(`id="${labelledBy}">T</h2>`);
        const plainClass = plain.match(/^<dialog[^>]*?(?: class="([^"]*)")?>/)?.[1] ?? "";
        const wideClass = wide.match(/^<dialog[^>]*?(?: class="([^"]*)")?>/)?.[1] ?? "";
        expect(wideClass.split(" ").length).toBeGreaterThanOrEqual(plainClass.split(" ").length);
    });
});
