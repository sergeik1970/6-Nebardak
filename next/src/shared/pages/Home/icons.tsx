import React from "react";

type IconProps = React.SVGProps<SVGSVGElement>;

const stroke = {
    fill: "none",
    stroke: "currentColor",
    strokeLinecap: "round",
    strokeLinejoin: "round",
} as const;

/** The comp's basket in the top bar. */
export const BasketIcon: React.FC<IconProps> = (props) => (
    <svg aria-hidden="true" viewBox="0 0 28 24" {...props}>
        <path
            {...stroke}
            strokeWidth={1.6}
            d="M2.5 10.5h23l-2.2 8.6a2.4 2.4 0 0 1-2.3 1.8H7a2.4 2.4 0 0 1-2.3-1.8L2.5 10.5ZM9 10.5a5 5 0 0 1 10 0"
        />
    </svg>
);

/** The comp's person in the top bar. */
export const PersonIcon: React.FC<IconProps> = (props) => (
    <svg aria-hidden="true" viewBox="0 0 24 24" {...props}>
        <circle {...stroke} strokeWidth={1.6} cx="12" cy="7.5" r="4.5" />
        <path {...stroke} strokeWidth={1.6} d="M3.5 22c.6-4.6 4.1-7.5 8.5-7.5s7.9 2.9 8.5 7.5" />
    </svg>
);

export const RubleIcon: React.FC<IconProps> = (props) => (
    <svg aria-hidden="true" viewBox="0 0 24 24" {...props}>
        <path
            {...stroke}
            strokeLinecap="butt"
            strokeWidth={3.4}
            d="M8 22V3.2h5.9a5.1 5.1 0 0 1 0 10.2H3.6M3.6 17.6h10.2"
        />
    </svg>
);

export const ClockIcon: React.FC<IconProps> = (props) => (
    <svg aria-hidden="true" viewBox="0 0 24 24" {...props}>
        <circle {...stroke} strokeWidth={2.2} cx="12" cy="12" r="9.6" />
        <path {...stroke} strokeWidth={2.2} d="M12 6.6V12h3.8" />
    </svg>
);

export const PlusIcon: React.FC<IconProps> = (props) => (
    <svg aria-hidden="true" viewBox="0 0 24 24" {...props}>
        <path fill="currentColor" d="M8.4 2.5h7.2v5.9h5.9v7.2h-5.9v5.9H8.4v-5.9H2.5V8.4h5.9V2.5Z" />
    </svg>
);

/** The hand-drawn arrow that points from «Это мы» to the team. */
export const TeamArrow: React.FC<IconProps> = (props) => (
    <svg aria-hidden="true" viewBox="0 0 170 90" {...props}>
        <path {...stroke} strokeWidth={4} d="M160 86C156 38 120 6 82 8 50 10 28 32 18 62" />
        <path {...stroke} strokeWidth={4} d="M8 30 17 64 46 50" />
    </svg>
);

export const MenuIcon: React.FC<IconProps & { open?: boolean }> = ({ open, ...props }) => (
    <svg aria-hidden="true" viewBox="0 0 24 24" {...props}>
        {open ? (
            <path {...stroke} strokeWidth={1.8} d="M5 5l14 14M19 5 5 19" />
        ) : (
            <path {...stroke} strokeWidth={1.8} d="M3 6.5h18M3 12h18M3 17.5h18" />
        )}
    </svg>
);
