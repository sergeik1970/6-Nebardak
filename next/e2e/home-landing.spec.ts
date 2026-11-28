import { expect, test } from "@playwright/test";

test("home: every button of the comp leads to a working page", async ({ page }, testInfo) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const nav = page.getByRole("navigation", { name: "Основная навигация" });

    // On a phone the four sections wait behind «Меню».
    if (testInfo.project.name === "mobile-chromium") {
        await nav.getByRole("button", { name: "Меню" }).click();
    }
    for (const [name, href] of [
        ["А вы кто?", "/#about"],
        ["Стиль", "/test"],
        ["Планировка", "/planner"],
        ["Контакты", "/#contacts"],
    ]) {
        const link = nav.getByRole("link", { name, exact: true });
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute("href", href);
    }
    await expect(nav.getByRole("link", { name: "Мой план и мебель" })).toHaveAttribute(
        "href",
        "/planner",
    );
    // This build has accounts off: the person icon opens the account page that says so.
    await expect(nav.getByRole("link", { name: "Личный кабинет" })).toHaveAttribute(
        "href",
        "/account",
    );

    const main = page.getByRole("main");
    for (const [name, href] of [
        ["Начать тестирование", "/test"],
        ["Перейти к тесту стиля", "/test"],
        ["Перейти к анкете о вещах", "/questionnaire"],
        ["Перейти в планировщик комнаты", "/planner"],
    ]) {
        await expect(main.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
    }

    // The anchors the header and footer of every other page point at.
    await expect(page.locator("#about")).toBeVisible();
    await expect(page.locator("#contacts")).toBeVisible();

    await main.getByRole("link", { name: "Начать тестирование", exact: true }).click();
    await expect(page).toHaveURL(/\/test$/);
});

test("home phone menu opens, closes on Escape and takes you to the team", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "The phone menu runs on mobile");

    await page.goto("/", { waitUntil: "networkidle" });
    const toggle = page.getByRole("button", { name: "Меню" });
    const list = page.locator("#landing-menu");
    await expect(list).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(list).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await expect(toggle).toBeFocused();

    await toggle.click();
    await list.getByRole("link", { name: "А вы кто?" }).click();
    await expect(page).toHaveURL(/#about$/);
    await expect(list).toBeHidden();
    await expect(page.getByRole("heading", { name: "Это мы" })).toBeInViewport();
});

test("home keeps the comp's slide proportions on a wide screen", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "The slide layout runs on desktop");

    await page.setViewportSize({ width: 1440, height: 810 });
    await page.goto("/", { waitUntil: "networkidle" });
    const sizes = await page.evaluate(() =>
        Array.from(document.querySelectorAll("main > section")).map((section) => {
            const box = section.getBoundingClientRect();
            return { width: box.width, height: box.height };
        }),
    );
    // Hero, the two how-it-works slides together, comparison, team: 16:9 each.
    expect(sizes).toHaveLength(4);
    sizes.forEach((size, index) => {
        const slides = index === 1 ? 2 : 1;
        expect(Math.abs(size.height - (size.width * 9 * slides) / 16)).toBeLessThanOrEqual(2);
    });
});
