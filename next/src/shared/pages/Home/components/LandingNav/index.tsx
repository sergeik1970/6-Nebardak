import Link from "next/link";
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthModal } from "@/contexts/AuthModalContext";
import { authUiMode } from "@/shared/config/runtime";
import { BasketIcon, MenuIcon, PersonIcon } from "../../icons";
import styles from "./index.module.scss";

const LINKS = [
    { href: "#about", label: "А вы кто?" },
    { href: "/test", label: "Стиль" },
    { href: "/planner", label: "Планировка" },
    { href: "#contacts", label: "Контакты" },
];

/** Closes a popup on Escape (focus back on its trigger) and on a press outside it. */
const useDismiss = (
    open: boolean,
    close: (returnFocus: boolean) => void,
    root: React.RefObject<HTMLElement>,
) => {
    useEffect(() => {
        if (!open) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") close(true);
        };
        const onPointer = (event: PointerEvent) => {
            if (!root.current?.contains(event.target as Node)) close(false);
        };
        document.addEventListener("keydown", onKey);
        document.addEventListener("pointerdown", onPointer);
        return () => {
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("pointerdown", onPointer);
        };
    }, [open, close, root]);
};

/**
 * The person icon: the account when signed in (with projects and sign-out),
 * the sign-in dialog when signed out, and the account page, which explains
 * that accounts are off, while the site runs without them.
 */
const AccountControl: React.FC = () => {
    const { user, isAuthenticated, logout } = useAuth();
    const { openAuthModal } = useAuthModal();
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const menuId = useId();
    const close = useCallback((returnFocus: boolean) => {
        setOpen(false);
        if (returnFocus) trigger.current?.focus();
    }, []);
    useDismiss(open, close, root);

    if (authUiMode === "off") {
        return (
            <Link aria-label="Личный кабинет" className={styles.icon} href="/account">
                <PersonIcon className={styles.person} />
            </Link>
        );
    }

    if (!isAuthenticated) {
        return (
            <button
                aria-label={
                    authUiMode === "login-registration" ? "Войти или зарегистрироваться" : "Войти"
                }
                className={styles.icon}
                onClick={openAuthModal}
                type="button"
            >
                <PersonIcon className={styles.person} />
            </button>
        );
    }

    return (
        <div className={styles.account} ref={root}>
            <button
                aria-controls={menuId}
                aria-expanded={open}
                aria-label={`Аккаунт: ${user?.name ?? ""}`}
                className={styles.icon}
                onClick={() => setOpen((current) => !current)}
                ref={trigger}
                type="button"
            >
                <PersonIcon className={styles.person} />
            </button>
            <div className={styles.accountMenu} hidden={!open} id={menuId}>
                <p className={styles.greeting}>Привет, {user?.name}!</p>
                <Link href="/account">Личный кабинет</Link>
                <Link href="/projects">Мои проекты</Link>
                {user?.role === "admin" ? (
                    <Link href="/admin/planner-observations">Администрирование расстановок</Link>
                ) : null}
                <button
                    onClick={() => {
                        close(false);
                        void logout();
                    }}
                    type="button"
                >
                    Выйти
                </button>
            </div>
        </div>
    );
};

/** The comp's top bar: four sections of the site, the plan and the account. */
const LandingNav: React.FC<{ className?: string }> = ({ className }) => {
    const [menuOpen, setMenuOpen] = useState(false);
    const root = useRef<HTMLElement>(null);
    const toggle = useRef<HTMLButtonElement>(null);
    const close = useCallback((returnFocus: boolean) => {
        setMenuOpen(false);
        if (returnFocus) toggle.current?.focus();
    }, []);
    useDismiss(menuOpen, close, root);

    // The phone menu has no meaning on a wide screen.
    useEffect(() => {
        const wide = window.matchMedia("(min-width: 1180px)");
        const onChange = (event: MediaQueryListEvent) => {
            if (event.matches) setMenuOpen(false);
        };
        wide.addEventListener("change", onChange);
        return () => wide.removeEventListener("change", onChange);
    }, []);

    return (
        <>
            <a className={styles.skipLink} href="#main-content">
                Перейти к основному содержанию
            </a>
            <nav
                aria-label="Основная навигация"
                className={className ? `${styles.nav} ${className}` : styles.nav}
                ref={root}
            >
                <button
                    aria-controls="landing-menu"
                    aria-expanded={menuOpen}
                    className={styles.menuToggle}
                    onClick={() => setMenuOpen((current) => !current)}
                    ref={toggle}
                    type="button"
                >
                    <MenuIcon className={styles.menuIcon} open={menuOpen} />
                    <span>Меню</span>
                </button>
                <ul className={styles.links} data-open={menuOpen} id="landing-menu">
                    {LINKS.map((link) => (
                        <li key={link.href}>
                            <Link
                                className={styles.link}
                                href={link.href}
                                onClick={() => setMenuOpen(false)}
                            >
                                {link.label}
                            </Link>
                        </li>
                    ))}
                </ul>
                <div className={styles.tools}>
                    <Link aria-label="Мой план и мебель" className={styles.icon} href="/planner">
                        <BasketIcon className={styles.basket} />
                    </Link>
                    <AccountControl />
                </div>
            </nav>
        </>
    );
};

export default LandingNav;
