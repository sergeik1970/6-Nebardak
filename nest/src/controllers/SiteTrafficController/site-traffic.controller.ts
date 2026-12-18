import { Controller, Get, Req, Res, UseGuards } from "@nestjs/common";
import { createHmac } from "node:crypto";
import { Request, Response } from "express";
import { DataSource } from "typeorm";
import { AdminGuard } from "../../guards/admin.guard";
import { AuthEnabledGuard } from "../../guards/auth-enabled.guard";
import { AuthGuard } from "../../guards/auth.guard";

const pixel = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
);
const moscowDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
});

@Controller()
export class SiteTrafficController {
    constructor(private readonly db: DataSource) {}

    private key?: { day: string; salt: string };

    private async recordAddress(ip: string) {
        const day = moscowDate.format(new Date());
        if (this.key?.day !== day) {
            // One shared daily key survives restarts and is replaced at midnight.
            const [key] = await this.db.query(
                `WITH daily_key AS (UPDATE site_traffic_key
                 SET salt = CASE WHEN day < $1::date THEN gen_random_uuid() ELSE salt END,
                     day = greatest(day, $1::date)
                 WHERE singleton RETURNING day, salt)
                 SELECT day::text, salt FROM daily_key`,
                [day],
            );
            this.key = key;
        }
        const { salt, day: keyDay } = this.key;
        const bucket = createHmac("sha256", salt)
            .update(ip)
            .digest()
            .readUInt16BE();
        await this.db.query(
            `INSERT INTO site_traffic_day (day, visitors)
             VALUES ($1, set_bit(0::bit(65536), $2, 1))
             ON CONFLICT (day) DO UPDATE SET visitors = set_bit(site_traffic_day.visitors, $2, 1)
             WHERE get_bit(site_traffic_day.visitors, $2) = 0`,
            [keyDay, bucket],
        );
    }

    @Get("site-traffic/visit.gif")
    async visit(@Req() req: Request, @Res() res: Response) {
        const agent = req.get("user-agent") ?? "";
        if (
            req.method === "GET" &&
            req.get("sec-fetch-site") === "same-origin" &&
            req.get("sec-fetch-dest") === "image" &&
            agent &&
            !/bot|crawler|spider|headless|lighthouse|preview/i.test(agent) &&
            req.ip
        ) {
            await this.recordAddress(req.ip);
        }
        res.type("gif").send(pixel);
    }

    @Get("admin/site-traffic")
    @UseGuards(AuthEnabledGuard, AuthGuard, AdminGuard)
    report() {
        return this.db.query(
            "SELECT day::text, visitors, registrations FROM site_traffic_report ORDER BY day DESC",
        );
    }
}
