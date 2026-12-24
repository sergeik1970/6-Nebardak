import { expect, test, type Page } from "@playwright/test";

// What people see after Robokassa sends them back, the early extension on the
// prices page and cancelling in the account page: the views have unit tests,
// this covers their wiring.
//
// Payments are a build-time flag, off in the regular e2e build, so this spec
// runs like planner-paywall.spec.ts, against a build made with it on:
//
//   NEXT_PUBLIC_PAYMENTS_ENABLED=true NEXT_PUBLIC_AUTH_ENABLED=true \
//     npx next dev --webpack --port 3300
//   E2E_PAYMENTS=on PLAYWRIGHT_BASE_URL=http://127.0.0.1:3300 \
//     npx playwright test e2e/payment-pages.spec.ts
//
// No API is needed: the session and the payments answers are stubbed here.

test.skip(process.env.E2E_PAYMENTS !== "on", "Needs a build with NEXT_PUBLIC_PAYMENTS_ENABLED");

const UNTIL = new Date(Date.now() + 20 * 24 * 3600 * 1000).toISOString();

const user = {
    id: 7,
    name: "Анна",
    email: "anna@example.test",
    role: "designer",
    emailVerified: true,
    subscriptionActiveUntil: UNTIL,
};

const order = (status: "pending" | "paid") => ({
    invId: 1042,
    product: "subscription_month",
    status,
    amountRub: 500,
    paidAt: status === "paid" ? new Date().toISOString() : null,
    needsDesignerForm: false,
});

/** Stubs the API for a signed-in person with a running subscription. */
const stubApi = async (page: Page, { autoRenew = false } = {}) => {
    await page.route("**/api/**", (route) =>
        route.fulfill({ status: 404, json: { message: "Not Found" } }),
    );
    await page.route("**/api/auth/session", (route) => route.fulfill({ json: { user } }));
    await page.route("**/api/payments/subscription", (route) =>
        route.fulfill({
            json: {
                active: true,
                activeUntil: UNTIL,
                autoRenew,
                cancelled: false,
                recurringAvailable: false,
            },
        }),
    );
};

const main = (page: Page) => page.getByRole("main");
const recheck = (page: Page) => main(page).getByRole("button", { name: "Проверить ещё раз" });

/** Nobody knows the outcome yet: a warning with the order's number, no way to pay again. */
const expectOutcomeUnknown = async (page: Page) => {
    await expect(main(page)).toContainText("Не платите ещё раз: деньги не пропадут.");
    await expect(main(page)).toContainText("укажите номер заказа 1042");
    await expect(main(page)).not.toContainText("деньги не списаны");
    await expect(main(page).locator("a[href^='/pricing']")).toHaveCount(0);
};

/** Skips the page's own waiting, `step` ms at a time, until it offers another check. */
const passTimeUntilRecheck = (page: Page, step: number) =>
    expect
        .poll(
            async () => {
                await page.clock.fastForward(step);
                return recheck(page).isVisible();
            },
            { intervals: [200], timeout: 30_000 },
        )
        .toBe(true);

// The prerendered HTML knows no address; a browser that reads another text into
// it at once makes React throw the page away and draw it again.
for (const path of ["/payment/fail", "/payment/success", "/pricing"]) {
    test(`${path} without an order number opens without errors`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await stubApi(page);
        await page.goto(path, { waitUntil: "networkidle" });

        if (path === "/payment/fail") {
            await expect(main(page)).toContainText("Оплата не прошла, деньги не списаны.");
        }
        expect(errors).toEqual([]);
    });
}

test("the fail page finds a payment that went through after all", async ({ page }) => {
    await stubApi(page);
    let paid = false;
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
        answer = resolve;
    });
    await page.route("**/api/payments/orders/1042", async (route) => {
        await answered;
        await route.fulfill(
            paid
                ? { json: order("paid") }
                : { status: 503, json: { message: "Платежи временно недоступны." } },
        );
    });
    await page.goto("/payment/fail?InvId=1042&OutSum=500.00");

    await expect(main(page)).toContainText("Проверяем заказ…");
    await expectOutcomeUnknown(page);

    answer();
    await expect(main(page).getByRole("alert")).toHaveText("Платежи временно недоступны.");
    await expectOutcomeUnknown(page);

    paid = true;
    await recheck(page).click();
    await expect(main(page)).toContainText("Похоже, оплата всё-таки прошла.");
    await expect(main(page).getByRole("link", { name: "Открыть заказ" })).toHaveAttribute(
        "href",
        /^\/payment\/success\/?\?InvId=1042$/,
    );
});

test("the fail page stops waiting for a silent server and lets people ask again", async ({
    page,
}) => {
    await page.clock.install();
    await stubApi(page);
    let silent = true;
    await page.route("**/api/payments/orders/1042", (route) =>
        silent ? undefined : route.fulfill({ json: order("pending") }),
    );
    await page.goto("/payment/fail?InvId=1042");

    await expect(main(page)).toContainText("Проверяем заказ…");
    await expectOutcomeUnknown(page);
    await passTimeUntilRecheck(page, 5_000);
    await expect(main(page).getByRole("alert")).toContainText("Не удалось узнать состояние оплаты");
    await expectOutcomeUnknown(page);

    // The server answered at last: only now the page may say that no money was taken.
    silent = false;
    await recheck(page).click();
    await expect(main(page)).toContainText("Оплата не прошла, деньги не списаны.");
    await expect(main(page).getByRole("link", { name: "Попробовать ещё раз" })).toBeVisible();
});

test("the success page names the order while the payment is still pending", async ({ page }) => {
    await page.clock.install();
    await stubApi(page);
    let status: "pending" | "paid" = "pending";
    await page.route("**/api/payments/orders/1042", (route) =>
        route.fulfill({ json: order(status) }),
    );
    await page.goto("/payment/success?InvId=1042&OutSum=500.00");

    await expect(main(page)).toContainText("Проверяем оплату…");
    await expectOutcomeUnknown(page);

    await passTimeUntilRecheck(page, 3_000);
    await expect(main(page)).toContainText("Платёж ещё обрабатывается.");
    await expectOutcomeUnknown(page);

    status = "paid";
    await recheck(page).click();
    await expect(main(page)).toContainText("Оплата прошла. Подписка «Своя комната» активна до");
});

for (const hangs of ["order", "session"] as const) {
    test(`the success page stops waiting when the ${hangs} request gets no answer`, async ({
        page,
    }) => {
        await page.clock.install();
        await stubApi(page);
        let silent = true;
        await page.route("**/api/payments/orders/1042", (route) =>
            silent && hangs === "order" ? undefined : route.fulfill({ json: order("paid") }),
        );
        if (hangs === "session") await page.route("**/api/auth/session", () => undefined);
        await page.goto("/payment/success?InvId=1042");

        await expect(main(page)).toContainText("Проверяем оплату…");
        await passTimeUntilRecheck(page, 5_000);
        await expect(main(page).getByRole("alert")).toContainText(
            "Не удалось узнать состояние оплаты",
        );
        await expectOutcomeUnknown(page);

        silent = false;
        await recheck(page).click();
        await expect(main(page)).toContainText("Оплата прошла. Подписка «Своя комната» активна до");
    });
}

for (const autoRenew of [false, true]) {
    // Auto-debit is off on the server, so a flag left on renews nothing.
    test(`the prices page extends a subscription with auto-renewal ${autoRenew ? "left on" : "off"}`, async ({
        page,
    }) => {
        await stubApi(page, { autoRenew });
        await page.goto("/pricing");

        await main(page).getByRole("button", { name: "Продлить на месяц" }).click();
        const dialog = page.getByRole("dialog", { name: "Подписка «Своя комната»" });
        await expect(dialog).toContainText("Месяц добавится к текущей дате окончания подписки.");
        await expect(dialog).toContainText("Доступ на месяц без автосписания.");
        await expect(dialog.getByRole("button", { name: /Оплатить 500/ })).toBeDisabled();
    });
}

test("the account page cancels a paid month and keeps it until its end", async ({ page }) => {
    await stubApi(page);
    let cancelled = false;
    let answer = 500;
    let hold: Promise<void> = Promise.resolve();
    await page.route("**/api/payments/subscription", (route) =>
        route.fulfill({
            json: {
                active: true,
                activeUntil: UNTIL,
                autoRenew: false,
                cancelled,
                recurringAvailable: false,
            },
        }),
    );
    await page.route("**/api/payments/subscription/cancel", async (route) => {
        await hold;
        cancelled = answer === 204;
        await (cancelled
            ? route.fulfill({ status: 204 })
            : route.fulfill({
                  status: answer,
                  json: { statusCode: 500, message: "Internal server error" },
              }));
    });
    await page.goto("/account");

    const block = main(page).getByRole("region", { name: "Подписка" });
    const cancel = block.getByRole("button", { name: "Отменить подписку" });
    const dialog = page.getByRole("dialog", { name: "Отменить подписку?" });
    await cancel.click();
    await expect(dialog).toContainText("Подписка будет действовать до");
    await expect(dialog.getByRole("link", { name: "условиях возврата" })).toHaveAttribute(
        "href",
        "/refund",
    );
    await dialog.getByRole("button", { name: "Оставить" }).click();
    await expect(dialog).toBeHidden();
    expect(cancelled).toBe(false);

    // The server is down: nothing changes on the page, and the button stays.
    await cancel.click();
    await dialog.getByRole("button", { name: "Отменить подписку" }).click();
    await expect(block.getByRole("alert")).toHaveText("Отменить не удалось. Попробуйте ещё раз.");
    await expect(dialog).toBeHidden();

    answer = 204;
    await cancel.click();
    await dialog.getByRole("button", { name: "Отменить подписку" }).click();
    await expect(block.getByRole("status")).toHaveText("Подписка отменена.");
    await expect(block).toContainText("Подписка «Своя комната» отменена");
    await expect(cancel).toHaveCount(0);
    // The button that opened the dialog is gone, so the keyboard stays here.
    await expect(block.getByRole("heading", { name: "Подписка" })).toBeFocused();

    await page.reload();
    await expect(block).toContainText("Подписка «Своя комната» отменена и действует до");
    await expect(block.getByRole("link", { name: "Тарифы" })).toBeVisible();
    await expect(cancel).toHaveCount(0);

    // A slow answer does not take the focus from the field a person went on to.
    cancelled = false;
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    await page.reload();
    await cancel.click();
    await dialog.getByRole("button", { name: "Отменить подписку" }).click();
    await page.evaluate(() => document.querySelector<HTMLDialogElement>("dialog[open]")?.close());
    const name = main(page).getByLabel("Имя");
    await name.focus();
    release();
    await expect(block.getByRole("status")).toHaveText("Подписка отменена.");
    await expect(name).toBeFocused();
});
