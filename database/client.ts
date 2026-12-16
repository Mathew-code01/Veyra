import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, extname, join, resolve } from "node:path";
import * as schema from "./schema";

export interface DatabaseHandle {
  readonly db: any;
  readonly sqlite: any;
  close: () => void;
  healthCheck: () => boolean;
}

export type DatabaseInstance = DatabaseHandle;

export interface DatabaseOptions {
  filename?: string;
  migrationsFolder?: string;
  readonly?: boolean;
}

const REPO_ROOT = resolve(process.cwd());

function resolveDatabasePath(filename?: string): string {
  const configured =
    filename ?? process.env.VEYRA_DATABASE_PATH ?? resolve(REPO_ROOT, "data", "veyra.db");

  return resolve(configured);
}

function resolveMigrationsFolder(migrationsFolder?: string): string {
  if (migrationsFolder) {
    return resolve(migrationsFolder);
  }

  return resolve(REPO_ROOT, "database", "migrations");
}

export function createDatabase(options: DatabaseOptions = {}): DatabaseHandle {
  const filename = resolveDatabasePath(options.filename);
  mkdirSync(dirname(filename), { recursive: true });

  let sqlite: Database.Database;
  try {
    sqlite = new Database(filename, {
      readonly: options.readonly ?? false,
      fileMustExist: options.readonly ?? false,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Veyra could not open the database file "${filename}" (${reason}). The file was left untouched; restore it from a backup or move it aside before retrying.`,
      { cause: error },
    );
  }

  try {
    let pragmaFailure: unknown;
    try {
      sqlite.pragma("journal_mode = WAL");
      sqlite.pragma("foreign_keys = ON");
      sqlite.pragma("busy_timeout = 5000");
      sqlite.pragma("synchronous = NORMAL");
      sqlite.pragma("temp_store = MEMORY");

      /*
       * Refuse to run migrations against a structurally damaged database.
       * Opening the file and reporting the problem leaves the bytes on disk
       * untouched so they can be recovered or inspected.
       */
      if (!options.readonly) {
        const quickCheck = sqlite.pragma("quick_check", { simple: true });
        if (quickCheck !== "ok") {
          pragmaFailure = new Error(
            `SQLite integrity check reported: ${String(quickCheck)}`,
          );
          throw pragmaFailure;
        }
      }
    } catch (error) {
      if (error === pragmaFailure) {
        throw new Error(
          `Veyra could not use the database file "${filename}" because it failed SQLite's integrity check. The file was left untouched.`,
          { cause: error },
        );
      }
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Veyra could not open the database file "${filename}" (${reason}). The file was left untouched; restore it from a backup or move it aside before retrying.`,
        { cause: error },
      );
    }

    if (!options.readonly) {
      const migrationsFolder = resolveMigrationsFolder(options.migrationsFolder);

      if (!existsSync(migrationsFolder)) {
        throw new Error(
          `Database migrations directory does not exist: ${migrationsFolder}`,
        );
      }

      runMigrations(sqlite, migrationsFolder, filename);
    }

    const db = drizzle(sqlite, { schema });

    return {
      db,
      sqlite,
      close: () => sqlite.close(),
      healthCheck: () => {
        sqlite.prepare("SELECT 1").get();
        return true;
      },
    };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

let singleton: ReturnType<typeof createDatabase> | undefined;

export function getDatabase(options: DatabaseOptions = {}): DatabaseInstance {
  if (!singleton) singleton = createDatabase(options);
  return singleton;
}
export function closeDatabase(): void {
  singleton?.close();

  singleton = undefined;
}

/**
 * Override the active database singleton for testing.
 *
 * Each test should use a fresh, migrated database so repositories (which
 * resolve through getDatabase()) operate on isolated data.
 */
export function overrideDatabaseForTesting(handle: DatabaseInstance): void {
  singleton = handle;
}

function normalizeMigrationSource(script: string): string {
  return script.replace(/\r\n?/g, "\n");
}

function checksumMigration(script: string): string {
  return createHash("sha256")
    .update(normalizeMigrationSource(script), "utf8")
    .digest("hex");
}

/**
 * Older builds hashed migration files without normalising line endings, so a
 * profile created on one checkout can record a checksum that differs only by
 * CRLF/LF. Accept either form, then re-baseline the record to the canonical
 * checksum. A genuinely changed migration still fails the check.
 */
function getLegacyChecksums(script: string): string[] {
  const normalized = normalizeMigrationSource(script);
  const crlf = normalized.replace(/\n/g, "\r\n");
  return [normalized, crlf].map((value) =>
    createHash("sha256").update(value, "utf8").digest("hex"),
  );
}

function quoteSqliteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Copy the current database to a sibling file and verify that the copy is a
 * structurally sound SQLite database before any pending migration runs.
 *
 * `VACUUM INTO` produces a consistent snapshot (including WAL contents). The
 * copy is only reported after `integrity_check` succeeds and at least one
 * table is present. A failed or unverifiable copy is removed and the upgrade is
 * stopped rather than risk running without a recovery point.
 */
function createVerifiedMigrationBackup(
  sqlite: Database.Database,
  databaseFilename: string,
  pendingFiles: readonly string[],
): string {
  if (databaseFilename === ":memory:") {
    throw new Error(
      "Cannot create a pre-migration backup for an in-memory database.",
    );
  }

  const directory = dirname(databaseFilename);
  const baseName = basename(databaseFilename, extname(databaseFilename));
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

  let backupPath = join(
    directory,
    `${baseName}.pre-migration-${timestamp}.db`,
  );
  for (let suffix = 1; existsSync(backupPath); suffix += 1) {
    backupPath = join(
      directory,
      `${baseName}.pre-migration-${timestamp}-${suffix}.db`,
    );
  }

  let verification: Database.Database | undefined;
  try {
    sqlite.exec(`VACUUM INTO ${quoteSqliteLiteral(backupPath)}`);

    verification = new Database(backupPath, {
      readonly: true,
      fileMustExist: true,
    });

    const integrity = verification.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") {
      throw new Error(
        `Backup integrity_check returned "${String(integrity)}".`,
      );
    }

    const tableCount = verification
      .prepare(
        "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .get() as { count: number } | undefined;

    if (!tableCount || tableCount.count < 1) {
      throw new Error("Backup does not contain any tables.");
    }
  } catch (error) {
    if (verification) {
      try {
        verification.close();
      } catch {
        /* ignore close failure while cleaning up */
      }
      verification = undefined;
    }
    try {
      rmSync(backupPath, { force: true });
    } catch {
      /* ignore cleanup failure */
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not create a verified safety backup before applying database migrations (${pendingFiles.join(", ")}). No migration was started: ${reason}`,
      { cause: error },
    );
  } finally {
    try {
      verification?.close();
    } catch {
      /* ignore close failure */
    }
  }

  return backupPath;
}

function runMigrations(
  sqlite: Database.Database,
  migrationsFolder: string,
  databaseFilename: string,
): void {
  const files = readdirSync(migrationsFolder)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  const migrations = files.map((file) => {
    const match = /^(\d+)_.*\.sql$/.exec(file);
    if (!match) {
      throw new Error(
        `Invalid migration filename "${file}"; expected a numeric prefix and description.`,
      );
    }

    return {
      file,
      version: Number(match[1]),
      script: readFileSync(resolve(migrationsFolder, file), "utf8"),
    };
  });

  const seenVersions = new Set<number>();
  for (const migration of migrations) {
    if (seenVersions.has(migration.version)) {
      throw new Error(
        `Duplicate database migration version ${migration.version}.`,
      );
    }
    seenVersions.add(migration.version);
  }

  /*
   * Capture the table list before the migration bookkeeping table is created
   * so a brand-new database (no user schema) is not needlessly backed up,
   * while existing or legacy databases are.
   */
  const preExistingUserTables = (
    sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .all() as Array<{ name: string }>
  ).map((row) => row.name);

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS veyra_schema_migrations (
      migration_id TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);

  const appliedMigrations = sqlite
    .prepare(
      "SELECT migration_id AS migrationId, checksum FROM veyra_schema_migrations",
    )
    .all() as Array<{ migrationId: string; checksum: string }>;
  const appliedById = new Map(
    appliedMigrations.map((migration) => [
      migration.migrationId,
      migration.checksum,
    ]),
  );
  const availableIds = new Set(migrations.map((migration) => migration.file));

  for (const migration of appliedMigrations) {
    if (!availableIds.has(migration.migrationId)) {
      throw new Error(
        `Applied migration "${migration.migrationId}" is missing from the migrations directory.`,
      );
    }
  }

  const pendingMigrations = migrations.filter(
    (migration) => !appliedById.has(migration.file),
  );

  if (
    pendingMigrations.length > 0 &&
    preExistingUserTables.length > 0
  ) {
    const backupPath = createVerifiedMigrationBackup(
      sqlite,
      databaseFilename,
      pendingMigrations.map((migration) => migration.file),
    );
    console.info(
      `[database] Created verified pre-migration backup at ${backupPath}.`,
    );
  }

  const recordMigration = sqlite.prepare(
    `INSERT INTO veyra_schema_migrations (migration_id, checksum, applied_at)
     VALUES (?, ?, ?)`,
  );
  const rebaselineMigration = sqlite.prepare(
    "UPDATE veyra_schema_migrations SET checksum = ? WHERE migration_id = ?",
  );

  for (const migration of migrations) {
    if (!migration.script.trim()) {
      throw new Error(`Database migration "${migration.file}" is empty.`);
    }

    const checksum = checksumMigration(migration.script);
    const appliedChecksum = appliedById.get(migration.file);

    if (appliedChecksum !== undefined) {
      if (appliedChecksum !== checksum) {
        if (!getLegacyChecksums(migration.script).includes(appliedChecksum)) {
          throw new Error(
            `Applied migration "${migration.file}" has changed; refusing to rerun it.`,
          );
        }

        rebaselineMigration.run(checksum, migration.file);
        console.warn(
          `[database] Re-baselined "${migration.file}" to the normalized checksum; its SQL content is unchanged.`,
        );
      }
      continue;
    }

    try {
      sqlite.transaction(() => {
        sqlite.exec(migration.script);
        recordMigration.run(
          migration.file,
          checksum,
          new Date().toISOString(),
        );
      })();
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Unknown migration failure.";
      throw new Error(
        `Database migration "${migration.file}" failed and was rolled back: ${reason}`,
        { cause: error },
      );
    }
  }

  const requiredTables = [
    "profiles",
    "documents",
    "sessions",
    "memories",
    "context_vectors",
    "candidate_evidence",
    "provider_credentials",
    "provider_settings",
    "candidate_profiles",
    "candidate_records",
  ];
  const existingTables = new Set(
    (
      sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )
        .all() as Array<{ name: string }>
    ).map((table) => table.name),
  );
  const missingTables = requiredTables.filter(
    (table) => !existingTables.has(table),
  );
  if (missingTables.length > 0) {
    throw new Error(
      `Database migrations did not create required tables: ${missingTables.join(", ")}.`,
    );
  }

  const foreignKeyViolations = sqlite.pragma("foreign_key_check") as unknown[];
  if (foreignKeyViolations.length > 0) {
    throw new Error(
      `Database migration integrity check found ${foreignKeyViolations.length} foreign-key violation(s).`,
    );
  }
}

export function withTransaction<T>(
  callback: (tx: any) => T,
): T {
  const { db } = getDatabase();
  return db.transaction((tx: any) => callback(tx));
}
