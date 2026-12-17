import {
    Body,
    Controller,
    ForbiddenException,
    HttpCode,
    Optional,
    Patch,
    Post,
    Req,
    Res,
    UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import {
    ChangePasswordDto,
    DeleteAccountDto,
    UpdateProfileDto,
} from "../../dto/account/account.dto";
import { AuthEnabledGuard } from "../../guards/auth-enabled.guard";
import { AuthGuard, AuthenticatedRequest } from "../../guards/auth.guard";
import { SubscriptionLookup } from "../../payments/subscription-lookup.service";
import { clearSessionCookie } from "../../security/session-cookie";
import {
    AuthService,
    PublicUser,
    toPublicUser,
} from "../../services/AuthService/auth.service";
import { EmailTokenService } from "../../services/EmailTokenService/email-token.service";
import { OperationalLogger } from "../../services/OperationalLogger/operational-logger.service";
import { SessionService } from "../../services/SessionService/session.service";
import { TrustedDeviceService } from "../../services/TrustedDeviceService/trusted-device.service";

const SENSITIVE_THROTTLE = {
    default: { limit: 5, ttl: 15 * 60_000, blockDuration: 15 * 60_000 },
};

@Controller("account")
@UseGuards(AuthEnabledGuard, AuthGuard)
export class AccountController {
    constructor(
        private readonly authService: AuthService,
        private readonly sessionService: SessionService,
        private readonly trustedDevices: TrustedDeviceService,
        private readonly emailTokens: EmailTokenService,
        private readonly logger: OperationalLogger,
        @Optional() private readonly subscriptions?: SubscriptionLookup,
    ) {}

    @Patch("profile")
    async updateProfile(
        @Req() request: AuthenticatedRequest,
        @Body() dto: UpdateProfileDto,
    ): Promise<{ user: PublicUser }> {
        const user = await this.authService.updateName(
            request.user.id,
            dto.name,
        );
        const profile = user ?? request.user;
        let activeUntil: Date | null = null;
        try {
            activeUntil =
                (await this.subscriptions?.activeUntil(profile.id)) ?? null;
        } catch {
            activeUntil = null;
        }
        return { user: toPublicUser(profile, activeUntil) };
    }

    /**
     * Keeps this device signed in and ends every other session; an
     * administrator enters the emailed code again on the next sign-in.
     */
    @Throttle(SENSITIVE_THROTTLE)
    @HttpCode(204)
    @Post("password")
    async changePassword(
        @Req() request: AuthenticatedRequest,
        @Body() dto: ChangePasswordDto,
    ): Promise<void> {
        await this.requirePassword(request.user.id, dto.currentPassword);

        await this.authService.setPassword(request.user.id, dto.newPassword);
        await this.sessionService.revokeOthers(
            request.user.id,
            request.session.id,
        );
        await this.trustedDevices.revokeAll(request.user.id);
        await this.emailTokens.revoke(request.user.id, "reset-password");
        this.logger.event("account.password_changed", {
            userId: request.user.id,
        });
    }

    /**
     * Irreversible: the row cascades to sessions, links, observations and
     * projects. POST rather than DELETE so the password body is never dropped
     * by an intermediary.
     */
    @Throttle(SENSITIVE_THROTTLE)
    @HttpCode(204)
    @Post("delete")
    async deleteAccount(
        @Req() request: AuthenticatedRequest,
        @Body() dto: DeleteAccountDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<void> {
        await this.requirePassword(request.user.id, dto.password);

        await this.authService.deleteUser(request.user.id);
        clearSessionCookie(response);
        this.logger.event("account.deleted", { userId: request.user.id });
    }

    private async requirePassword(userId: number, password: string) {
        if (!(await this.authService.verifyPassword(userId, password))) {
            throw new ForbiddenException("Неверный текущий пароль");
        }
    }
}
