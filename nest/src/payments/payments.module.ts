import { Module, OnModuleInit } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { getPaymentsConfig } from "../config/payments.config";
import { DesignerRequest } from "../entities/DesignerRequest/designer-request.entity";
import { PaymentOrder } from "../entities/PaymentOrder/payment-order.entity";
import { Subscription } from "../entities/Subscription/subscription.entity";
import { PaymentsEnabledGuard } from "../guards/payments-enabled.guard";
import { AuthModule } from "../modules/AuthModule/auth.module";
import { MailService } from "../services/MailService/mail.service";
import { OperationalLogger } from "../services/OperationalLogger/operational-logger.service";
import { FinalReceiptsService } from "./final-receipts.service";
import { PaymentsController } from "./payments.controller";
import { PaymentsScheduler } from "./payments.scheduler";
import { PaymentsService } from "./payments.service";

@Module({
    imports: [
        AuthModule,
        TypeOrmModule.forFeature([PaymentOrder, Subscription, DesignerRequest]),
    ],
    controllers: [PaymentsController],
    providers: [
        PaymentsService,
        PaymentsScheduler,
        FinalReceiptsService,
        PaymentsEnabledGuard,
        MailService,
        OperationalLogger,
    ],
})
export class PaymentsModule implements OnModuleInit {
    /** A broken shop configuration stops the API at startup, not at the first sale. */
    onModuleInit(): void {
        getPaymentsConfig();
    }
}
