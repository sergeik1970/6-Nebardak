/**
 * The landing's pictures, supplied by the team with the comp and listed in
 * `image-rights.manifest.json` (group `home-static`). The hash in each name
 * lets the server cache them for a year.
 */
const image = (file: string, width: number, height: number) => ({
    src: `/images/Home/${file}`,
    width,
    height,
});

export const landingImages = {
    bunny: image("landing-bunny.bec24d296f3d.webp", 619, 791),
    logo: image("landing-logo.49d007ea1d02.webp", 953, 254),
    swatches: image("landing-swatches.f416595237ab.webp", 354, 460),
    bed: image("landing-bed.8bd465fb5964.webp", 900, 814),
    plan: image("landing-plan.86ed23156030.webp", 554, 454),
    interior: image("landing-interior.365209528071.webp", 720, 720),
    arrow: image("landing-arrow.68c0eba43218.webp", 85, 75),
    mariaR: image("landing-maria-r.886e9068651d.webp", 300, 300),
    gleb: image("landing-gleb.6ccfed9ab9a2.webp", 480, 480),
    mariaT: image("landing-maria-t.fa85fa8dfc2b.webp", 250, 250),
    sergey: image("landing-sergey.b9248cbee07b.webp", 480, 480),
} as const;
