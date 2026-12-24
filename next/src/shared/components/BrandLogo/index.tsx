import type { SVGProps } from "react";

import { BRAND_LAYOUTS, HARE_PATH, type BrandLayout } from "./brand-paths";

/** The product name, in Latin script as the logo writes it. */
export const BRAND_NAME = "StilFanya";
/** The product name inside Russian copy. */
export const BRAND_NAME_RU = "Стильфаня";

type BrandLogoProps = Omit<SVGProps<SVGSVGElement>, "viewBox" | "children"> & {
    /** symbol: the hare alone; horizontal: hare and handwritten name; vertical: hare over capitals. */
    layout?: BrandLayout;
    /**
     * Accessible name. Leave it out when the logo sits next to text that already
     * names the product, or inside a control with its own label: the logo is then
     * hidden from assistive technology.
     */
    title?: string;
};

/**
 * The StilFanya logo drawn in currentColor, so the same component is white on
 * the orange landing, orange on light surfaces and inherits a button's colour.
 * Size it with CSS (width or height; the other side follows the viewBox).
 */
export function BrandLogo({ layout = "horizontal", title, ...rest }: BrandLogoProps) {
    const shape = BRAND_LAYOUTS[layout];
    const labelled = Boolean(title);
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox={shape.viewBox}
            focusable="false"
            {...(labelled ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
            {...rest}
        >
            <g fill="currentColor" fillRule="evenodd">
                <path transform={shape.hare} d={HARE_PATH} />
                {shape.wordmark ? (
                    <path transform={shape.wordmark.transform} d={shape.wordmark.d} />
                ) : null}
            </g>
        </svg>
    );
}
