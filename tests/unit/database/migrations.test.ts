import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  closeDatabase,
  createDatabase,
  getDatabase,
} from "../../../database/client";
import { profiles } from "../../../database/schema";

const temporaryDirectories: string[] = [];

function createTemporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "veyra-migrations-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("database migrations", () => {
  it("applies the complete migration sequence once on a fresh database", () => {
    const directory = createTemporaryDirectory();
    const databasePath = join(directory, "fresh.db");
    const handle = createDatabase({ filename: databasePath });

    try {
      const migrations = handle.sqlite
        .prepare(
          "SELECT migration_id FROM veyra_schema_migrations ORDER BY migration_id",
        )
        .all()
        .map((row: { migration_id: string }) => row.migration_id);

      expect(migrations).toEqual([
        "0000_initial.sql",
        "0001_memory.sql",
        "0002_candidate_evidence.sql",
        "0003_memory_fts5.sql",
        "0004_provider_credentials.sql",
        "0005_provider_settings.sql",
        "0006_candidate_profiles.sql",
        "0007_memory_candidate_scope.sql",
      ]);
      expect(
        handle.sqlite
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('profiles', 'documents', 'memories', 'context_vectors', 'candidate_evidence', 'provider_credentials', 'provider_settings', 'candidate_profiles', 'candidate_records') ORDER BY name",
          )
          .all()
          .map((row: { name: string }) => row.name),
      ).toEqual([
        "candidate_evidence",
        "candidate_profiles",
        "candidate_records",
        "context_vectors",
        "documents",
        "memories",
        "profiles",
        "provider_credentials",
        "provider_settings",
      ]);

      expect(handle.sqlite.pragma("foreign_key_check")).toEqual([]);
      expect(() =>
        handle.sqlite
          .prepare(
            `INSERT INTO documents
              (id, profile_id, name, original_name, storage_path, created_at, updated_at)
             VALUES ('orphan', 'missing-profile', 'x', 'x', 'x', 'now', 'now')`,
          )
          .run(),
      ).toThrow(/FOREIGN KEY/);
    } finally {
      handle.close();
    }

    const reopened = createDatabase({ filename: databasePath });
    try {
      expect(
        reopened.sqlite
          .prepare("SELECT COUNT(*) AS count FROM veyra_schema_migrations")
          .get().count,
      ).toBe(8);
      expect(reopened.sqlite.pragma("foreign_key_check")).toEqual([]);
    } finally {
      reopened.close();
    }
  });

  it("initializes a clean database using the packaged migration assets", () => {
    const directory = createTemporaryDirectory();
    const sourceMigrations = join(process.cwd(), "database", "migrations");
    const packagedMigrations = join(
      directory,
      "dist-electron",
      "database",
      "migrations",
    );
    const databasePath = join(directory, "packaged.db");

    cpSync(sourceMigrations, join(directory, "database", "migrations"), {
      recursive: true,
    });
    execFileSync(
      process.execPath,
      [
        join(process.cwd(), "scripts", "copy-database-migrations.js"),
        directory,
      ],
      { cwd: process.cwd(), stdio: "pipe" },
    );

    const packagedMainDirectory = join(
      directory,
      "dist-electron",
      "desktop",
      "main",
    );
    mkdirSync(packagedMainDirectory, { recursive: true });
    writeFileSync(join(packagedMainDirectory, "index.js"), "", "utf8");
    execFileSync(
      process.execPath,
      [
        join(process.cwd(), "scripts", "prepare-electron-runtime.js"),
        directory,
      ],
      { cwd: process.cwd(), stdio: "pipe" },
    );

    expect(
      JSON.parse(
        readFileSync(join(directory, "dist-electron", "package.json"), "utf8"),
      ),
    ).toEqual({ type: "commonjs" });
    expect(
      readFileSync(
        join(packagedMainDirectory, "index.cjs"),
        "utf8",
      ),
    ).toBe('require("./index.js");\n');

    const handle = createDatabase({
      filename: databasePath,
      migrationsFolder: packagedMigrations,
    });

    try {
      expect(
        handle.sqlite
          .prepare("SELECT COUNT(*) AS count FROM veyra_schema_migrations")
          .get().count,
      ).toBe(8);
      expect(handle.sqlite.pragma("foreign_key_check")).toEqual([]);
      expect(
        handle.sqlite
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'candidate_records'",
          )
          .get(),
      ).toBeDefined();
    } finally {
      handle.close();
    }
  });

  it("preserves an existing database while registering legacy migrations", () => {
    const directory = createTemporaryDirectory();
    const databasePath = join(directory, "legacy.db");
    const migrationsFolder = join(process.cwd(), "database", "migrations");
    const legacy = new Database(databasePath);
    legacy.pragma("foreign_keys = ON");
    legacy.exec(
      readFileSync(join(migrationsFolder, "0000_initial.sql"), "utf8"),
    );
    legacy
      .prepare(
        `INSERT INTO profiles
          (id, display_name, preferences, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run("existing-profile", "Existing profile", "{}", "2026-01-01", "2026-01-01");
    legacy.close();

    const upgraded = createDatabase({
      filename: databasePath,
      migrationsFolder,
    });

    try {
      const saved = upgraded.db
        .select()
        .from(profiles)
        .where(eq(profiles.id, "existing-profile"))
        .get();
      expect(saved?.displayName).toBe("Existing profile");
      expect(
        upgraded.sqlite
          .prepare("SELECT COUNT(*) AS count FROM veyra_schema_migrations")
          .get().count,
      ).toBe(8);
      expect(upgraded.sqlite.pragma("foreign_key_check")).toEqual([]);
    } finally {
      upgraded.close();
    }
  }, 120_000);

  it("rolls back a failed migration without recording it as applied", () => {
    const directory = createTemporaryDirectory();
    const migrationsFolder = join(directory, "migrations");
    const databasePath = join(directory, "failed.db");
    mkdirSync(migrationsFolder);
    writeFileSync(
      join(migrationsFolder, "0001_failure.sql"),
      "CREATE TABLE should_rollback (id TEXT PRIMARY KEY); INVALID SQL;",
    );

    expect(() =>
      createDatabase({ filename: databasePath, migrationsFolder }),
    ).toThrow(/0001_failure\.sql.*rolled back/);

    const sqlite = new Database(databasePath);
    try {
      expect(
        sqlite
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'should_rollback'",
          )
          .get(),
      ).toBeUndefined();
      expect(
        sqlite
          .prepare("SELECT COUNT(*) AS count FROM veyra_schema_migrations")
          .get().count,
      ).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  it("re-baselines an applied migration that only differs by line endings", () => {
    const directory = createTemporaryDirectory();
    const migrationsFolder = join(directory, "migrations");
    const databasePath = join(directory, "line-endings.db");
    mkdirSync(migrationsFolder);

    const names = [
      "0000_initial.sql",
      "0001_memory.sql",
      "0002_candidate_evidence.sql",
      "0003_memory_fts5.sql",
      "0004_provider_credentials.sql",
      "0005_provider_settings.sql",
      "0006_candidate_profiles.sql",
      "0007_memory_candidate_scope.sql",
    ];
    for (const name of names) {
      copyFileSync(
        join(process.cwd(), "database", "migrations", name),
        join(migrationsFolder, name),
      );
    }

    const memoryPath = join(migrationsFolder, "0001_memory.sql");
    const lf = readFileSync(memoryPath, "utf8").replace(/\r\n/g, "\n");
    writeFileSync(memoryPath, lf, "utf8");

    const initial = createDatabase({ filename: databasePath, migrationsFolder });
    initial.close();

    // Older builds hashed the raw file bytes. A profile created from a CRLF
    // checkout therefore stored a checksum that differs only by line endings.
    const legacyChecksum = createHash("sha256")
      .update(lf.replace(/\n/g, "\r\n"), "utf8")
      .digest("hex");
    const normalizedChecksum = createHash("sha256")
      .update(lf, "utf8")
      .digest("hex");
    expect(legacyChecksum).not.toBe(normalizedChecksum);

    const seeded = new Database(databasePath);
    try {
      seeded
        .prepare(
          "UPDATE veyra_schema_migrations SET checksum = ? WHERE migration_id = '0001_memory.sql'",
        )
        .run(legacyChecksum);
    } finally {
      seeded.close();
    }

    const reopened = createDatabase({ filename: databasePath, migrationsFolder });
    try {
      expect(
        reopened.sqlite
          .prepare(
            "SELECT checksum FROM veyra_schema_migrations WHERE migration_id = '0001_memory.sql'",
          )
          .get().checksum,
      ).toBe(normalizedChecksum);
      expect(reopened.sqlite.pragma("foreign_key_check")).toEqual([]);
    } finally {
      reopened.close();
    }
  });

  it("honours explicit paths when the database singleton is first created", () => {
    const directory = createTemporaryDirectory();
    const databasePath = join(directory, "singleton.db");

    closeDatabase();
    try {
      const handle = getDatabase({
        filename: databasePath,
        migrationsFolder: join(process.cwd(), "database", "migrations"),
      });

      expect(existsSync(databasePath)).toBe(true);
      expect(
        handle.sqlite
          .prepare("SELECT COUNT(*) AS count FROM veyra_schema_migrations")
          .get().count,
      ).toBe(8);
    } finally {
      closeDatabase();
    }
  });

  it("refuses to rerun an applied migration whose contents changed", () => {
    const directory = createTemporaryDirectory();
    const migrationsFolder = join(directory, "migrations");
    const databasePath = join(directory, "changed.db");
    mkdirSync(migrationsFolder);
    copyFileSync(
      join(process.cwd(), "database", "migrations", "0000_initial.sql"),
      join(migrationsFolder, "0000_initial.sql"),
    );
    copyFileSync(
      join(process.cwd(), "database", "migrations", "0001_memory.sql"),
      join(migrationsFolder, "0001_memory.sql"),
    );
    copyFileSync(
      join(process.cwd(), "database", "migrations", "0002_candidate_evidence.sql"),
      join(migrationsFolder, "0002_candidate_evidence.sql"),
    );
    copyFileSync(
      join(process.cwd(), "database", "migrations", "0003_memory_fts5.sql"),
      join(migrationsFolder, "0003_memory_fts5.sql"),
    );
    copyFileSync(
      join(process.cwd(), "database", "migrations", "0004_provider_credentials.sql"),
      join(migrationsFolder, "0004_provider_credentials.sql"),
    );
    copyFileSync(
      join(process.cwd(), "database", "migrations", "0005_provider_settings.sql"),
      join(migrationsFolder, "0005_provider_settings.sql"),
    );
    copyFileSync(
      join(process.cwd(), "database", "migrations", "0006_candidate_profiles.sql"),
      join(migrationsFolder, "0006_candidate_profiles.sql"),
    );
    copyFileSync(
      join(process.cwd(), "database", "migrations", "0007_memory_candidate_scope.sql"),
      join(migrationsFolder, "0007_memory_candidate_scope.sql"),
    );
    const migrationPath = join(migrationsFolder, "0008_example.sql");
    writeFileSync(migrationPath, "CREATE TABLE example (id TEXT PRIMARY KEY);");

    const initial = createDatabase({ filename: databasePath, migrationsFolder });
    initial.close();

    writeFileSync(
      migrationPath,
      "CREATE TABLE example (id TEXT PRIMARY KEY, value TEXT);",
    );

    expect(() =>
      createDatabase({ filename: databasePath, migrationsFolder }),
    ).toThrow(/has changed; refusing to rerun it/);

    const sqlite = new Database(databasePath);
    try {
      expect(
        sqlite
          .prepare("PRAGMA table_info(example)")
          .all()
          .map((column: { name: string }) => column.name),
      ).toEqual(["id"]);
    } finally {
      sqlite.close();
    }
  });

  it("creates a verified pre-migration backup only when upgrading an existing database", () => {
    const directory = createTemporaryDirectory();
    const databasePath = join(directory, "existing.db");
    const migrationsFolder = join(directory, "migrations");
    cpSync(join(process.cwd(), "database", "migrations"), migrationsFolder, {
      recursive: true,
    });

    const initial = createDatabase({
      filename: databasePath,
      migrationsFolder,
    });
    initial.close();
    expect(
      readdirSync(directory).filter((file) => file.includes(".pre-migration-")),
    ).toHaveLength(0);

    writeFileSync(
      join(migrationsFolder, "0008_backup_probe.sql"),
      "CREATE TABLE backup_probe (id TEXT PRIMARY KEY);",
    );

    const upgraded = createDatabase({
      filename: databasePath,
      migrationsFolder,
    });
    upgraded.close();

    const backups = readdirSync(directory).filter(
      (file) =>
        file.startsWith("existing.pre-migration-") && file.endsWith(".db"),
    );
    expect(backups).toHaveLength(1);

    const backup = new Database(join(directory, backups[0]), {
      readonly: true,
    });
    try {
      expect(backup.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(
        backup
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'backup_probe'",
          )
          .get(),
      ).toBeUndefined();
      expect(
        backup
          .prepare("SELECT COUNT(*) AS count FROM veyra_schema_migrations")
          .get().count,
      ).toBe(8);
    } finally {
      backup.close();
    }

    const live = new Database(databasePath, { readonly: true });
    try {
      expect(
        live
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'backup_probe'",
          )
          .get(),
      ).toBeDefined();
    } finally {
      live.close();
    }
  });

  it("does not create a backup when there are no pending migrations", () => {
    const directory = createTemporaryDirectory();
    const databasePath = join(directory, "up-to-date.db");
    const migrationsFolder = join(process.cwd(), "database", "migrations");

    const first = createDatabase({
      filename: databasePath,
      migrationsFolder,
    });
    first.close();
    const second = createDatabase({
      filename: databasePath,
      migrationsFolder,
    });
    second.close();

    expect(
      readdirSync(directory).filter((file) => file.includes(".pre-migration-")),
    ).toHaveLength(0);
  });

  it("leaves a corrupt database file untouched and reports it clearly", () => {
    const directory = createTemporaryDirectory();
    const databasePath = join(directory, "corrupt.db");
    const garbage = Buffer.from("this is definitely not a sqlite database file");
    writeFileSync(databasePath, garbage);

    expect(() => createDatabase({ filename: databasePath })).toThrow(
      /left untouched/i,
    );
    expect(readFileSync(databasePath)).toEqual(garbage);
  });
});
