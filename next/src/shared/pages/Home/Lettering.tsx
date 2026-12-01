import React from "react";
import styles from "./lettering.module.scss";

type Tag = "span" | "p" | "h1" | "h2" | "h3";

/**
 * The comp sets words as a tall initial followed by small capitals, and once a
 * tall letter inside a word ("пЛанировка"). The lettered copy is for the eye;
 * the plain sentence is what screen readers and search engines read.
 */
export const Lettering: React.FC<{
    text: string;
    children: React.ReactNode;
    as?: Tag;
    className?: string;
    id?: string;
}> = ({ text, children, as: Element = "span", className, id }) => (
    <Element className={className} id={id}>
        <span className={styles.plain}>{text}</span>
        <span aria-hidden="true" className={styles.lettered}>
            {children}
        </span>
    </Element>
);

/** One line of lettered copy, as the comp breaks it. */
export const Line: React.FC<{ children: React.ReactNode; className?: string }> = ({
    children,
    className,
}) => <span className={className ? `${styles.line} ${className}` : styles.line}>{children}</span>;

/**
 * A tall letter: `scale` is its size against the small capitals around it.
 * `className` lets a section undo the enlargement where the comp sets the
 * letter as a plain capital among small capitals instead.
 */
export const Big: React.FC<{ children: React.ReactNode; scale?: number; className?: string }> = ({
    children,
    scale,
    className,
}) => (
    <span
        className={className ? `${styles.big} ${className}` : styles.big}
        style={scale ? ({ "--big": scale } as React.CSSProperties) : undefined}
    >
        {children}
    </span>
);
