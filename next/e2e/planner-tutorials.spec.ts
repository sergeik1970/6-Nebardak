import { expect, test } from "@playwright/test";
import { buildRectRoom } from "./project-flow";

// The planner's tutorials: one «?» per step, «Помощь» for the tab in front,
// links from the cards that need a measurement explained, and a first-visit
// hint. Every test starts in a fresh browser, so the hint is there to find;
// nothing may open by itself, or the plan would be buried on a first visit.

test("a step's «?» opens its tutorial, which pages on and gives the focus back on Escape", async ({
    page,
}) => {
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    // A first visit opens nothing by itself; a quiet line points at the «?».
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const hint = page.locator("[data-tutorial-hint='true']");
    await expect(hint).toContainText("Впервые здесь? Короткое обучение по вкладке");

    // Every step has its «?», enabled before the step itself is.
    for (const topic of ["Стены", "Двери и окна", "Помещения", "Расстановка мебели", "Итог"])
        await expect(
            page.getByRole("button", { name: `Как пользоваться: ${topic}`, exact: true }),
        ).toBeEnabled();

    const help = page.getByRole("button", { name: "Как пользоваться: Стены", exact: true });
    await help.click();
    const tutorial = page.getByRole("dialog", { name: "Стены", exact: true });
    await expect(tutorial).toBeVisible();
    const counter = tutorial.locator("[data-tutorial-counter='true']");
    await expect(counter).toHaveText(/^Шаг 1 из \d+$/);
    const total = Number(/из (\d+)/.exec((await counter.textContent()) ?? "")?.[1]);
    expect(total).toBeGreaterThanOrEqual(3);
    await expect(tutorial.getByRole("heading", { level: 3 })).toHaveText("Нарисуйте контур");

    await tutorial.getByRole("button", { name: "Далее" }).click();
    await expect(counter).toHaveText(`Шаг 2 из ${total}`);
    await expect(tutorial.getByRole("heading", { level: 3 })).toHaveText(
        "Или задайте комнату размерами",
    );
    await expect(tutorial.getByRole("button", { name: "Назад" })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(tutorial).toBeHidden();
    await expect(help).toBeFocused();
    // Whoever found the «?» needs no pointer to it any more.
    await expect(hint).toHaveCount(0);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("[data-draw-room-board='true']")).toBeVisible();
    await expect(hint).toHaveCount(0);
});

test("the first-visit tutorial hint closes with its × and stays closed", async ({
    page,
}, testInfo) => {
    // A narrow desktop squeezes the hint beside the notice into two lines;
    // cut to one, it lost «кнопка «?»», the half that helps.
    if (testInfo.project.name === "desktop-chromium")
        await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    const hint = page.locator("[data-tutorial-hint='true']");
    await expect(hint).toBeVisible();
    await expect(hint).toContainText("кнопка «?»");
    const board = page.locator("[data-draw-room-board='true']");
    const boardTop = (await board.boundingBox())!.y;
    expect(
        await hint
            .locator(":scope > span")
            .evaluate(
                (text) =>
                    text.scrollHeight <= text.clientHeight + 1 &&
                    text.scrollWidth <= text.clientWidth + 1,
            ),
    ).toBe(true);
    await hint.getByRole("button", { name: "Скрыть подсказку об обучении" }).click();
    await expect(hint).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Beside the notice the hint never changed the status line's height.
    if (testInfo.project.name === "desktop-chromium")
        expect((await board.boundingBox())!.y).toBeCloseTo(boardTop, 0);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("[data-draw-room-board='true']")).toBeVisible();
    await expect(hint).toHaveCount(0);
});

test("«Помощь», the room template and the window card open the lesson they belong to", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop cards are covered once");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    // Over the room template the measuring guide stacks on top; closing it
    // returns to the template with what was typed.
    await page.getByRole("button", { name: "Прямоугольная комната по размерам" }).click();
    const template = page.getByRole("dialog", { name: "Прямоугольная комната" });
    await template.getByLabel("Ширина, м").fill("5");
    await template.getByLabel("Глубина, м").fill("4");
    const measureLink = template.getByRole("button", { name: "Как измерить стены" });
    await measureLink.click();
    const measure = page.getByRole("dialog", { name: "Как измерить стены" });
    await expect(measure).toBeVisible();
    await expect(measure.getByRole("heading", { level: 3 })).toHaveText("Подготовьтесь");
    await page.keyboard.press("Escape");
    await expect(measure).toBeHidden();
    await expect(template).toBeVisible();
    await expect(measureLink).toBeFocused();
    await expect(template.getByLabel("Ширина, м")).toHaveValue("5");
    await template.getByRole("button", { name: "Построить" }).click();
    await expect(template).toBeHidden();

    // The template leaves «Двери и окна» open: «Помощь» explains that tab.
    await expect(page.locator("[data-draw-room-step='openings']")).toHaveAttribute(
        "aria-current",
        "step",
    );
    const help = page.getByRole("button", { name: "Помощь", exact: true });
    await help.click();
    const openings = page.getByRole("dialog", { name: "Двери и окна" });
    await expect(openings).toBeVisible();
    await expect(openings.locator("[data-tutorial-counter='true']")).toHaveText(/^Шаг 1 из /);
    await page.keyboard.press("Escape");
    await expect(openings).toBeHidden();
    await expect(help).toBeFocused();

    // The walls rail has the measuring guide too.
    await page.locator("[data-draw-room-step='walls']").click();
    await page.locator("#draw-room-walls-tools [data-tutorial-button='measure']").click();
    await expect(measure).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(measure).toBeHidden();

    // The window card's reveal hint opens the openings lesson at its reveal step.
    const windowBand = await page
        .locator("[data-draw-room-opening='window'] line")
        .first()
        .boundingBox();
    await page.mouse.click(
        windowBand!.x + windowBand!.width / 2,
        windowBand!.y + windowBand!.height / 2,
    );
    const windowCard = page.getByLabel("Параметры: окно");
    await expect(windowCard).toBeVisible();
    const revealLink = windowCard.getByRole("button", { name: "Как измерить откос" });
    await revealLink.click();
    await expect(openings).toBeVisible();
    await expect(openings.getByRole("heading", { level: 3 })).toHaveText("Глубина откоса");
    await expect(openings.locator("[data-tutorial-counter='true']")).not.toHaveText(/^Шаг 1 из /);
    await page.keyboard.press("Escape");
    await expect(openings).toBeHidden();
    await expect(revealLink).toBeFocused();
    await expect(windowCard).toBeVisible();
});

test("on a phone the «?» buttons keep the steps on one row that scrolls", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "The phone tab row is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    const row = page.getByRole("navigation", { name: "Шаги чертежа" });
    const layout = await row.evaluate((nav) => {
        const tops = Array.from(nav.children, (child) =>
            Math.round(child.getBoundingClientRect().top),
        );
        return {
            rows: new Set(tops).size,
            scrolls: nav.scrollWidth > nav.clientWidth,
            pageWidth: document.documentElement.scrollWidth,
            viewport: window.innerWidth,
        };
    });
    expect(layout.rows).toBe(1);
    expect(layout.scrolls).toBe(true);
    expect(layout.pageWidth).toBeLessThanOrEqual(layout.viewport);

    // The last «?» scrolls into reach and takes a finger.
    const resultHelp = page.getByRole("button", { name: "Как пользоваться: Итог", exact: true });
    await resultHelp.scrollIntoViewIfNeeded();
    const box = (await resultHelp.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await resultHelp.tap();
    const tutorial = page.getByRole("dialog", { name: "Итог", exact: true });
    await expect(tutorial).toBeVisible();
    // The sheet's own controls take a finger as well.
    for (const name of ["Закрыть обучение", "Все темы", "Далее", "Шаг 2: Чертежи в PDF"]) {
        const target = (await tutorial.getByRole("button", { name, exact: true }).boundingBox())!;
        expect(target.height, name).toBeGreaterThanOrEqual(44);
    }
    // A phone has no Escape: the × closes it, and «Помощь» stays in view.
    await tutorial.getByRole("button", { name: "Закрыть обучение" }).tap();
    await expect(tutorial).toBeHidden();
    await expect(page.getByRole("button", { name: "Помощь", exact: true })).toBeInViewport();

    // The room template moves on to «Двери и окна»; the row, left scrolled to
    // «Итог», brings that tab into view instead of lighting it off screen.
    await buildRectRoom(page, "5", "4");
    const openings = row.locator("[data-draw-room-step='openings']");
    await expect(openings).toHaveAttribute("aria-current", "step");
    await expect
        .poll(() =>
            openings.evaluate((tab) => {
                const nav = tab.closest("nav")!.getBoundingClientRect();
                const box = tab.getBoundingClientRect();
                return box.left >= nav.left - 1 && box.right <= nav.right + 1;
            }),
        )
        .toBe(true);
});
