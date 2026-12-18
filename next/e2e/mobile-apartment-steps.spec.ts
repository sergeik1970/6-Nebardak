import { expect, test } from "@playwright/test";

test("a phone repeats doors and frames a furnished apartment on each step", async ({
    page,
    isMobile,
}, testInfo) => {
    test.skip(!isMobile, "Touch workflow");
    await page.setViewportSize({ width: 375, height: 812 });
    // The help tour on «Итог» takes focus; it is tested in planner-tutorials.spec.ts.
    await page.addInitScript(() => localStorage.setItem("stylefinder:help-tour-seen:v1", "1"));
    await page.goto("/planner", { waitUntil: "networkidle" });
    const consent = page.getByRole("region", { name: "Согласие на веб-аналитику" });
    await page.addLocatorHandler(consent, () =>
        consent.getByRole("button", { name: "Отказаться", exact: true }).tap(),
    );
    const board = page.locator("[data-draw-room-board]");
    const outline = page.locator("[data-draw-room-preview] > polygon").first();
    const point = (x: number, y: number) =>
        board.evaluate(
            (node, [x, y]) => {
                const { x: sx, y: sy } = new DOMPoint(x, y).matrixTransform(
                    (node as SVGSVGElement).getScreenCTM()!,
                );
                return { x: sx, y: sy };
            },
            [x, y],
        );
    const tapPlan = async (x: number, y: number) => {
        const p = await point(x, y);
        await page.touchscreen.tap(p.x, p.y);
    };
    const input = await page.context().newCDPSession(page);
    const wall = async (x: number, y: number, endX: number, endY: number) => {
        const from = await point(x, y);
        const to = await point(endX, endY);
        await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
        for (let i = 1; i <= 8; i++) {
            await input.send("Input.dispatchTouchEvent", {
                type: "touchMove",
                touchPoints: [
                    {
                        x: from.x + ((to.x - from.x) * i) / 8,
                        y: from.y + ((to.y - from.y) * i) / 8,
                    },
                ],
            });
        }
        // A finger stops at the wall's end before lifting; a flung release would make
        // Chromium swallow the next tap to stop the fling.
        await page.waitForTimeout(100);
        await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const next = async (name: string) => {
        const action = button(`Далее: ${name}`);
        await expect(action).toBeInViewport({ ratio: 1 });
        await action.tap();
        await expect(
            page.getByRole("navigation", { name: "Шаги чертежа" }).getByRole("button", {
                name: name === "Мебель" ? "Каталог мебели" : name,
                exact: true,
            }),
        ).toHaveAttribute("aria-current", "step");
    };
    await wall(3000, 2000, 12500, 2000);
    await wall(12500, 2000, 12500, 8500);
    await wall(12500, 8500, 3000, 8500);
    await wall(3000, 8500, 3000, 2000);
    await button("Нарисовать перегородку").tap();
    await wall(3000, 5900, 12500, 5900);
    await wall(8100, 2000, 8100, 5900);
    await wall(6800, 5900, 6800, 8500);

    await next("Двери и окна");
    await page.locator("[data-draw-room-door-kind='room']").tap();
    await tapPlan(11100, 8500);
    const card = page.locator("[data-draw-room-opening-inspector='door']");
    const checkDoorControls = async (swingLabel: string) => {
        for (const control of [
            card.getByLabel("Ширина, мм"),
            card.getByLabel("Высота, мм"),
            button("Поставить ещё такую"),
            button("Ставить подряд"),
            card.getByRole("button", { name: "Справа", exact: true }),
            card.getByRole("button", { name: swingLabel, exact: true }),
        ])
            await expect(control).toBeInViewport({ ratio: 1 });
        expect(await card.evaluate((node) => node.scrollTop)).toBe(0);
    };
    await checkDoorControls("Наружу");
    await card.getByLabel("Ширина, мм").fill("800");
    await card.getByLabel("Высота, мм").fill("2200");
    await card.getByRole("button", { name: "Справа", exact: true }).tap();
    await card.getByRole("button", { name: "Наружу", exact: true }).tap();
    await page.screenshot({ path: testInfo.outputPath("door-options.png"), scale: "css" });
    await button("Ставить подряд").tap();
    const done = button("Готово");
    await expect(done).toBeInViewport({ ratio: 1 });
    await tapPlan(4800, 3900);
    await expect(page.locator("[data-draw-room-opening=door]")).toHaveCount(1);
    let doorCount = 1;
    for (const [x, y] of [
        [7450, 5900],
        [9850, 5900],
        [6800, 7350],
    ]) {
        await tapPlan(x, y);
        await expect(page.locator("[data-draw-room-opening=door]")).toHaveCount(++doorCount);
        await expect(card).toBeHidden();
    }
    await expect(page.locator("[data-draw-room-step='openings']")).toBeInViewport({ ratio: 1 });
    const heights = board.locator("[data-draw-room-opening-height]");
    await expect(heights).toHaveText(Array(4).fill("H=2200"));
    await page.screenshot({ path: testInfo.outputPath("door-series.png"), scale: "css" });
    const finish = button("Закончить и к помещениям");
    await expect(finish).toBeInViewport({ ratio: 1 });
    await finish.tap();
    await expect(page.locator("[data-draw-room-step='rooms']")).toHaveAttribute(
        "aria-current",
        "step",
    );
    await expect(finish).toBeHidden();
    await expect(done).toBeHidden();
    await expect
        .poll(() =>
            page.evaluate(() => {
                const saved = localStorage.getItem("stylefinder:draw-room-editor:v1");
                return saved ? JSON.parse(saved).doors : [];
            }),
        )
        .toEqual(
            Array(4).fill(
                expect.objectContaining({
                    width: 800,
                    height: 2200,
                    hinge: "end",
                    swingDirection: "outward",
                }),
            ),
        );
    const types = page.locator("[data-draw-room-region-item] select");
    await types.nth(0).selectOption({ label: "Гостиная" });
    await types.nth(1).selectOption({ label: "Спальня" });
    // CI builds with the kitchen and bath design on (NEXT_PUBLIC_KITCHEN_BATH_DESIGN);
    // without it the kitchen is offered but not furnished.
    const kitchenDesign = process.env.NEXT_PUBLIC_KITCHEN_BATH_DESIGN === "on";
    await types.nth(2).selectOption({ label: "Кухня" });
    const kitchenNote = page.getByText("Расстановка мебели в этом помещении пока недоступна.", {
        exact: true,
    });
    if (kitchenDesign) {
        await expect(types.nth(2)).toHaveAccessibleDescription("");
        await expect(kitchenNote).toHaveCount(0);
    } else {
        await expect(types.nth(2)).toHaveAccessibleDescription(
            "Расстановка мебели в этом помещении пока недоступна.",
        );
        await expect(kitchenNote).toBeInViewport({ ratio: 1 });
    }
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await types.nth(3).selectOption({ label: "Прихожая" });
    await next("Мебель");
    await expect(heights).toHaveCount(0);
    await expect(board.locator("[data-draw-room-opening=door]")).toHaveCount(4);
    const sheet = page.locator("[data-draw-room-bottom-sheet]");
    await expect
        .poll(async () => {
            const plan = await outline.boundingBox(),
                dock = await sheet.boundingBox();
            return !!plan && !!dock && plan.width > 275 && plan.y + plan.height <= dock.y;
        })
        .toBe(true);
    const hint = page.locator("[data-draw-room-notice]");
    const roomHint = "Коснитесь комнаты, чтобы выбрать для неё мебель.";
    await expect(hint).toHaveText(roomHint);
    const add = async (id: string, x: number, y: number) => {
        await page.locator(`[data-add-furniture='${id}']`).tap();
        await expect(hint).toHaveText("Коснитесь места на плане.");
        await tapPlan(x, y);
        await expect(hint).toBeHidden();
        await expect(
            page.locator(`[data-definition-id='${id}'][data-draw-furniture^='furniture-']`),
        ).toBeVisible();
    };
    await tapPlan(5200, 3600);
    const sofas = sheet.getByRole("region", { name: "Диваны", exact: true });
    await expect(sofas.locator("[data-add-furniture]")).toHaveCount(5);
    await expect(sofas.locator("[data-add-furniture='sofa-two']")).toBeInViewport({ ratio: 1 });
    await expect(hint).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath("living.png"), scale: "css" });
    await add("sofa-two", 4900, 3150);
    await tapPlan(10000, 3800);
    const beds = sheet.getByRole("region", { name: "Кровати", exact: true });
    await expect(sofas).toBeHidden();
    await expect(beds.locator("[data-add-furniture]")).toHaveCount(2);
    await expect(beds.locator("[data-add-furniture='double-bed']")).toBeInViewport({ ratio: 1 });
    await expect(hint).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath("bedroom.png"), scale: "css" });
    await add("double-bed", 10400, 3450);
    await button("К каталогу").tap();
    await expect(hint).toBeHidden();
    const search = page.getByRole("textbox", { name: "Поиск мебели" });
    await expect(search).toBeFocused();
    await page.keyboard.insertText("тумбочка");
    await expect(search).toHaveValue("тумбочка");
    await expect(hint).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath("catalog-search.png"), scale: "css" });
    const found = page.getByRole("region", { name: "Найденная мебель" });
    await found.getByRole("button", { name: /Прикроватная тумба/ }).tap();
    await expect(hint).toHaveText("Коснитесь места на плане.");
    await tapPlan(8800, 3250);
    await expect(
        page.locator("[data-definition-id='bedside-table'][data-draw-furniture^='furniture-']"),
    ).toBeVisible();
    const cardHeader = sheet.locator("header").filter({ hasText: "Прикроватная тумба" });
    const copy = cardHeader.getByRole("button", { name: "Копировать" });
    await expect(copy).toBeInViewport({ ratio: 1 });
    await expect(cardHeader.getByRole("button", { name: "К каталогу" })).toBeInViewport({
        ratio: 1,
    });
    await page.screenshot({ path: testInfo.outputPath("bedside-actions.png"), scale: "css" });
    const caption = board.locator("[data-selected=true] text").filter({ hasText: "400 × 350 мм" });
    await expect(caption).toBeInViewport({ ratio: 1 });
    const wallSizes = board.locator("[data-draw-room-architectural-dimensions]");
    await expect(wallSizes).toHaveCSS("opacity", "0.36");
    await expect(hint).toBeHidden();
    await copy.tap();
    await expect(hint).toContainText("Копия готова.");
    await tapPlan(11900, 3250);
    await expect(
        page.locator("[data-definition-id='bedside-table'][data-draw-furniture^='furniture-']"),
    ).toHaveCount(2);
    await expect(hint).toBeHidden();
    const rotate = cardHeader.getByRole("button", { name: "Повернуть ↻" });
    await expect(rotate).toBeInViewport({ ratio: 1 });
    await rotate.tap();
    await expect(
        board.locator("[data-selected=true] text").filter({ hasText: "350 × 400 мм" }),
    ).toBeInViewport();
    const measures = board.locator("[data-passage-crossing]");
    await expect(measures).toHaveCount(2);
    const warnings = sheet.locator("[data-furniture-passage-warning] li");
    await expect(warnings).toHaveCount(2);
    for (const warning of await warnings.all()) {
        await expect(warning).toBeInViewport({ ratio: 1 });
        const number = await warning.locator("span").innerText();
        await expect(board.locator(`[data-passage-crossing='${number}']`)).toBeInViewport();
    }
    await expect(warnings.first()).toContainText("700");
    await page.screenshot({ path: testInfo.outputPath("passages.png"), scale: "css" });
    // A point inside the hall, within the wall editor's 44 px touch target.
    await tapPlan(7050, 7150);
    await expect(page.locator("[data-furniture-room]")).toHaveText("Прихожая");
    await expect(hint).toBeHidden();
    await page.locator("[data-furniture-section-items~='wardrobe-medium']").tap();
    await add("wardrobe-medium", 8500, 7950);
    await page.screenshot({ path: testInfo.outputPath("furniture.png"), scale: "css" });

    const bedsideBody = board
        .locator("[data-definition-id='bedside-table'] [data-symbol-hit]")
        .first();
    await page.setViewportSize({ width: 812, height: 375 });
    await expect(sheet).toBeInViewport({ ratio: 1 });
    await button("Вместить").tap();
    const overviewWidth = (await bedsideBody.boundingBox())!.width;
    await tapPlan(10800, 4700);
    await expect(page.locator("[data-furniture-room]")).toHaveText("Спальня");
    await expect
        .poll(async () => (await bedsideBody.boundingBox())!.width)
        .toBeGreaterThan(overviewWidth * 1.5);
    await expect(bedsideBody).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(outline).toBeInViewport({ ratio: 1 });

    const switchRoom = page.getByRole("combobox", { name: "Выбрать помещение" });
    for (const width of [375, 812, 667]) {
        await page.setViewportSize({ width, height: width === 375 ? 812 : 375 });
        for (const name of ["Спальня", "Прихожая", "Кухня", "Прихожая"]) {
            await expect(switchRoom).toBeInViewport({ ratio: 1 });
            await switchRoom.selectOption({ label: name });
            await expect(page.locator("[data-furniture-room]")).toHaveText(name);
            if (name === "Кухня") {
                if (kitchenDesign) {
                    await expect(hint).toBeHidden();
                    await expect(
                        sheet.locator("[data-furniture-section-items*='kitchen-']").first(),
                    ).toBeVisible();
                } else await expect(hint).toContainText("недоступна");
            }
        }
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await next("Итог");
    await expect(wallSizes).toHaveCSS("opacity", "1");
    await expect(button("Далее: Итог")).toHaveCount(0);
    const pdf = button("Скачать PDF");
    await expect(pdf).toBeInViewport({ ratio: 1 });
    const download = page.waitForEvent("download");
    await pdf.tap();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.pdf$/);
    await file.saveAs(testInfo.outputPath("apartment.pdf"));
    await button("Только мебель и стены").tap();
    await expect
        .poll(async () => {
            const plan = await outline.boundingBox(),
                canvas = await board.boundingBox();
            return (
                !!plan &&
                !!canvas &&
                plan.x >= canvas.x &&
                plan.y >= canvas.y &&
                plan.x + plan.width <= canvas.x + canvas.width &&
                plan.y + plan.height <= canvas.y + canvas.height &&
                Math.abs(plan.y + plan.height / 2 - canvas.y - canvas.height / 2) < 2
            );
        })
        .toBe(true);
    await expect(page.locator("[data-draw-room-result-item]")).toHaveCount(5);
    const all = button("Весь список");
    await expect(all).toBeInViewport({ ratio: 1 });
    await all.tap();
    const collapse = button("Свернуть");
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    const resultPanel = page.locator("[data-draw-room-result]");
    for (const item of await resultPanel.locator("[data-draw-room-result-item]").all()) {
        await expect(item).toBeInViewport({ ratio: 1 });
    }
    expect(await resultPanel.evaluate((el) => el.scrollTop)).toBe(0);
    await expect(pdf).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("result-list.png"), scale: "css" });
    await collapse.tap();
    await expect(all).toBeInViewport({ ratio: 1 });
    await expect(all).toHaveAttribute("aria-expanded", "false");
    await page.screenshot({ path: testInfo.outputPath("result.png"), scale: "css" });

    for (const width of [812, 667]) {
        await page.setViewportSize({ width, height: 375 });
        await expect(pdf).toBeInViewport({ ratio: 1 });
        const items = resultPanel.locator("[data-draw-room-result-item]");
        await expect(items.first()).toBeInViewport({ ratio: 1 });
        await all.tap();
        await items.last().scrollIntoViewIfNeeded();
        await expect(items.last()).toBeInViewport({ ratio: 1 });
        await expect(pdf).toBeInViewport({ ratio: 1 });
        await collapse.tap();
    }
});
