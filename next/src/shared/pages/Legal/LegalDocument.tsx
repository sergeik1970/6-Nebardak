import Head from "next/head";
import React, { ReactNode } from "react";
import Footer from "@/shared/components/Footer";
import Navigation from "@/shared/components/Navigation";
import { hasLegalPlaceholders } from "@/shared/legal/operator";
import styles from "./legal.module.scss";

interface LegalDocumentProps {
    title: string;
    edition: string;
    /** Marks a text as a draft even once the operator details are filled in. */
    draft?: boolean;
    /** Placeholders of the page's own (e.g. the seller's details). */
    placeholders?: boolean;
    children: ReactNode;
}

const LegalDocument: React.FC<LegalDocumentProps> = ({
    title,
    edition,
    draft = false,
    placeholders: ownPlaceholders = false,
    children,
}) => {
    const placeholders = ownPlaceholders || hasLegalPlaceholders();

    return (
        <div className={styles.page}>
            <Head>
                <title>{`${title} · StilFanya`}</title>
                <meta name="description" content={`${title} StilFanya.`} />
            </Head>
            <Navigation />
            <main id="main-content" className={styles.main} tabIndex={-1}>
                <article className={styles.document}>
                    <h1>{title}</h1>
                    <p className={styles.edition}>Редакция от {edition}</p>
                    {placeholders || draft ? (
                        // Deliberately visible: a draft must never pass for the final text.
                        <p className={styles.draftNotice} role="note">
                            {placeholders
                                ? "Черновик. Реквизиты в квадратных скобках ещё не заполнены, текст не проверен юристом."
                                : "Черновик. Текст не проверен юристом."}
                        </p>
                    ) : null}
                    {children}
                </article>
            </main>
            <Footer />
        </div>
    );
};

export default LegalDocument;
