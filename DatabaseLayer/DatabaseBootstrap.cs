using Microsoft.EntityFrameworkCore;
using project_tracker_madhu.DatabaseLayer.Context;

namespace project_tracker_madhu.DatabaseLayer;

public static class DatabaseBootstrap
{
    public static async Task EnsurePasswordResetSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_code_hash TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_expires_at TIMESTAMP WITH TIME ZONE NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_attempts INTEGER NOT NULL DEFAULT 0""");
    }

    public static async Task EnsureDrawingUploadSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync(
            """
            CREATE TABLE IF NOT EXISTS drawing_uploads (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                name VARCHAR(200) NOT NULL,
                description VARCHAR(2000) NULL,
                file_name VARCHAR(260) NOT NULL,
                file_path TEXT NOT NULL,
                content_type VARCHAR(150) NOT NULL,
                size_bytes BIGINT NOT NULL,
                uploaded_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NULL
            )
            """);
        await db.Database.ExecuteSqlRawAsync("""CREATE INDEX IF NOT EXISTS ix_drawing_uploads_project_created ON drawing_uploads(project_id, created_at DESC)""");
        await db.Database.ExecuteSqlRawAsync(
            """
            CREATE TABLE IF NOT EXISTS drawing_upload_files (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                drawing_upload_id BIGINT NOT NULL REFERENCES drawing_uploads(id) ON DELETE CASCADE,
                file_name VARCHAR(260) NOT NULL,
                file_path TEXT NOT NULL,
                content_type VARCHAR(150) NOT NULL,
                size_bytes BIGINT NOT NULL
            )
            """);
    }

    public static async Task EnsureActualCostBoqItemsSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE actual_costs ADD COLUMN IF NOT EXISTS boq_item_ids_json TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE actual_costs ADD COLUMN IF NOT EXISTS includes_other BOOLEAN NOT NULL DEFAULT FALSE""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE actual_costs ADD COLUMN IF NOT EXISTS vendor TEXT NULL""");
    }

    public static async Task EnsureBudgetRecordAttachmentsSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE budgets ADD COLUMN IF NOT EXISTS attachment_path TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE budgets ADD COLUMN IF NOT EXISTS attachment_name TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE cost_centers ADD COLUMN IF NOT EXISTS attachment_path TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE cost_centers ADD COLUMN IF NOT EXISTS attachment_name TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync(
            """
            CREATE TABLE IF NOT EXISTS budget_record_attachments (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                budget_id BIGINT NULL REFERENCES budgets(id) ON DELETE CASCADE,
                cost_center_id BIGINT NULL REFERENCES cost_centers(id) ON DELETE CASCADE,
                file_path TEXT NOT NULL,
                file_name TEXT NOT NULL,
                uploaded_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
                uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                CHECK ((budget_id IS NOT NULL)::INT + (cost_center_id IS NOT NULL)::INT = 1)
            )
            """);
        await db.Database.ExecuteSqlRawAsync("""CREATE INDEX IF NOT EXISTS ix_budget_record_attachments_budget ON budget_record_attachments(budget_id, uploaded_at DESC)""");
        await db.Database.ExecuteSqlRawAsync("""CREATE INDEX IF NOT EXISTS ix_budget_record_attachments_cost_center ON budget_record_attachments(cost_center_id, uploaded_at DESC)""");
        await db.Database.ExecuteSqlRawAsync(
            """
            INSERT INTO budget_record_attachments (budget_id, file_path, file_name, uploaded_at)
            SELECT b.id, b.attachment_path, COALESCE(NULLIF(b.attachment_name, ''), 'budget-attachment'), COALESCE(b.updated_at, b.created_at)
            FROM budgets b
            WHERE b.attachment_path IS NOT NULL AND b.attachment_path <> ''
              AND NOT EXISTS (SELECT 1 FROM budget_record_attachments a WHERE a.budget_id = b.id AND a.file_path = b.attachment_path)
            """);
        await db.Database.ExecuteSqlRawAsync(
            """
            INSERT INTO budget_record_attachments (cost_center_id, file_path, file_name, uploaded_at)
            SELECT c.id, c.attachment_path, COALESCE(NULLIF(c.attachment_name, ''), 'cost-center-attachment'), c.created_at
            FROM cost_centers c
            WHERE c.attachment_path IS NOT NULL AND c.attachment_path <> ''
              AND NOT EXISTS (SELECT 1 FROM budget_record_attachments a WHERE a.cost_center_id = c.id AND a.file_path = c.attachment_path)
            """);
    }

    public static async Task EnsureIssueLogTypeSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE issues ADD COLUMN IF NOT EXISTS log_type VARCHAR(20) NOT NULL DEFAULT 'Issue'""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE issues SET log_type = 'Issue' WHERE log_type IS NULL OR log_type NOT IN ('Risk', 'Issue')""");
    }

    public static async Task EnsureCostCentreBoqSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE cost_centers ADD COLUMN IF NOT EXISTS budget_amount NUMERIC(18,2) NOT NULL DEFAULT 0""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS cost_center_id BIGINT NULL REFERENCES cost_centers(id) ON DELETE SET NULL""");
    }

    public static async Task EnsureBoqCurrencySchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE projects ADD COLUMN IF NOT EXISTS usd_exchange_rate NUMERIC(18,6) NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS source_currency VARCHAR(10) NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS source_unit_price NUMERIC(18,4) NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(18,6) NULL""");
    }

    public static async Task EnsureTaskMaterialsSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync(
            """
            CREATE TABLE IF NOT EXISTS task_materials (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                task_id BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                boq_id BIGINT NULL REFERENCES boqs(id) ON DELETE SET NULL,
                boq_item_id BIGINT NULL REFERENCES boq_items(id) ON DELETE SET NULL,
                boq_line_no INT NULL,
                item_name VARCHAR(250) NOT NULL,
                item_code VARCHAR(50) NULL,
                unit VARCHAR(100) NULL,
                unit_price NUMERIC(18,2) NOT NULL DEFAULT 0,
                planned_quantity NUMERIC(18,4) NOT NULL DEFAULT 0,
                consumed_quantity NUMERIC(18,4) NOT NULL DEFAULT 0,
                remarks VARCHAR(1000) NULL,
                updated_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NULL
            )
            """);
        await db.Database.ExecuteSqlRawAsync("""CREATE INDEX IF NOT EXISTS ix_task_materials_task ON task_materials(task_id)""");
        await db.Database.ExecuteSqlRawAsync("""CREATE INDEX IF NOT EXISTS ix_task_materials_project_line ON task_materials(project_id, boq_id, boq_line_no)""");
    }

    public static async Task EnsureTaskCompletionEvidenceSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completion_evidence TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS description TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS completion_evidence TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS start_date DATE NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE milestones ADD COLUMN IF NOT EXISTS completion_evidence TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE tasks ADD COLUMN IF NOT EXISTS planned_start_date DATE NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE tasks ADD COLUMN IF NOT EXISTS planned_end_date DATE NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS planned_start_date DATE NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS planned_end_date DATE NULL""");
        await db.Database.ExecuteSqlRawAsync("""DELETE FROM milestones WHERE description LIKE 'Backward-scheduled from project completion (% (PM-17)'""");
    }

    public static async Task EnsureProjectBudgetAllocationSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync(
            """
            CREATE TABLE IF NOT EXISTS project_budget_allocations (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                from_project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                to_project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
                currency VARCHAR(10) NOT NULL DEFAULT 'USD',
                remarks TEXT NULL,
                created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                CHECK (from_project_id <> to_project_id)
            )
            """);
        await db.Database.ExecuteSqlRawAsync("""CREATE INDEX IF NOT EXISTS ix_project_budget_allocations_from ON project_budget_allocations(from_project_id, created_at)""");
        await db.Database.ExecuteSqlRawAsync("""CREATE INDEX IF NOT EXISTS ix_project_budget_allocations_to ON project_budget_allocations(to_project_id)""");
    }

    public static async Task EnsureSchemaAndSeedAsync(AppDbContext db, IHostEnvironment env, ILogger logger, bool seedDemoData = true)
    {
        if (!await UsersTableExistsAsync(db))
        {
            var schemaPath = ResolveSchemaPath(env, "wisetrack_schema.sql");
            if (schemaPath == null)
            {
                logger.LogError(
                    "Table \"users\" is missing and Database/wisetrack_schema.sql was not found. " +
                    "Run that script against PostgreSQL, then restart the app.");
                return;
            }

            logger.LogWarning("Table \"users\" missing — applying {SchemaPath}", schemaPath);
            var sql = await File.ReadAllTextAsync(schemaPath);
            await db.Database.ExecuteSqlRawAsync(sql);
            logger.LogInformation("Schema applied from {SchemaPath}", schemaPath);

            var v2Path = ResolveSchemaPath(env, "wisetrack_schema_v2_migration.sql");
            if (v2Path != null)
            {
                var v2Sql = await File.ReadAllTextAsync(v2Path);
                await db.Database.ExecuteSqlRawAsync(v2Sql);
                logger.LogInformation("Applied v2 migration from {V2Path}", v2Path);
            }
        }

        await EnsurePermissionColumnsAsync(db, logger);
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_image_url TEXT NULL""");
        await EnsureReportProjectCascadeAsync(db, logger);
        var budgetVersionCurrencyExists = await ColumnExistsAsync(db, "budget_versions", "currency");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS approver_id BIGINT NULL REFERENCES users(id) ON DELETE SET NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD'""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS version_label TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync(
            """
            WITH ranked AS (
                SELECT v.id,
                       ROW_NUMBER() OVER (PARTITION BY b.project_id ORDER BY v.created_at, v.budget_id, v.version_no, v.id) AS project_version
                FROM budget_versions v
                JOIN budgets b ON b.id = v.budget_id
                WHERE v.version_label IS NULL
            )
            UPDATE budget_versions v
            SET version_label = CASE WHEN ranked.project_version = 1 THEN 'v1'
                                     ELSE 'v1.' || (ranked.project_version - 1)::TEXT END
            FROM ranked
            WHERE v.id = ranked.id
            """);
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE projects ALTER COLUMN currency SET DEFAULT 'USD'""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE budgets ALTER COLUMN currency SET DEFAULT 'USD'""");
        await EnsureBudgetRecordAttachmentsSchemaAsync(db);
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE budget_versions ALTER COLUMN currency SET DEFAULT 'USD'""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE projects SET currency = 'MVR' WHERE UPPER(currency) = 'INR'""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE budgets SET currency = 'MVR' WHERE UPPER(currency) = 'INR'""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE budget_versions SET currency = 'MVR' WHERE UPPER(currency) = 'INR'""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE projects SET currency = 'USD' WHERE UPPER(currency) NOT IN ('MVR', 'USD', 'EUR')""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE budgets SET currency = 'USD' WHERE UPPER(currency) NOT IN ('MVR', 'USD', 'EUR')""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE budget_versions SET currency = 'USD' WHERE UPPER(currency) NOT IN ('MVR', 'USD', 'EUR')""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE budget_versions SET approver_id = created_by WHERE approver_id IS NULL AND created_by IS NOT NULL""");
        await EnsureProjectBudgetAllocationSchemaAsync(db);
        if (!budgetVersionCurrencyExists)
            await db.Database.ExecuteSqlRawAsync("""UPDATE budget_versions v SET currency = b.currency FROM budgets b WHERE v.budget_id = b.id""");
        await EnsureItemMasterColumnsAsync(db);
        await EnsureBoqProjectVersionColumnAsync(db);
        await EnsureBoqItemColumnsAsync(db);
        await EnsureBoqBaselineColumnAsync(db);
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE inventories ADD COLUMN IF NOT EXISTS attachment_path TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE inventories ADD COLUMN IF NOT EXISTS attachment_name TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE inventories ADD COLUMN IF NOT EXISTS order_quantity NUMERIC(18,2) NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE inventories ADD COLUMN IF NOT EXISTS total_amount NUMERIC(18,2) NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE project_permissions ADD COLUMN IF NOT EXISTS field_permissions_json TEXT NULL""");
        await EnsureSubTaskNestingColumnAsync(db, logger);
        await EnsureTaskDependencyColumnsAsync(db, logger);
        await EnsureMilestonePlanningColumnsAsync(db, logger);
        await EnsureScheduledNotificationSchemaAsync(db, logger);
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completion_evidence TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS description TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS completion_evidence TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS start_date DATE NULL""");
        await EnsureProjectPermissionResortScopeSchemaAsync(db);
        await EnsureDrawingUploadSchemaAsync(db);
        await EnsureActualCostBoqItemsSchemaAsync(db);
        await EnsureCostCentreBoqSchemaAsync(db);
        await DbSeeder.SeedAsync(db, seedDemoData);
        await DbSeeder.EnsureUserBasedAccessAsync(db);
        await EnsureUserResortAccessSchemaAsync(db);
        logger.LogInformation("Database seed completed.");
    }

    public static async Task EnsureUserResortAccessSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync(
            """
            DO $$
            BEGIN
                IF to_regclass('public.user_resorts') IS NULL THEN
                    CREATE TABLE user_resorts (
                        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        resort_id BIGINT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
                        PRIMARY KEY (user_id, resort_id)
                    );
                    INSERT INTO user_resorts (user_id, resort_id)
                    SELECT DISTINCT user_id, resort_id
                    FROM (
                        SELECT pp.user_id, p.resort_id
                        FROM project_permissions pp
                        JOIN projects p ON p.id = pp.project_id
                        WHERE pp.project_id IS NOT NULL
                        UNION
                        SELECT pu.user_id, p.resort_id
                        FROM project_users pu
                        JOIN projects p ON p.id = pu.project_id
                        UNION
                        SELECT p.owner_id AS user_id, p.resort_id
                        FROM projects p
                        WHERE p.owner_id IS NOT NULL
                    ) existing_access
                    ON CONFLICT (user_id, resort_id) DO NOTHING;
                END IF;
            END $$;
            """);
    }

    private static async Task EnsureReportProjectCascadeAsync(AppDbContext db, ILogger logger)
    {
        await db.Database.ExecuteSqlRawAsync(
            """
            DO $$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conname = 'reports_project_id_fkey'
                      AND pg_get_constraintdef(oid) NOT LIKE '%ON DELETE CASCADE%'
                ) THEN
                    ALTER TABLE reports DROP CONSTRAINT reports_project_id_fkey;
                END IF;
                IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reports_project_id_fkey') THEN
                    ALTER TABLE reports ADD CONSTRAINT reports_project_id_fkey
                        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
                END IF;
            END $$;
            """);
        logger.LogInformation("Ensured project deletion cascades to its reports.");
    }

    private static async Task EnsureItemMasterColumnsAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE items ADD COLUMN IF NOT EXISTS standard_price NUMERIC(18,2)""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE items ADD COLUMN IF NOT EXISTS currency VARCHAR(10) NOT NULL DEFAULT 'USD'""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE items SET currency = 'USD' WHERE UPPER(currency) NOT IN ('MVR', 'USD', 'EUR')""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE items ADD COLUMN IF NOT EXISTS effective_date DATE""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE items ADD COLUMN IF NOT EXISTS source VARCHAR(500)""");
    }

    private static async Task EnsureBoqItemColumnsAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS display_line_no VARCHAR(30)""");
        await db.Database.ExecuteSqlRawAsync(
            """
            WITH ranked AS (
                SELECT id, ROW_NUMBER() OVER (PARTITION BY boq_version_id ORDER BY id) AS line_number
                FROM boq_items WHERE line_no IS NULL
            )
            UPDATE boq_items i SET line_no = ranked.line_number
            FROM ranked WHERE i.id = ranked.id
            """);
        await db.Database.ExecuteSqlRawAsync("""UPDATE boq_items SET display_line_no = line_no::TEXT WHERE display_line_no IS NULL AND line_no IS NOT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS item_code VARCHAR(50)""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS item_name VARCHAR(250)""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS unit VARCHAR(100)""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS brand VARCHAR(250)""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS image_url TEXT""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ALTER COLUMN remarks TYPE TEXT""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS attachment_path TEXT""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS attachment_name TEXT""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS additional_consumption NUMERIC(18,4) NOT NULL DEFAULT 0""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS additional_consumption_unit_price NUMERIC(18,2) NOT NULL DEFAULT 0""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS additional_consumption_amount NUMERIC(18,2) NOT NULL DEFAULT 0""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_items ADD COLUMN IF NOT EXISTS all_total NUMERIC(18,2) NOT NULL DEFAULT 0""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE boq_items SET additional_consumption_amount = additional_consumption * additional_consumption_unit_price, all_total = amount + additional_consumption * additional_consumption_unit_price WHERE all_total = 0 AND amount <> 0""");
    }

    private static async Task EnsureBoqProjectVersionColumnAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boqs ADD COLUMN IF NOT EXISTS project_version_no INTEGER NOT NULL DEFAULT 0""");
        await db.Database.ExecuteSqlRawAsync(
            """
            WITH ranked AS (
                SELECT b.id,
                       COALESCE((SELECT MAX(existing.project_version_no) FROM boqs existing
                                 WHERE existing.project_id = b.project_id AND existing.project_version_no > 0), 0)
                       + ROW_NUMBER() OVER (PARTITION BY b.project_id ORDER BY b.created_at, b.id) AS project_version
                FROM boqs b WHERE b.project_version_no = 0
            )
            UPDATE boqs b SET project_version_no = ranked.project_version
            FROM ranked WHERE b.id = ranked.id
            """);
        await db.Database.ExecuteSqlRawAsync("""CREATE UNIQUE INDEX IF NOT EXISTS ux_boqs_project_version ON boqs(project_id, project_version_no) WHERE project_version_no > 0""");
    }

    private static async Task EnsureBoqBaselineColumnAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_versions ADD COLUMN IF NOT EXISTS is_current_baseline BOOLEAN NOT NULL DEFAULT FALSE""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE boq_versions ADD COLUMN IF NOT EXISTS version_label TEXT NULL""");
        await db.Database.ExecuteSqlRawAsync("""UPDATE boq_versions SET version_label = version_no::TEXT WHERE version_label IS NULL OR version_label = ''""");
        await db.Database.ExecuteSqlRawAsync("""
            WITH latest AS (
                SELECT DISTINCT ON (boq_id) id
                FROM boq_versions
                ORDER BY boq_id, version_no DESC
            )
            UPDATE boq_versions v SET is_current_baseline = TRUE
            FROM latest WHERE latest.id = v.id
              AND NOT EXISTS (SELECT 1 FROM boq_versions current_v WHERE current_v.boq_id = v.boq_id AND current_v.is_current_baseline)
            """);
        await db.Database.ExecuteSqlRawAsync("""CREATE UNIQUE INDEX IF NOT EXISTS ux_boq_versions_current_baseline ON boq_versions(boq_id) WHERE is_current_baseline = TRUE""");
    }

    private static async Task EnsurePermissionColumnsAsync(AppDbContext db, ILogger logger)
    {
        if (!await ColumnExistsAsync(db, "project_permissions", "can_update"))
        {
            await db.Database.ExecuteSqlRawAsync(
                """ALTER TABLE project_permissions ADD COLUMN IF NOT EXISTS can_update BOOLEAN NOT NULL DEFAULT FALSE""");
            await db.Database.ExecuteSqlRawAsync(
                """ALTER TABLE project_permissions ADD COLUMN IF NOT EXISTS can_delete BOOLEAN NOT NULL DEFAULT FALSE""");
            await db.Database.ExecuteSqlRawAsync(
                """UPDATE project_permissions SET can_update = can_edit, can_delete = can_edit WHERE can_edit = TRUE""");
            logger.LogInformation("Added can_update / can_delete on project_permissions.");
        }

    }

    public static async Task EnsureProjectPermissionResortScopeSchemaAsync(AppDbContext db)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE project_permissions ALTER COLUMN project_id DROP NOT NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE project_permissions ADD COLUMN IF NOT EXISTS resort_id BIGINT NULL REFERENCES resorts(id) ON DELETE CASCADE""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE project_permissions DROP CONSTRAINT IF EXISTS project_permissions_project_id_user_id_module_key""");
        await db.Database.ExecuteSqlRawAsync("""CREATE UNIQUE INDEX IF NOT EXISTS ux_project_permissions_scoped ON project_permissions (project_id, user_id, module) WHERE project_id IS NOT NULL""");
        await db.Database.ExecuteSqlRawAsync("""DROP INDEX IF EXISTS ux_project_permissions_global""");
        await db.Database.ExecuteSqlRawAsync("""CREATE UNIQUE INDEX ux_project_permissions_global ON project_permissions (user_id, module) WHERE project_id IS NULL AND resort_id IS NULL""");
        await db.Database.ExecuteSqlRawAsync("""CREATE UNIQUE INDEX IF NOT EXISTS ux_project_permissions_resort ON project_permissions (resort_id, user_id, module) WHERE project_id IS NULL AND resort_id IS NOT NULL""");
    }

    private static async Task EnsureSubTaskNestingColumnAsync(AppDbContext db, ILogger logger)
    {
        if (await ColumnExistsAsync(db, "sub_tasks", "parent_sub_task_id")) return;
        await db.Database.ExecuteSqlRawAsync(
            """
            ALTER TABLE sub_tasks
                ADD COLUMN IF NOT EXISTS parent_sub_task_id BIGINT NULL REFERENCES sub_tasks(id) ON DELETE CASCADE
            """);
        await db.Database.ExecuteSqlRawAsync(
            """CREATE INDEX IF NOT EXISTS ix_sub_tasks_parent ON sub_tasks(parent_sub_task_id)""");
        logger.LogInformation("Added parent_sub_task_id on sub_tasks for nested child tasks.");
    }

    private static async Task EnsureTaskDependencyColumnsAsync(AppDbContext db, ILogger logger)
    {
        if (!await ColumnExistsAsync(db, "tasks", "depends_on_sub_task_id"))
        {
            await db.Database.ExecuteSqlRawAsync(
                """ALTER TABLE tasks ADD COLUMN IF NOT EXISTS depends_on_sub_task_id BIGINT NULL REFERENCES sub_tasks(id) ON DELETE SET NULL""");
            logger.LogInformation("Added depends_on_sub_task_id on tasks.");
        }
        if (!await ColumnExistsAsync(db, "sub_tasks", "depends_on_task_id"))
        {
            await db.Database.ExecuteSqlRawAsync(
                """ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS depends_on_task_id BIGINT NULL REFERENCES tasks(id) ON DELETE SET NULL""");
            await db.Database.ExecuteSqlRawAsync(
                """ALTER TABLE sub_tasks ADD COLUMN IF NOT EXISTS depends_on_sub_task_id BIGINT NULL REFERENCES sub_tasks(id) ON DELETE SET NULL""");
            logger.LogInformation("Added dependency columns on sub_tasks.");
        }
    }

    private static async Task EnsureMilestonePlanningColumnsAsync(AppDbContext db, ILogger logger)
    {
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE milestones ADD COLUMN IF NOT EXISTS owner_id BIGINT NULL REFERENCES users(id) ON DELETE SET NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE milestones ADD COLUMN IF NOT EXISTS depends_on_milestone_id BIGINT NULL REFERENCES milestones(id) ON DELETE SET NULL""");
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE milestones ADD COLUMN IF NOT EXISTS completion_evidence TEXT NULL""");
        logger.LogInformation("Ensured owner, dependency, and completion evidence columns on milestones.");
    }

    private static async Task EnsureScheduledNotificationSchemaAsync(AppDbContext db, ILogger logger)
    {
        await db.Database.ExecuteSqlRawAsync(
            """
            CREATE TABLE IF NOT EXISTS scheduled_notifications (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                related_type VARCHAR(50) NOT NULL,
                related_id BIGINT NOT NULL,
                title VARCHAR(250) NOT NULL,
                body TEXT NOT NULL,
                scheduled_at TIMESTAMPTZ NOT NULL,
                send_email BOOLEAN NOT NULL DEFAULT TRUE,
                status VARCHAR(30) NOT NULL DEFAULT 'Pending',
                created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                processing_at TIMESTAMPTZ,
                sent_at TIMESTAMPTZ,
                last_error TEXT
            )
            """);
        await db.Database.ExecuteSqlRawAsync(
            """
            CREATE TABLE IF NOT EXISTS scheduled_notification_recipients (
                scheduled_notification_id BIGINT NOT NULL REFERENCES scheduled_notifications(id) ON DELETE CASCADE,
                user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                PRIMARY KEY (scheduled_notification_id, user_id)
            )
            """);
        await db.Database.ExecuteSqlRawAsync(
            """CREATE INDEX IF NOT EXISTS ix_scheduled_notifications_due ON scheduled_notifications(status, scheduled_at)""");
        logger.LogInformation("Ensured scheduled notification tables and due index.");
    }

    private static async Task<bool> ColumnExistsAsync(AppDbContext db, string table, string column)
    {
        await db.Database.OpenConnectionAsync();
        try
        {
            await using var cmd = db.Database.GetDbConnection().CreateCommand();
            cmd.CommandText =
                """
                SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = @table AND column_name = @column
                )
                """;
            var tableParam = cmd.CreateParameter();
            tableParam.ParameterName = "@table";
            tableParam.Value = table;
            cmd.Parameters.Add(tableParam);
            var colParam = cmd.CreateParameter();
            colParam.ParameterName = "@column";
            colParam.Value = column;
            cmd.Parameters.Add(colParam);
            var result = await cmd.ExecuteScalarAsync();
            return result is true || result is bool b && b;
        }
        finally
        {
            await db.Database.CloseConnectionAsync();
        }
    }

    private static async Task<bool> UsersTableExistsAsync(AppDbContext db)
    {
        await db.Database.OpenConnectionAsync();
        try
        {
            await using var cmd = db.Database.GetDbConnection().CreateCommand();
            cmd.CommandText =
                """
                SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_name = 'users'
                )
                """;
            var result = await cmd.ExecuteScalarAsync();
            return result is true || result is bool b && b;
        }
        finally
        {
            await db.Database.CloseConnectionAsync();
        }
    }

    private static string? ResolveSchemaPath(IHostEnvironment env, string fileName)
    {
        var candidates = new[]
        {
            Path.Combine(env.ContentRootPath, "Database", fileName),
            Path.Combine(AppContext.BaseDirectory, "Database", fileName)
        };
        return candidates.FirstOrDefault(File.Exists);
    }
}
