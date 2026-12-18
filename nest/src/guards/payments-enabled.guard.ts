import { CanActivate, Injectable, NotFoundException } from "@nestjs/common";
import { isPaymentsEnabled } from "../config/payments.config";

/**
 * Payments are an opt-in server feature, like accounts: while off, every
 * payments route answers 404 and nothing hints that a shop exists.
 */
@Injectable()
export class PaymentsEnabledGuard implements CanActivate {
    canActivate(): boolean {
        if (!isPaymentsEnabled()) {
            throw new NotFoundException("Маршрут не найден");
        }

        return true;
    }
}
