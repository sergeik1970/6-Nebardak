import Link from "next/link";
import React, { useId, useState } from "react";
import { sendDesignerRequest, type DesignerRequest } from "@/shared/lib/payments/api";
import InputText from "@/shared/components/InputText";
import {
    DESIGNER_LIMITS,
    PRICE_SEGMENTS,
    toDesignerRequest,
    validateDesignerForm,
    type DesignerFormErrors,
    type DesignerFormValues,
} from "./payment-flow";
import authStyles from "../Auth/auth-page.module.scss";
import styles from "./payment.module.scss";

export interface DesignerRequestFormProps {
    invId: number;
    /** Prefills the contact name from the account. */
    defaultName?: string;
    onSent: () => void;
    send?: (request: DesignerRequest) => Promise<void>;
}

const errorText = (caught: unknown) =>
    caught instanceof Error && caught.message
        ? caught.message
        : "Не удалось отправить заявку. Попробуйте ещё раз.";

/** The short brief a client fills after paying for the professional refinement. */
const DesignerRequestForm: React.FC<DesignerRequestFormProps> = ({
    invId,
    defaultName = "",
    onSent,
    send = sendDesignerRequest,
}) => {
    const [values, setValues] = useState<DesignerFormValues>({
        priceSegment: "",
        contactName: defaultName,
        contact: "",
        contactTime: "",
        comment: "",
    });
    const [errors, setErrors] = useState<DesignerFormErrors>({});
    const [failure, setFailure] = useState("");
    const [busy, setBusy] = useState(false);
    const ids = {
        segment: useId(),
        name: useId(),
        contact: useId(),
        time: useId(),
        comment: useId(),
    };

    const update =
        (field: keyof DesignerFormValues) =>
        (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
            const value = event.target.value;
            setValues((current) => ({ ...current, [field]: value }));
            setErrors((current) => ({ ...current, [field]: undefined }));
        };

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy) return;
        const found = validateDesignerForm(values);
        setErrors(found);
        if (Object.keys(found).length || !values.priceSegment) return;
        setBusy(true);
        setFailure("");
        try {
            await send(toDesignerRequest(invId, { ...values, priceSegment: values.priceSegment }));
            onSent();
        } catch (caught) {
            setFailure(errorText(caught));
            setBusy(false);
        }
    };

    const describe = (id: string, field: keyof DesignerFormValues, hint?: boolean) =>
        [hint ? `${id}-hint` : "", errors[field] ? `${id}-error` : ""].filter(Boolean).join(" ") ||
        undefined;

    const fieldError = (id: string, field: keyof DesignerFormValues) =>
        errors[field] ? (
            <p className={styles.fieldError} id={`${id}-error`}>
                {errors[field]}
            </p>
        ) : null;

    return (
        <form className={authStyles.form} noValidate onSubmit={submit}>
            <fieldset
                aria-describedby={errors.priceSegment ? `${ids.segment}-error` : undefined}
                className={styles.segments}
                disabled={busy}
            >
                <legend>В каком ценовом сегменте подобрать мебель?</legend>
                {PRICE_SEGMENTS.map((segment) => (
                    <label className={styles.segment} key={segment.value}>
                        <input
                            checked={values.priceSegment === segment.value}
                            name="priceSegment"
                            onChange={() => {
                                setValues((current) => ({
                                    ...current,
                                    priceSegment: segment.value,
                                }));
                                setErrors((current) => ({ ...current, priceSegment: undefined }));
                            }}
                            type="radio"
                            value={segment.value}
                        />
                        <span className={styles.segmentText}>
                            <strong>{segment.label}</strong>
                            <span>{segment.hint}</span>
                        </span>
                    </label>
                ))}
                {errors.priceSegment ? (
                    <p className={styles.fieldError} id={`${ids.segment}-error`}>
                        {errors.priceSegment}
                    </p>
                ) : null}
            </fieldset>

            <div className={authStyles.field}>
                <label className={authStyles.label} htmlFor={ids.name}>
                    Как к вам обращаться
                </label>
                <InputText
                    aria-describedby={describe(ids.name, "contactName")}
                    autoComplete="name"
                    disabled={busy}
                    id={ids.name}
                    invalid={Boolean(errors.contactName)}
                    maxLength={DESIGNER_LIMITS.contactName}
                    onChange={update("contactName")}
                    required
                    value={values.contactName}
                />
                {fieldError(ids.name, "contactName")}
            </div>

            <div className={authStyles.field}>
                <label className={authStyles.label} htmlFor={ids.contact}>
                    Телефон или Telegram
                </label>
                <InputText
                    aria-describedby={describe(ids.contact, "contact", true)}
                    autoComplete="tel"
                    disabled={busy}
                    id={ids.contact}
                    invalid={Boolean(errors.contact)}
                    maxLength={DESIGNER_LIMITS.contact}
                    onChange={update("contact")}
                    placeholder="+7 900 123-45-67 или @name"
                    required
                    value={values.contact}
                />
                <p className={authStyles.hint} id={`${ids.contact}-hint`}>
                    Специалист свяжется с вами здесь.
                </p>
                {fieldError(ids.contact, "contact")}
            </div>

            <div className={authStyles.field}>
                <label className={authStyles.label} htmlFor={ids.time}>
                    Когда удобно связаться <span className={styles.optional}>(необязательно)</span>
                </label>
                <InputText
                    aria-describedby={describe(ids.time, "contactTime")}
                    disabled={busy}
                    id={ids.time}
                    invalid={Boolean(errors.contactTime)}
                    maxLength={DESIGNER_LIMITS.contactTime}
                    onChange={update("contactTime")}
                    placeholder="Например, будни после 18:00"
                    value={values.contactTime}
                />
                {fieldError(ids.time, "contactTime")}
            </div>

            <div className={authStyles.field}>
                <label className={authStyles.label} htmlFor={ids.comment}>
                    Комментарий <span className={styles.optional}>(необязательно)</span>
                </label>
                <textarea
                    aria-describedby={describe(ids.comment, "comment")}
                    aria-invalid={errors.comment ? true : undefined}
                    className={styles.textarea}
                    disabled={busy}
                    id={ids.comment}
                    maxLength={DESIGNER_LIMITS.comment}
                    onChange={update("comment")}
                    placeholder="Что важно учесть: любимые цвета, мебель, которую оставляете, бюджет"
                    value={values.comment}
                />
                {fieldError(ids.comment, "comment")}
            </div>

            <p className={authStyles.hint}>
                Данные нужны только для связи по этому заказу, подробнее — в{" "}
                <Link href="/privacy">политике обработки персональных данных</Link>.
            </p>

            {failure ? (
                <p className={`${authStyles.status} ${authStyles.error}`} role="alert">
                    {failure}
                </p>
            ) : null}

            <div className={authStyles.actions}>
                <button className={authStyles.primary} disabled={busy} type="submit">
                    {busy ? "Отправляем…" : "Отправить заявку"}
                </button>
            </div>
        </form>
    );
};

export default DesignerRequestForm;
