/**
 * In-planner tutorials: one step-by-step topic per planner tab plus two field
 * guides (measuring walls, telling the wall material). Nothing opens by
 * itself; the planner owns `{ open, topic }` state and opens the dialog from
 * a TutorialButton.
 */
export { default as TutorialDialog, type TutorialDialogProps } from "./TutorialDialog";
export { default as TutorialButton, type TutorialButtonProps } from "./TutorialButton";
export { TutorialIllustration, TUTORIAL_ILLUSTRATIONS } from "./illustrations";
export {
    TUTORIAL_TOPIC_IDS,
    TUTORIAL_ILLUSTRATION_IDS,
    TUTORIAL_STEP_LIMITS,
    getTutorialTopics,
    getTutorialTopic,
    tutorialTitle,
    tutorialTopicForStep,
    tutorialStepShowing,
    isTutorialTopicId,
    formatStepCount,
    type PointerWording,
    type TutorialIllustrationId,
    type TutorialStep,
    type TutorialTopic,
    type TutorialTopicId,
} from "./tutorials";
export {
    TUTORIAL_HINT_DISMISSED_KEY,
    TUTORIAL_SEEN_KEY,
    dismissTutorialHint,
    hasSeenTutorial,
    markTutorialSeen,
    readSeenTutorials,
    shouldOfferTutorialHint,
} from "./tutorial-seen";
