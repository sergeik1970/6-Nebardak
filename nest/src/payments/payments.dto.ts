import { Transform } from "class-transformer";
import {
    Equals,
    IsBoolean,
    IsIn,
    IsInt,
    IsOptional,
    IsString,
    IsUUID,
    Length,
    Matches,
    Max,
    Min,
} from "class-validator";
import {
    PRICE_SEGMENTS,
    PriceSegment,
} from "../entities/DesignerRequest/designer-request.entity";
import { PAYMENT_PRODUCT_IDS, PaymentProductId } from "./products";

const trimString = ({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value;

/** An empty optional field means "not given". */
const trimOptional = ({ value }: { value: unknown }) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
};

const SINGLE_LINE = /^[^\u0000-\u001f\u007f]+$/;
/** Line breaks and tabs are fine in a comment; other control characters are not. */
const MULTI_LINE = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+$/;

export class CheckoutDto {
    @IsIn(PAYMENT_PRODUCT_IDS, { message: "Неизвестный товар" })
    product: PaymentProductId;

    @IsOptional()
    @IsUUID("4")
    projectId?: string;

    @Equals(true, { message: "Примите условия оферты" })
    offerConsent: true;

    @IsOptional()
    @IsBoolean()
    recurringConsent?: boolean;
}

export class DesignerRequestDto {
    @IsInt()
    @Min(1)
    @Max(Number.MAX_SAFE_INTEGER)
    invId: number;

    @IsIn(PRICE_SEGMENTS, { message: "Выберите ценовой сегмент" })
    priceSegment: PriceSegment;

    @Transform(trimString)
    @IsString()
    @Length(1, 120, { message: "Укажите имя (до 120 символов)" })
    @Matches(SINGLE_LINE)
    contactName: string;

    @Transform(trimString)
    @IsString()
    @Length(1, 120, {
        message: "Укажите телефон или Telegram (до 120 символов)",
    })
    @Matches(SINGLE_LINE)
    contact: string;

    @IsOptional()
    @Transform(trimOptional)
    @IsString()
    @Length(1, 120)
    @Matches(SINGLE_LINE)
    contactTime?: string;

    @IsOptional()
    @Transform(trimOptional)
    @IsString()
    @Length(1, 2000, { message: "Комментарий — не больше 2000 символов" })
    @Matches(MULTI_LINE)
    comment?: string;

    @IsOptional()
    @IsUUID("4")
    projectId?: string;
}
