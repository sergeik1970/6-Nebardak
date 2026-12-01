import { useRouter } from "next/router";
import React, { useEffect, useState } from "react";
import BriefForm, {
    briefFromDraft,
    describeApartmentBrief,
    draftFromBrief,
    type BriefDraft,
} from "@/shared/components/BriefForm";
import Footer from "@/shared/components/Footer";
import { trackGoal } from "@/shared/lib/analytics";
import {
    WARDROBE_HEIGHT_MM,
    formatMetres,
    summarizeStorage,
    type ApartmentBrief,
} from "@/shared/lib/furniture-planner/apartment-brief";
import {
    clearBriefDraft,
    peekPendingBrief,
    readSavedDrawingBrief,
    restoreBriefDraft,
    saveBriefDraft,
    savePendingBrief,
} from "@/shared/lib/furniture-planner/pending-brief";
import { useProjectId } from "@/shared/lib/project-scope/ProjectScope";
import { getActiveProjectId, withProjectParam } from "@/shared/lib/project-scope/storage";
import styles from "./index.module.scss";

const FORM_ID = "questionnaire-brief";
/** The planner consumes the waiting brief on this step and furnishes the apartment. */
export const FURNISH_PLANNER_HREF = "/planner?step=furnish";

/**
 * The family test as its own page (step 2 on the home page). The answers go
 * to the planner as a pending brief; the planner arranges the furniture in
 * three variants from them.
 */
export default function BriefPage() {
    const router = useRouter();
    const projectId = useProjectId();
    // ProjectScope mounts this page in the browser, with the project's store already chosen.
    const [saved] = useState(() => readSavedDrawingBrief());
    // The answers waiting for the planner, or the ones saved with the plan.
    const [base] = useState(() => peekPendingBrief() ?? saved.brief);
    // Signing in mid-test reopens this page in a new project: what was typed comes back.
    const [restored] = useState(() => restoreBriefDraft(base));
    const [draft, setDraft] = useState<BriefDraft>(() => draftFromBrief(restored ?? base));
    const [leaving, setLeaving] = useState(false);
    const brief = briefFromDraft(draft);
    const storage = brief.storage ? summarizeStorage(brief.storage) : null;
    // Answers carried over from the guest now belong to this project.
    useEffect(() => {
        if (restored) saveBriefDraft(restored, base);
    }, [base, restored]);

    const change = (next: BriefDraft) => {
        setDraft(next);
        saveBriefDraft(briefFromDraft(next), base);
    };

    const submit = (answers: ApartmentBrief) => {
        if (leaving) return;
        setLeaving(true);
        savePendingBrief(answers);
        clearBriefDraft();
        trackGoal("questionnaire_complete", {
            storage: Boolean(answers.storage),
            ranked: Boolean(answers.priorities?.length),
        });
        router
            .push(withProjectParam(FURNISH_PLANNER_HREF, projectId ?? getActiveProjectId()))
            .then((moved) => {
                if (!moved) setLeaving(false);
            })
            .catch(() => setLeaving(false));
    };

    return (
        <div className={styles.shell}>
            <main id="main-content" className={styles.main} tabIndex={-1}>
                <header className={styles.intro}>
                    {/* No step number: the project's steps above count «Стиль, Планировка, Итог». */}
                    <p className={styles.eyebrow}>Тест о вещах</p>
                    <h1>Что нужно в вашем доме</h1>
                    <p className={styles.lead}>
                        Ответьте на вопросы — мы посчитаем шкафы и расставим мебель в трёх
                        вариантах.
                    </p>
                    <p className={styles.meta}>
                        Четыре блока, около трёх минут. Ответы можно поменять потом в планировщике.
                    </p>
                </header>
                <div className={styles.layout}>
                    <BriefForm
                        id={FORM_ID}
                        value={draft}
                        onChange={change}
                        onSubmit={submit}
                        headingLevel={2}
                        variant="page"
                    />
                    <aside className={styles.aside} aria-labelledby={`${FORM_ID}-recap`}>
                        <div className={styles.recap} data-questionnaire-recap>
                            <h2 className={styles.recapTitle} id={`${FORM_ID}-recap`}>
                                Ваши ответы
                            </h2>
                            <p className={styles.recapLine}>{describeApartmentBrief(brief)}</p>
                            <p className={styles.recapLine}>
                                {storage
                                    ? `Шкафы: ${formatMetres(storage.totalMm)} при высоте ${WARDROBE_HEIGHT_MM} мм`
                                    : "Шкафы — по площади комнат"}
                            </p>
                            {saved.hasPlan ? null : (
                                <p className={styles.note}>
                                    Плана квартиры пока нет: в планировщике сначала нарисуйте стены,
                                    ответы сохранятся.
                                </p>
                            )}
                            <div className={styles.actions}>
                                <button
                                    className={styles.primary}
                                    form={FORM_ID}
                                    type="submit"
                                    disabled={leaving}
                                >
                                    Расставить мебель
                                </button>
                                <button
                                    className={styles.secondary}
                                    type="button"
                                    disabled={leaving}
                                    onClick={() => submit({ version: 1 })}
                                >
                                    Обычная семья — подберите сами
                                </button>
                            </div>
                        </div>
                    </aside>
                </div>
            </main>
            <Footer />
        </div>
    );
}
