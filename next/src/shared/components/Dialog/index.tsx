import React, { ReactNode, useEffect, useId, useRef } from "react";
import styles from "./index.module.scss";

interface DialogProps {
    open: boolean;
    title: string;
    children: ReactNode;
    actions: ReactNode;
    /** Escape or the browser's cancel gesture; omit to make the choice mandatory. */
    onCancel?: () => void;
    /**
     * "wide" fits illustrated content such as the planner tutorial: the body
     * scrolls between a fixed title and actions, and on a phone the dialog
     * becomes a full-width sheet at the bottom of the screen.
     */
    size?: "default" | "wide";
    /**
     * Accessible name of a × button in the title row. It only appears together
     * with `onCancel`: a mandatory choice has nothing to dismiss.
     */
    closeLabel?: string;
    /**
     * Called when the browser closes the dialog by itself while `open` is
     * still true — Chrome does so on a repeated Escape the page may not cancel —
     * so the parent can drop its state instead of keeping an invisible dialog.
     */
    onClose?: () => void;
    /**
     * Keep key presses inside the dialog from bubbling to window listeners,
     * so Delete or Ctrl+Z on a dialog button does not edit the plan underneath.
     */
    isolateKeys?: boolean;
}

/**
 * A modal built on the native `<dialog>`: the browser supplies the focus
 * trap, the inert background and Escape handling.
 */
const Dialog: React.FC<DialogProps> = ({
    open,
    title,
    children,
    actions,
    onCancel,
    size = "default",
    closeLabel,
    onClose,
    isolateKeys = false,
}) => {
    const ref = useRef<HTMLDialogElement>(null);
    const titleId = useId();

    useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return;
        if (open && !dialog.open) dialog.showModal();
        if (!open && dialog.open) dialog.close();
    }, [open]);

    const heading = (
        <h2 className={styles.title} id={titleId}>
            {title}
        </h2>
    );

    return (
        <dialog
            aria-labelledby={titleId}
            className={size === "wide" ? `${styles.dialog} ${styles.wide}` : styles.dialog}
            onCancel={(event) => {
                event.preventDefault();
                onCancel?.();
            }}
            // Our own close() runs after `open` became false, so only a close
            // the browser decided on reaches the parent.
            onClose={onClose ? () => open && onClose() : undefined}
            onKeyDown={isolateKeys ? (event) => event.stopPropagation() : undefined}
            ref={ref}
        >
            {closeLabel && onCancel ? (
                <div className={styles.header}>
                    {heading}
                    <button
                        type="button"
                        className={styles.close}
                        aria-label={closeLabel}
                        title={closeLabel}
                        onClick={onCancel}
                    >
                        <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                            <path d="M5 5l10 10M15 5L5 15" />
                        </svg>
                    </button>
                </div>
            ) : (
                heading
            )}
            <div className={styles.body}>{children}</div>
            <div className={styles.actions}>{actions}</div>
        </dialog>
    );
};

export default Dialog;
