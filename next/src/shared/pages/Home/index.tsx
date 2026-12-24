import React from "react";
import EmailVerificationBanner from "@/shared/components/EmailVerificationBanner";
import Footer from "@/shared/components/Footer";
import { authUiMode } from "@/shared/config/runtime";
import Compare from "./components/Compare";
import Hero from "./components/Hero";
import HowItWorks from "./components/HowItWorks";
import Team from "./components/Team";
import styles from "./index.module.scss";

/** The landing: five screens of the comp, then the site's footer with contacts. */
const Home: React.FC = () => (
    <div className={styles.home}>
        {authUiMode !== "off" ? <EmailVerificationBanner /> : null}
        <main id="main-content" tabIndex={-1}>
            <Hero />
            <HowItWorks />
            <Compare />
            <Team />
        </main>
        <Footer />
    </div>
);

export default Home;
