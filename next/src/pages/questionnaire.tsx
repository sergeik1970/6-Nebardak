import Head from "next/head";
import React from "react";
import { BRAND_NAME } from "@/shared/components/BrandLogo";
import Navigation from "@/shared/components/Navigation";
import ProjectScope from "@/shared/lib/project-scope/ProjectScope";
import BriefPage from "@/shared/pages/Brief";

/** Step 2 of the project: the family test whose answers furnish the apartment. */
const QuestionnairePage: React.FC = () => (
    <>
        <Head>
            <title>{`Тест: что нужно в вашем доме · ${BRAND_NAME}`}</title>
            <meta
                name="description"
                content="Ответьте на вопросы о семье и вещах: посчитаем шкафы и расставим мебель в квартире в трёх вариантах."
            />
        </Head>
        <ProjectScope header={<Navigation />}>
            <BriefPage />
        </ProjectScope>
    </>
);

export default QuestionnairePage;
