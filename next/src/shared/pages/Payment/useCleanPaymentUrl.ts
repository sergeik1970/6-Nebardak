import { useRouter } from "next/router";
import { useEffect } from "react";

/**
 * Robokassa appends OutSum, SignatureValue, Culture and more to the Success
 * and Fail URLs. Only the order number is needed, so the rest is dropped from
 * the address bar, history and bookmarks.
 */
export function useCleanPaymentUrl(invId: number | null | undefined): void {
    const router = useRouter();

    useEffect(() => {
        if (invId === undefined) return;
        const keys = Object.keys(router.query);
        const clean = invId === null ? keys.length === 0 : keys.length === 1 && keys[0] === "InvId";
        if (clean) return;
        void router.replace(
            { pathname: router.pathname, query: invId === null ? {} : { InvId: String(invId) } },
            undefined,
            { shallow: true },
        );
    }, [invId, router]);
}
