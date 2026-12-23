import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;

/**
 * False on the server and in the browser's first render, true right after.
 * For values only the browser knows (the address, storage): that first render
 * has to repeat the prerendered HTML, or React throws the HTML away.
 */
export const useHydrated = (): boolean =>
    useSyncExternalStore(
        subscribe,
        () => true,
        () => false,
    );
