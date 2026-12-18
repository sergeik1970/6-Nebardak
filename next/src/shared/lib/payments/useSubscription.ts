import { useAuth } from "@/contexts/AuthContext";
import type { User } from "@/types/auth";

export interface SubscriptionState {
    /** The «Своя комната» subscription runs right now. */
    active: boolean;
    /** When it ends (ISO time), or null without a subscription. */
    activeUntil: string | null;
    /** The session is still being checked; do not lock or unlock yet. */
    loading: boolean;
}

/** Reads the subscription the session reported; a guest has none. */
export const readSubscription = (
    user: Pick<User, "subscriptionActiveUntil"> | null,
    loading: boolean,
    now: number = Date.now(),
): SubscriptionState => {
    const until = user?.subscriptionActiveUntil ?? null;
    const end = until ? Date.parse(until) : Number.NaN;
    const valid = Number.isFinite(end);
    return {
        active: valid && end > now,
        activeUntil: valid ? until : null,
        loading,
    };
};

/**
 * The signed-in person's subscription, from /api/auth/session; no extra
 * request. After a payment, refresh the session to see the new end date.
 */
export const useSubscription = (): SubscriptionState => {
    const { user, isLoading } = useAuth();
    return readSubscription(user, isLoading);
};
