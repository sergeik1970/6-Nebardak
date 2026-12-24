import { Module } from "@nestjs/common";
import { FurnishWishController } from "../../controllers/FurnishWishController/furnish-wish.controller";
import { PlanRecognitionController } from "../../controllers/PlanRecognitionController/plan-recognition.controller";
import { PlanRecognitionService } from "../../services/PlanRecognitionService/plan-recognition.service";
import { AuthModule } from "../AuthModule/auth.module";

@Module({
    imports: [AuthModule],
    controllers: [PlanRecognitionController, FurnishWishController],
    providers: [
        {
            provide: PlanRecognitionService,
            useFactory: () => new PlanRecognitionService(),
        },
    ],
})
export class PlanRecognitionModule {}
