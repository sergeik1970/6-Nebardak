import { expect, type Page } from "@playwright/test";

/**
 * Shared steps for the project path. Room sizes are no longer typed into the
 * planner: a room comes from the drawing step, or — for tests of the
 * planner's own geometry editing — from a saved draft.
 */

/** The planner's starter room turned into an L by «Г справа» (6 × 4.6 m). */
/** Builds a rectangular room on the drawing step (starter door and window included). */
export const buildRectRoom = async (page: Page, width = "6", depth = "4,6") => {
    await expect(page.locator("[data-draw-room-board='true']")).toBeVisible();
    await page.getByRole("button", { name: "Прямоугольная комната по размерам" }).click();
    const dialog = page.getByRole("dialog", { name: "Прямоугольная комната" });
    await dialog.getByLabel("Ширина, м").fill(width);
    await dialog.getByLabel("Глубина, м").fill(depth);
    await dialog.getByRole("button", { name: "Построить" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    await expect(page.getByRole("button", { name: "К итогу" })).toBeEnabled();
};

/** Step 4 has no tab: the StilFanya logo furnishes the plan from the test. */
export const furnishLogo = (page: Page) =>
    page.getByRole("button", { name: "Стильфаня: расставить мебель по тесту" });

/** «Мебель вручную», the pencil beside the logo: the furniture editor and its catalogue. */
export const furnitureManual = (page: Page) => page.locator("[data-furniture-manual='true']");

/** Opens the furniture editing mode by hand, the way the «Мебель» tab used to. */
export const openFurnitureEditor = async (page: Page) => {
    await furnitureManual(page).click();
    await expect(page.locator("[aria-label='Мебель на чертеже']")).toBeVisible();
};

/**
 * The logo with an ordinary family on the first run: waits for the variants
 * and leaves «Не всё поместилось» as it is when it comes up.
 */
export const furnishWithOrdinaryFamily = async (page: Page) => {
    await furnishLogo(page).click();
    const brief = page.getByRole("dialog", { name: "Расскажите о семье" });
    await brief.getByRole("button", { name: "Обычная семья — подберите сами" }).click();
    await expect(brief).toBeHidden();
    return waitForVariants(page);
};

/** The variants bar once the variants are in; «Не всё поместилось» is left as it is. */
export const waitForVariants = async (page: Page) => {
    const bar = page.locator("[data-furnish-variants='true']");
    await expect(bar.getByRole("tab", { name: /Вариант 1/ })).toBeVisible({ timeout: 60_000 });
    // The bar says in the same render as its tabs whether the dialog is
    // coming; the dialog itself opens a moment later.
    if ((await bar.getAttribute("data-shortfall-open")) === "true") {
        const shortfall = page.getByRole("dialog", { name: "Не всё поместилось" });
        await expect(shortfall).toBeVisible();
        await shortfall.getByRole("button", { name: "Оставить как есть" }).click();
        await expect(shortfall).toBeHidden();
    }
    return bar;
};

/**
 * «Авторасстановка» arranges what stands in the room: put a double bed in the
 * middle of the drawing by hand, then open the rail's last row.
 */
export const openAutoLayoutWithBed = async (page: Page) => {
    await page.locator("[data-furniture-section-items~='double-bed']").click();
    await page.locator("[data-add-furniture='double-bed']").click();
    const room = await page.locator("[data-draw-room-preview='true']").boundingBox();
    if (!room) throw new Error("The room is not drawn");
    await page.mouse.move(room.x + room.width / 2, room.y + room.height / 2);
    await page.mouse.click(room.x + room.width / 2, room.y + room.height / 2);
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.locator("[data-furniture-auto-layout]").click();
    return page.locator("[data-draw-room-auto-layout='true']");
};
