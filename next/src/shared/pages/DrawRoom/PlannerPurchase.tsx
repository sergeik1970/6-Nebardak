import React, { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthModal } from "@/contexts/AuthModalContext";
import { getSubscription, loadProducts } from "@/shared/lib/payments/api";
import CheckoutDialog from "@/shared/lib/payments/CheckoutDialog";
import {
    FALLBACK_PRODUCTS,
    findProduct,
    type PaymentProduct,
    type PaymentProductId,
} from "@/shared/lib/payments/products";

/**
 * What a «buy» button in the planner does: a guest is asked to sign in first
 * (the purchase then continues by itself), a signed-in person gets the
 * checkout dialog.
 */
export const purchaseStep = (signedIn: boolean): "sign-in" | "checkout" =>
    signedIn ? "checkout" : "sign-in";

/**
 * The planner's purchases: `purchase(product)` from a button, and `dialog`
 * to render once. Prices and the auto-debit option are asked from the server
 * when the dialog opens; without an answer the built-in prices are shown and
 * the subscription is sold as a month's access.
 */
export const usePlannerPurchase = (projectId?: string | null) => {
    const { isAuthenticated } = useAuth();
    const { openAuthModal } = useAuthModal();
    const [productId, setProductId] = useState<PaymentProductId | null>(null);
    const [products, setProducts] = useState<readonly PaymentProduct[]>(FALLBACK_PRODUCTS);
    // Unknown (null) until the server answers; the dialog waits for it.
    const [recurringAvailable, setRecurringAvailable] = useState<boolean | null>(null);
    // A guest who pressed «buy» signs in first; the dialog then opens by itself.
    const pendingRef = useRef<PaymentProductId | null>(null);

    const purchase = useCallback(
        (id: PaymentProductId) => {
            if (purchaseStep(isAuthenticated) === "sign-in") {
                pendingRef.current = id;
                openAuthModal();
                return;
            }
            setProductId(id);
        },
        [isAuthenticated, openAuthModal],
    );

    useEffect(() => {
        if (!isAuthenticated || !pendingRef.current) return;
        setProductId(pendingRef.current);
        pendingRef.current = null;
    }, [isAuthenticated]);

    const open = productId !== null;
    useEffect(() => {
        if (!open) return;
        setRecurringAvailable(null);
        const controller = new AbortController();
        void loadProducts(controller.signal)
            .then(setProducts)
            .catch(() => undefined);
        getSubscription(controller.signal)
            .then((status) => setRecurringAvailable(status.recurringAvailable === true))
            .catch(() => {
                if (!controller.signal.aborted) setRecurringAvailable(false);
            });
        return () => controller.abort();
    }, [open]);

    const dialog = (
        <CheckoutDialog
            product={findProduct(products, productId ?? "subscription_month")}
            projectId={projectId ?? undefined}
            recurringAvailable={recurringAvailable}
            open={open}
            onClose={() => setProductId(null)}
        />
    );
    return { purchase, dialog };
};
