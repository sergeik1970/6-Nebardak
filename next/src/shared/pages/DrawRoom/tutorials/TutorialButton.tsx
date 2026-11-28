import React, { type ReactNode } from "react";
import { tutorialTitle, type TutorialTopicId } from "./tutorials";
import styles from "./tutorials.module.scss";

export interface TutorialButtonProps {
    topic: TutorialTopicId;
    onOpen: (topic: TutorialTopicId) => void;
    /**
     * Text for a link-like button («Как измерить стены»). Without it the
     * button is a round «?» icon named «Как пользоваться: <тема>».
     */
    children?: ReactNode;
    className?: string;
}

/** Opens the tutorial on one topic; never opens anything by itself. */
export default function TutorialButton({
    topic,
    onOpen,
    children,
    className,
}: TutorialButtonProps) {
    const iconOnly = children === undefined || children === null;
    const name = `Как пользоваться: ${tutorialTitle(topic)}`;
    const base = iconOnly ? styles.helpButton : styles.helpLink;
    return (
        <button
            type="button"
            className={className ? `${base} ${className}` : base}
            aria-haspopup="dialog"
            aria-label={iconOnly ? name : undefined}
            title={iconOnly ? name : undefined}
            data-tutorial-button={topic}
            onClick={() => onOpen(topic)}
        >
            {iconOnly ? (
                <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                    <circle cx="10" cy="10" r="8.25" />
                    <path d="M7.6 7.7a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6" />
                    <circle className={styles.helpDot} cx="10" cy="14.6" r="0.9" />
                </svg>
            ) : (
                children
            )}
        </button>
    );
}
