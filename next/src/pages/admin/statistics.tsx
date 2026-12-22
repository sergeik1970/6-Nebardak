import Head from "next/head";
import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/services/apiClient";
import Navigation from "@/shared/components/Navigation";
import styles from "@/shared/pages/Account/index.module.scss";

interface TrafficDay {
    day: string;
    visitors: number | null;
    registrations: number;
    starts: number | null;
    finishes: number | null;
    since: string | null;
}

function TrafficReport() {
    const [rows, setRows] = useState<TrafficDay[]>([]);
    const [error, setError] = useState("");
    useEffect(() => {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function refresh() {
            try {
                const days = await apiRequest<TrafficDay[]>("/admin/site-traffic", {
                    signal: controller.signal,
                    fallbackMessage: "Не удалось загрузить статистику.",
                });
                if (!controller.signal.aborted) {
                    setRows(days);
                    setError("");
                }
            } catch (err) {
                if (!controller.signal.aborted) {
                    setError(
                        err instanceof Error ? err.message : "Не удалось загрузить статистику.",
                    );
                }
            } finally {
                if (!controller.signal.aborted) timer = setTimeout(refresh, 60_000);
            }
        }
        void refresh();
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, []);

    if (error) return <p role="alert">{error}</p>;
    if (!rows.length) return <p>Загружаем статистику…</p>;
    return (
        <>
            {rows.map(({ day, visitors, registrations, starts, finishes, since }, i) => (
                <section key={day} className={styles.section}>
                    <h2>
                        {i === 0 ? "Сегодня" : "Вчера"} · {day.split("-").reverse().join(".")}
                    </h2>
                    <p>
                        Посетители, примерно — <strong>{visitors ?? "нет данных"}</strong>
                    </p>
                    <p>
                        Регистрации — <strong>{registrations}</strong>
                    </p>
                    <p>
                        Тесты{since ? ` с ${since}` : ""} · начато{" "}
                        <strong>{starts ?? "нет данных"}</strong> · завершено{" "}
                        <strong>{finishes ?? "нет данных"}</strong>
                    </p>
                </section>
            ))}
            <p>
                Сутки по Москве. Посетители считаются по разным сетевым адресам за день. Несколько
                человек в одной сети могут учитываться как один посетитель.
            </p>
        </>
    );
}

export default function StatisticsPage() {
    const { user, isLoading } = useAuth();
    return (
        <div className={styles.page}>
            <Head>
                <title>Статистика сайта · StyleFinder</title>
                <meta name="robots" content="noindex,nofollow" />
            </Head>
            <Navigation />
            <main className={styles.main}>
                <div className={styles.container}>
                    <h1>Статистика сайта</h1>
                    {isLoading ? (
                        <p>Проверяем доступ…</p>
                    ) : user?.role === "admin" ? (
                        <TrafficReport />
                    ) : (
                        <p>Войдите как администратор, чтобы посмотреть статистику.</p>
                    )}
                </div>
            </main>
        </div>
    );
}
