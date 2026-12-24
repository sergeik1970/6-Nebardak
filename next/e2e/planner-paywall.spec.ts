import { expect, test, type Page } from "@playwright/test";
import sampleRoom from "../src/shared/pages/DrawRoom/sample-room.json";

// The paid planner: without the «Своя комната» subscription everyone
// furnishes the sample room, and a room drawn before stays but is locked.
//
// The paywall is a build-time flag, off in the regular e2e build, so this
// spec runs only against a build made with it on and with accounts on:
//
//   NEXT_PUBLIC_PAYMENTS_ENABLED=true NEXT_PUBLIC_AUTH_ENABLED=true \
//     npx next dev --webpack --port 3300
//   E2E_PAYMENTS=on PLAYWRIGHT_BASE_URL=http://127.0.0.1:3300 \
//     npx playwright test e2e/planner-paywall.spec.ts
//
// No API is needed: the session and the payments answers are stubbed here.
// With the flag off the existing planner specs cover the open planner.

test.skip(process.env.E2E_PAYMENTS !== "on", "Needs a build with NEXT_PUBLIC_PAYMENTS_ENABLED");

const EDITOR_KEY = "stylefinder:draw-room-editor:v1";
const PAY_URL = "https://auth.robokassa.ru/Merchant/Index.aspx?MerchantLogin=shop&InvId=1000";

const user = (subscriptionActiveUntil: string | null) => ({
    id: 7,
    name: "Анна",
    email: "anna@example.test",
    role: "designer",
    emailVerified: true,
    subscriptionActiveUntil,
});

/** Stubs the API: a guest unless `session` says otherwise. */
const stubApi = async (
    page: Page,
    session: ReturnType<typeof user> | null,
    checkouts: unknown[] = [],
) => {
    await page.route("**/api/**", (route) =>
        route.fulfill({ status: 404, json: { message: "Not Found" } }),
    );
    await page.route("**/api/auth/session", (route) => route.fulfill({ json: { user: session } }));
    await page.route("**/api/payments/products", (route) =>
        route.fulfill({
            json: [
                { id: "subscription_month", title: "Своя комната", priceRub: 500, period: "month" },
                { id: "designer_service", title: "Доработка плана профессионалом", priceRub: 3000 },
            ],
        }),
    );
    await page.route("**/api/payments/subscription", (route) =>
        route.fulfill({
            json: { active: false, activeUntil: null, autoRenew: false, recurringAvailable: true },
        }),
    );
    await page.route("**/api/payments/checkout", async (route) => {
        checkouts.push(route.request().postDataJSON());
        await route.fulfill({ json: { url: PAY_URL, invId: 1000 } });
    });
    await page.route("https://auth.robokassa.ru/**", (route) =>
        route.fulfill({ contentType: "text/html", body: "<title>Robokassa</title>Оплата" }),
    );
};

const storedScene = (page: Page) =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), EDITOR_KEY);

const openPlanner = async (page: Page) => {
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await expect(page.locator("[data-draw-room-board='true']")).toBeVisible();
};

const offer = (page: Page) => page.locator("[data-planner-paywall='offer']");

test("a guest furnishes the sample room and cannot build walls", async ({ page }) => {
    await stubApi(page, null);
    await openPlanner(page);

    await expect(offer(page)).toContainText(
        /Хотите обставим вашу комнату\? Подписка 500\s₽ в месяц/,
    );
    await expect(page.locator("[data-planner-paywall='own-room']")).toHaveCount(0);
    // The sample room is the plan, and the session keeps it.
    await expect.poll(async () => (await storedScene(page))?.segments?.length).toBe(4);
    expect((await storedScene(page)).segments).toEqual(sampleRoom.segments);

    // Room building is closed: steps, template, reset, coordinates, file opening.
    await expect(page.locator("[data-draw-room-step='walls']")).toBeDisabled();
    await expect(page.locator("[data-draw-room-step='openings']")).toBeDisabled();
    await expect(page.locator("[data-draw-room-step='rooms']")).toHaveAttribute(
        "aria-current",
        "step",
    );
    await expect(page.locator("[data-draw-room-tool='rect-template']")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Вернуться к исходнику" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Координаты/ })).toHaveCount(0);
    await expect(page.locator("#draw-room-keyboard-hint")).not.toContainText("Alt+K");
    await expect(page.locator("#draw-room-walls-tools")).toHaveCount(0);
    await expect(
        page.getByRole("button", { name: "Как пользоваться: Стены", exact: true }),
    ).toHaveCount(0);
    await page.getByText("Проект", { exact: true }).click();
    await expect(page.getByRole("button", { name: "Открыть файл чертежа" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Вернуть комнату-образец…" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Alt+K would add walls by coordinates: nothing opens.
    await page.locator("[data-draw-room-board='true']").click({ position: { x: 20, y: 20 } });
    await page.keyboard.press("Alt+KeyK");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await storedScene(page)).segments).toEqual(sampleRoom.segments);

    // The furniture steps stay open.
    await expect(page.locator("[data-furnish-logo='true']")).toBeEnabled();
    await expect(page.locator("[data-furniture-manual='true']")).toBeEnabled();

    // A guest signs in before buying.
    await offer(page).getByRole("button", { name: "Оформить подписку" }).click();
    await expect(page.getByRole("button", { name: "Закрыть окно входа" })).toBeVisible();
});

test("the locked sample room is furnished and keeps its walls", async ({ page }) => {
    await stubApi(page, null);
    await openPlanner(page);

    await page.locator("[data-furnish-logo='true']").click();
    await page.getByRole("button", { name: "Обычная семья — подберите сами" }).click();
    await page.getByRole("button", { name: /^Выбрать/ }).click();
    await expect
        .poll(async () => (await storedScene(page))?.furniture?.length ?? 0, { timeout: 30_000 })
        .toBeGreaterThan(0);
    const stored = await storedScene(page);
    expect(stored.segments).toEqual(sampleRoom.segments);
    expect(stored.wallThickness).toBe(sampleRoom.wallThickness);
});

test("a room drawn before stays, locked, with a note", async ({ page }) => {
    const own = {
        ...sampleRoom,
        segments: sampleRoom.segments.map((segment, index) =>
            index === 0 ? { ...segment, end: { ...segment.end, x: segment.end.x + 600 } } : segment,
        ),
    };
    await page.addInitScript(
        ([key, scene]) => {
            if (!sessionStorage.getItem("paywall-seeded")) {
                localStorage.setItem(key, JSON.stringify(scene));
                sessionStorage.setItem("paywall-seeded", "1");
            }
        },
        [EDITOR_KEY, own] as const,
    );
    await stubApi(page, null);
    await openPlanner(page);

    await expect(page.locator("[data-planner-paywall='own-room']")).toBeVisible();
    await expect(page.locator("[data-draw-room-step='walls']")).toBeDisabled();
    await expect.poll(async () => (await storedScene(page))?.segments).toEqual(own.segments);

    // Putting the sample back over it warns plainly, and undo brings it back.
    const confirms: string[] = [];
    page.on("dialog", (dialog) => {
        confirms.push(dialog.message());
        void dialog.accept();
    });
    await page.getByText("Проект", { exact: true }).click();
    await page.getByRole("button", { name: "Вернуть комнату-образец…" }).click();
    expect(confirms[0]).toContain("Ваша комната будет заменена комнатой-образцом");
    await expect.poll(async () => (await storedScene(page))?.segments).toEqual(sampleRoom.segments);
    await page.locator("[data-draw-room-board='true']").click({ position: { x: 20, y: 20 } });
    await page.keyboard.press("Control+KeyZ");
    await expect.poll(async () => (await storedScene(page))?.segments).toEqual(own.segments);
});

test("checkout waits for the subscription's terms before taking payment", async ({ page }) => {
    const checkouts: unknown[] = [];
    await stubApi(page, user(null), checkouts);
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
        answer = resolve;
    });
    await page.route("**/api/payments/subscription", async (route) => {
        await answered;
        await route.fulfill({
            json: { active: false, activeUntil: null, autoRenew: false, recurringAvailable: true },
        });
    });
    await openPlanner(page);

    await offer(page).getByRole("button", { name: "Оформить подписку" }).click();
    const dialog = page.getByRole("dialog", { name: "Подписка «Своя комната»" });
    await expect(dialog.getByText("Проверяем условия подписки…")).toBeVisible();
    await expect(dialog.getByText(/без автосписания/)).toHaveCount(0);
    await dialog.getByText("Принимаю условия оферты").click();
    await expect(dialog.getByRole("button", { name: /Оплатить 500/ })).toBeDisabled();

    answer();
    await expect(dialog.getByText(/Согласен на ежемесячное автосписание 500/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Оплатить 500/ })).toBeDisabled();
    expect(checkouts).toHaveLength(0);
});

test("a signed-in visitor buys the subscription from the banner", async ({ page }) => {
    const checkouts: unknown[] = [];
    await stubApi(page, user(null), checkouts);
    await openPlanner(page);

    await offer(page).getByRole("button", { name: "Оформить подписку" }).click();
    const dialog = page.getByRole("dialog", { name: "Подписка «Своя комната»" });
    await expect(dialog).toBeVisible();
    const pay = dialog.getByRole("button", { name: /Оплатить 500/ });
    await expect(pay).toBeDisabled();
    await dialog.getByText("Принимаю условия оферты").click();
    // Robokassa allows auto-debit here, so its consent is asked too.
    await expect(pay).toBeDisabled();
    await dialog.getByText(/Согласен на ежемесячное автосписание 500/).click();
    await pay.click();
    await page.waitForURL(/auth\.robokassa\.ru/);
    expect(checkouts).toEqual([
        { product: "subscription_month", offerConsent: true, recurringConsent: true },
    ]);
});

test("the result step offers a professional's refinement", async ({ page }) => {
    const checkouts: unknown[] = [];
    await stubApi(page, user(null), checkouts);
    await openPlanner(page);

    await page.getByRole("button", { name: "К итогу" }).click();
    const designer = page.locator("[data-planner-paywall='designer']");
    await expect(designer).toHaveText(/Доработка плана профессионалом — 3000\s₽/);
    await designer.click();
    const dialog = page.getByRole("dialog", { name: "Доработка плана профессионалом" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/автосписание/)).toHaveCount(0);
    await dialog.getByText("Принимаю условия оферты").click();
    await dialog.getByRole("button", { name: /Оплатить 3000/ }).click();
    await page.waitForURL(/auth\.robokassa\.ru/);
    expect(checkouts).toEqual([{ product: "designer_service", offerConsent: true }]);
});

test("a subscriber builds a room of their own", async ({ page }) => {
    await page.addInitScript((key) => localStorage.removeItem(key), EDITOR_KEY);
    await stubApi(page, user(new Date(Date.now() + 20 * 24 * 3600 * 1000).toISOString()));
    await openPlanner(page);

    await expect(offer(page)).toHaveCount(0);
    await expect(page.locator("[data-draw-room-step='walls']")).toBeEnabled();
    await expect(page.locator("[data-draw-room-tool='rect-template']")).toBeVisible();
    await expect(page.getByRole("button", { name: /Координаты/ })).toBeVisible();
    // No sample for a subscriber: the sheet is blank, as before payments.
    await expect.poll(async () => (await storedScene(page))?.segments?.length).toBe(0);
});
