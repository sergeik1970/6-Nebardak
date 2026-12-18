/**
 * Doors and windows are found, edited, dragged and deleted by id, so two that
 * share one act as one: deleting the new window took the old one with it.
 * Counting the openings (`window-${windows.length + 1}`) hands out a removed
 * or converted one's number again; these helpers keep every id free.
 */
type WithId = { id: string };

const freeId = (prefix: string, start: number, taken: ReadonlySet<string>) => {
    let number = start;
    while (taken.has(`${prefix}-${number}`)) number += 1;
    return `${prefix}-${number}`;
};

/** The id for a new opening of this kind, unused by any of `openings`. */
export const nextOpeningId = (prefix: string, openings: readonly WithId[]): string =>
    freeId(prefix, openings.length + 1, new Set(openings.map((opening) => opening.id)));

/** Drafts saved before the fix may repeat an id: each later repeat gets a free one. */
export const ensureUniqueOpeningIds = <T extends WithId>(
    openings: readonly T[],
    prefix: string,
): T[] => {
    const taken = new Set(openings.map((opening) => opening.id));
    const seen = new Set<string>();
    return openings.map((opening) => {
        if (!seen.has(opening.id)) {
            seen.add(opening.id);
            return opening;
        }
        const id = freeId(prefix, openings.length + 1, taken);
        taken.add(id);
        seen.add(id);
        return { ...opening, id };
    });
};
