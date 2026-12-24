import {
    Body,
    Controller,
    Get,
    HttpCode,
    Param,
    Post,
    Query,
    Req,
    Res,
    UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { AuthEnabledGuard } from "../guards/auth-enabled.guard";
import { AuthGuard, AuthenticatedRequest } from "../guards/auth.guard";
import { PaymentsEnabledGuard } from "../guards/payments-enabled.guard";
import { SkipCsrf } from "../guards/skip-csrf.decorator";
import { OperationalLogger } from "../services/OperationalLogger/operational-logger.service";
import { CheckoutDto, DesignerRequestDto } from "./payments.dto";
import {
    CheckoutResult,
    OrderView,
    PaymentsService,
    ResultRejectedError,
    SubscriptionView,
} from "./payments.service";
import { PublicProduct } from "./products";

/** Robokassa may retry; its notifications come from a handful of addresses. */
const RESULT_THROTTLE = {
    default: { limit: 300, ttl: 60_000, blockDuration: 60_000 },
};
const CHECKOUT_THROTTLE = {
    default: { limit: 10, ttl: 60_000, blockDuration: 60_000 },
};

/** Form or query values as flat strings; a repeated field is malformed. */
function flatten(input: unknown): Record<string, string> | null {
    if (typeof input !== "object" || input === null) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(input)) {
        if (typeof value !== "string") return null;
        result[key] = value;
    }
    return result;
}

@Controller("payments")
@UseGuards(PaymentsEnabledGuard)
export class PaymentsController {
    constructor(
        private readonly payments: PaymentsService,
        private readonly logger: OperationalLogger,
    ) {}

    @Get("products")
    products(): PublicProduct[] {
        return this.payments.products();
    }

    @Throttle(CHECKOUT_THROTTLE)
    @UseGuards(AuthEnabledGuard, AuthGuard)
    @HttpCode(200)
    @Post("checkout")
    checkout(
        @Req() request: AuthenticatedRequest,
        @Body() dto: CheckoutDto,
    ): Promise<CheckoutResult> {
        return this.payments.checkout(request.user, dto);
    }

    @UseGuards(AuthEnabledGuard, AuthGuard)
    @Get("orders/:invId")
    order(
        @Req() request: AuthenticatedRequest,
        @Param("invId") invId: string,
    ): Promise<OrderView> {
        return this.payments.getOrder(request.user.id, invId);
    }

    @UseGuards(AuthEnabledGuard, AuthGuard)
    @Get("subscription")
    subscription(
        @Req() request: AuthenticatedRequest,
    ): Promise<SubscriptionView> {
        return this.payments.getSubscription(request.user.id);
    }

    @UseGuards(AuthEnabledGuard, AuthGuard)
    @HttpCode(204)
    @Post("subscription/cancel")
    async cancelSubscription(
        @Req() request: AuthenticatedRequest,
    ): Promise<void> {
        await this.payments.cancelSubscription(request.user.id);
    }

    @Throttle(CHECKOUT_THROTTLE)
    @UseGuards(AuthEnabledGuard, AuthGuard)
    @HttpCode(204)
    @Post("designer-requests")
    async designerRequest(
        @Req() request: AuthenticatedRequest,
        @Body() dto: DesignerRequestDto,
    ): Promise<void> {
        await this.payments.createDesignerRequest(request.user, dto);
    }

    /**
     * Robokassa's ResultURL (form POST; GET if the shop is set up so). No
     * session and no CSRF marker: the Password#2 signature is the proof.
     * The body is a plain record, so the validation pipe leaves Robokassa's
     * extra fields alone.
     */
    @SkipCsrf()
    @Throttle(RESULT_THROTTLE)
    @Post("robokassa/result")
    async resultPost(
        @Body() body: Record<string, unknown>,
        @Res() response: Response,
    ): Promise<void> {
        await this.result(body, response);
    }

    @Throttle(RESULT_THROTTLE)
    @Get("robokassa/result")
    async resultGet(
        @Query() query: Record<string, unknown>,
        @Res() response: Response,
    ): Promise<void> {
        await this.result(query, response);
    }

    private async result(input: unknown, response: Response): Promise<void> {
        const params = flatten(input);
        try {
            if (!params) throw new ResultRejectedError("malformed");
            const invId = await this.payments.handleResult(params);
            response.status(200).type("text/plain").send(`OK${invId}`);
        } catch (error) {
            if (!(error instanceof ResultRejectedError)) throw error;
            const invId = params?.InvId;
            this.logger.event(
                "payment.result_rejected",
                {
                    reason: error.reason,
                    invId: invId && /^\d{1,18}$/.test(invId) ? invId : null,
                },
                "warn",
            );
            response
                .status(400)
                .type("text/plain")
                .send(
                    error.reason === "bad-signature"
                        ? "bad sign"
                        : "bad request",
                );
        }
    }
}
