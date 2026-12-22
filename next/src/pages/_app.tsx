import "@/styles/globals.scss";
import React, { FC } from "react";
import type { AppProps } from "next/app";
import dynamic from "next/dynamic";
import { AuthProvider } from "@/contexts/AuthContext";
import { AuthModalProvider } from "@/contexts/AuthModalContext";
import { resumeSiteActions } from "@/shared/lib/analytics/site-actions";
import Analytics from "@/shared/components/Analytics";
import { isAuthEnabled, yandexMetrikaCounterId } from "@/shared/config/runtime";

// Loaded only with accounts on: it brings the planner's draft code along.
const GuestDraftImport = dynamic(() => import("@/shared/components/GuestDraftImport"), {
    ssr: false,
});

const App: FC<AppProps> = ({ Component, pageProps, router }) => {
    React.useEffect(resumeSiteActions, []);
    return (
        <AuthProvider>
            <AuthModalProvider>
                <Component {...pageProps} />
                {process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true" &&
                !["/_error", "/404", "/500"].includes(router.pathname) &&
                !router.pathname.startsWith("/admin/") ? (
                    // Native image loads even without JavaScript. The URL carries no page or account data.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                        src="/api/site-traffic/visit.gif"
                        alt=""
                        width={1}
                        height={1}
                        hidden
                        referrerPolicy="no-referrer"
                    />
                ) : null}
                {isAuthEnabled ? <GuestDraftImport /> : null}
                {yandexMetrikaCounterId !== null ? (
                    <Analytics counterId={yandexMetrikaCounterId} />
                ) : null}
            </AuthModalProvider>
        </AuthProvider>
    );
};
export default App;
