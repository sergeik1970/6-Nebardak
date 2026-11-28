import React, { useEffect, useState } from "react";
import BriefForm, { draftFromBrief, describeApartmentBrief } from "@/shared/components/BriefForm";
import Dialog from "@/shared/components/Dialog";
import type { ApartmentBrief } from "@/shared/lib/furniture-planner";
import styles from "./ApartmentBriefDialog.module.scss";

export { describeApartmentBrief };

/**
 * «Расскажите о семье»: the family test inside the planner. The questions
 * are the shared BriefForm, the same as on the /questionnaire page; every
 * answer has a default, so the person may change only what matters to them.
 */
export default function ApartmentBriefDialog({
    open,
    initial,
    onSubmit,
    onCancel,
}: {
    open: boolean;
    initial?: ApartmentBrief;
    onSubmit: (brief: ApartmentBrief) => void;
    onCancel: () => void;
}) {
    const [draft, setDraft] = useState(() => draftFromBrief(initial));
    // Each opening starts from what was saved last.
    useEffect(() => {
        if (open) setDraft(draftFromBrief(initial));
    }, [open, initial]);

    return (
        <Dialog
            open={open}
            title="Расскажите о семье"
            onCancel={onCancel}
            // Its fields are the family's, not the plan's: Ctrl+Z, Delete
            // or Backspace typed here must never reach the drawing behind.
            isolateKeys
            actions={
                <>
                    <button data-variant="primary" form="apartment-brief" type="submit">
                        Сохранить и обставить
                    </button>
                    <button type="button" onClick={() => onSubmit({ version: 1 })}>
                        Обычная семья — подберите сами
                    </button>
                    <button type="button" onClick={onCancel}>
                        Отмена
                    </button>
                </>
            }
        >
            {open ? (
                <BriefForm
                    id="apartment-brief"
                    value={draft}
                    onChange={setDraft}
                    onSubmit={onSubmit}
                    headingLevel={3}
                    variant="dialog"
                    intro={
                        <p className={styles.intro}>
                            По ответам подберём кровати, столы, диван и шкафы для каждой комнаты.
                            Всё можно оставить как есть.
                        </p>
                    }
                />
            ) : null}
        </Dialog>
    );
}
