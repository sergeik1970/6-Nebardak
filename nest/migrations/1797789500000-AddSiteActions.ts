import { MigrationInterface, QueryRunner } from "typeorm";

export class AddSiteActions1797789500000 implements MigrationInterface {
    async up(db: QueryRunner): Promise<void> {
        await db.query(`
            CREATE TABLE site_action_day (
                day date PRIMARY KEY,
                starts int NOT NULL DEFAULT 0,
                finishes int NOT NULL DEFAULT 0,
                briefs int NOT NULL DEFAULT 0,
                layouts int NOT NULL DEFAULT 0,
                exports int NOT NULL DEFAULT 0
            );
            CREATE TABLE site_action_receipt (
                id uuid PRIMARY KEY,
                day date NOT NULL
            );
            CREATE INDEX site_action_receipt_day ON site_action_receipt(day);
            ALTER TABLE site_traffic_key ADD COLUMN actions_since timestamp
                NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/Moscow');

            -- A receipt identifies one delivery, never a visitor or a whole test.
            CREATE FUNCTION record_site_action(receipt uuid, action_name text)
            RETURNS void LANGUAGE plpgsql SECURITY DEFINER
            SET search_path = pg_catalog, public, pg_temp AS $$
            DECLARE
                d date := (now() AT TIME ZONE 'Europe/Moscow')::date;
            BEGIN
                IF action_name IS NULL OR action_name NOT IN
                    ('test_start','test_complete','questionnaire_complete','layout_generated','plan_png_export')
                THEN RAISE EXCEPTION 'Invalid action'; END IF;
                INSERT INTO site_action_receipt VALUES (receipt, d) ON CONFLICT DO NOTHING;
                IF NOT FOUND THEN RETURN; END IF;
                INSERT INTO site_action_day (day, starts, finishes, briefs, layouts, exports)
                VALUES (d, (action_name='test_start')::int, (action_name='test_complete')::int,
                    (action_name='questionnaire_complete')::int, (action_name='layout_generated')::int,
                    (action_name='plan_png_export')::int)
                ON CONFLICT (day) DO UPDATE SET
                    starts = site_action_day.starts + excluded.starts,
                    finishes = site_action_day.finishes + excluded.finishes,
                    briefs = site_action_day.briefs + excluded.briefs,
                    layouts = site_action_day.layouts + excluded.layouts,
                    exports = site_action_day.exports + excluded.exports;
                DELETE FROM site_action_receipt WHERE day < d - 1;
            END $$;
            REVOKE ALL ON FUNCTION record_site_action(uuid,text) FROM PUBLIC;

            CREATE VIEW site_action_report AS
            SELECT days.day, k.actions_since,
                coalesce(a.starts,0) AS starts, coalesce(a.finishes,0) AS finishes,
                coalesce(a.briefs,0) AS briefs, coalesce(a.layouts,0) AS layouts,
                coalesce(a.exports,0) AS exports
            FROM site_traffic_key k
            CROSS JOIN (SELECT (now() AT TIME ZONE 'Europe/Moscow')::date - n AS day
                        FROM generate_series(0,364) n) days
            LEFT JOIN site_action_day a ON a.day = days.day
            WHERE days.day >= k.actions_since::date;
        `);
    }

    async down(db: QueryRunner): Promise<void> {
        await db.query(`
            DROP VIEW site_action_report;
            DROP FUNCTION record_site_action(uuid,text);
            DROP TABLE site_action_day, site_action_receipt;
            ALTER TABLE site_traffic_key DROP COLUMN actions_since;
        `);
    }
}
