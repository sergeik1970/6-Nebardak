import { FALLBACK_PRODUCTS, findProduct } from "@/shared/lib/payments/products";
import type { SubscriptionState } from "@/shared/lib/payments/useSubscription";
import type { DrawingProjectScene } from "./project-file";
import { SAMPLE_ROOM_SCENE } from "./sample-room";
import { sameGeometry } from "./scene-geometry";

/**
 * The free planner: everyone furnishes the fixed sample room; building one's
 * own room (walls, doors, windows, radiators, wall thickness) needs the
 * «Своя комната» subscription. A room someone drew before the paywall stays
 * and can be furnished, but its walls are locked too. The server applies the
 * same rule to saved projects (nest/src/payments/scene-geometry.ts).
 */

type GeometryScene = Parameters<typeof sameGeometry>[0];

/** Locked only while payments are on and no subscription runs. */
export const isPlannerLocked = (
    paymentsEnabled: boolean,
    subscription: Pick<SubscriptionState, "active">,
): boolean => paymentsEnabled && !subscription.active;

/**
 * Whether the planner may pick the scene it opens with. With payments on it
 * waits for the session, or a subscriber would see the sample flash in and a
 * guest's stored draft could be judged before anyone knows who this is.
 */
export const canChooseInitialScene = (
    paymentsEnabled: boolean,
    subscription: Pick<SubscriptionState, "loading">,
): boolean => !paymentsEnabled || !subscription.loading;

/** The planner steps that build the room itself. */
const ROOM_BUILDING_STEPS: ReadonlySet<string> = new Set(["walls", "openings"]);

export const isRoomBuildingStep = (step: string): boolean => ROOM_BUILDING_STEPS.has(step);

/** Steps the locked planner keeps closed. */
export const isStepLocked = (locked: boolean, step: string): boolean =>
    locked && isRoomBuildingStep(step);

/** The step the locked planner opens on: room names, next to «Расставить». */
export const LOCKED_START_STEP = "rooms" as const;

export const isSampleRoom = (scene: GeometryScene): boolean =>
    sameGeometry(scene, SAMPLE_ROOM_SCENE);

/** A room with walls that is not the sample: someone's own, kept but locked. */
export const isOwnRoom = (scene: GeometryScene): boolean =>
    Boolean(scene?.segments?.length) && !isSampleRoom(scene);

/**
 * What the locked planner accepts as the next plan: anything that leaves the
 * walls, openings and radiators as they are (furniture, room names, the
 * brief), that puts the sample room back, or that brings back the own room
 * the planner opened with (undoing «Вернуть комнату-образец»).
 */
export const isEditAllowedWhileLocked = (
    next: GeometryScene,
    current: GeometryScene,
    keptRoom?: GeometryScene | null,
): boolean =>
    sameGeometry(next, current) ||
    isSampleRoom(next) ||
    Boolean(keptRoom && sameGeometry(next, keptRoom));

/**
 * With the planner locked, a stored room with walls stays as it is; a blank
 * or missing one gives way to the sample room.
 */
export const keepsStoredRoom = (stored: GeometryScene): boolean =>
    Boolean(stored?.segments?.length);

/** A fresh copy of the sample room; the committed scene itself is never handed out. */
export const createSampleRoomScene = (): DrawingProjectScene =>
    JSON.parse(JSON.stringify(SAMPLE_ROOM_SCENE)) as DrawingProjectScene;

const subscriptionPrice = findProduct(FALLBACK_PRODUCTS, "subscription_month").priceRub;
const designerPrice = findProduct(FALLBACK_PRODUCTS, "designer_service").priceRub;

export const PAYWALL_TEXT = {
    offer: `Хотите обставим вашу комнату? Подписка ${subscriptionPrice} ₽ в месяц`,
    subscribe: "Оформить подписку",
    designer: `Доработка плана профессионалом — ${designerPrice} ₽`,
    lockedOwnRoom:
        "Ваша комната сохранена: мебель расставляйте свободно, стены меняются по подписке.",
    rejected:
        "Стены, двери и окна меняются по подписке «Своя комната». Мебель и помещения — свободно.",
    lockedStep: "Свою комнату можно построить по подписке «Своя комната»",
    sampleOpened:
        "Это комната-образец 4,2 × 3,6 м. Расставьте мебель: нажмите логотип Стильфаня или откройте каталог.",
    sampleRestored: "Комната-образец восстановлена. Мебель можно расставить заново.",
    sampleRestoredOverOwn:
        "Комната-образец восстановлена. Вашу комнату можно вернуть кнопкой «Отменить».",
    confirmSample: "Вернуть комнату-образец без мебели?",
    confirmSampleOverOwn:
        "Ваша комната будет заменена комнатой-образцом без мебели. Изменить её стены снова можно только по подписке «Своя комната», а вернуть сразу после замены — кнопкой «Отменить». Продолжить?",
    ownRoomKept:
        "Восстановлен сохранённый чертёж. Мебель и помещения можно менять, стены — по подписке.",
} as const;
