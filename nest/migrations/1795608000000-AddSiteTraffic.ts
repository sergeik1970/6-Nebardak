import { MigrationInterface, QueryRunner } from "typeorm";

export class AddSiteTraffic1795608000000 implements MigrationInterface {
    async up(db: QueryRunner): Promise<void> {
        await db.query(`
            CREATE TABLE site_traffic_day (
                day date PRIMARY KEY,
                visitors bit(65536) NOT NULL DEFAULT 0::bit(65536),
                registrations integer NOT NULL DEFAULT 0
            );
            CREATE TABLE site_traffic_key (
                singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
                started date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/Moscow')::date,
                day date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/Moscow')::date,
                salt uuid NOT NULL DEFAULT gen_random_uuid()
            );
            INSERT INTO site_traffic_key DEFAULT VALUES;

            -- Freeze inserts while installing the trigger and seeding historical totals.
            LOCK TABLE "user" IN SHARE ROW EXCLUSIVE MODE;
            INSERT INTO site_traffic_day (day, registrations)
            SELECT ("consentAt" AT TIME ZONE 'Europe/Moscow')::date, count(*)
            FROM "user" WHERE "consentAt" IS NOT NULL GROUP BY 1;
            CREATE FUNCTION record_site_registration() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                INSERT INTO site_traffic_day (day, registrations)
                VALUES ((NEW."consentAt" AT TIME ZONE 'Europe/Moscow')::date, 1)
                ON CONFLICT (day) DO UPDATE
                SET registrations = site_traffic_day.registrations + 1;
                RETURN NEW;
            END $$;
            CREATE TRIGGER record_site_registration AFTER INSERT ON "user"
                FOR EACH ROW WHEN (NEW."consentAt" IS NOT NULL)
                EXECUTE FUNCTION record_site_registration();

            CREATE VIEW site_traffic_report AS
            SELECT dates.day,
                CASE WHEN dates.day >= k.started THEN
                    round(-65536 * ln(nullif(1 - coalesce(bit_count(t.visitors), 0) / 65536.0, 0)))::int
                END AS visitors,
                coalesce(t.registrations, 0) AS registrations
            FROM site_traffic_key k
            CROSS JOIN (SELECT (now() AT TIME ZONE 'Europe/Moscow')::date - n AS day
                        FROM generate_series(0, 1) n) dates
            LEFT JOIN site_traffic_day t ON t.day = dates.day;
        `);
    }

    async down(db: QueryRunner): Promise<void> {
        await db.query(`
            DROP VIEW site_traffic_report;
            DROP TRIGGER record_site_registration ON "user";
            DROP FUNCTION record_site_registration();
            DROP TABLE site_traffic_day, site_traffic_key;
        `);
    }
}
