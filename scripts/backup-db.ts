import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_RETENTION_DAYS,
  backupDatabase,
  restoreDatabase,
  verifyBackup,
} from "../apps/web/src/lib/server/backup.js";

interface CliArgs {
  help: boolean;
  sourcePath: string;
  backupDir: string;
  offsiteDir?: string;
  retentionDays: number;
  verifyPath?: string;
  restorePath?: string;
  targetPath?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    help: false,
    sourcePath: process.env.DATABASE_URL ?? "./data/deviation.db",
    backupDir: process.env.BACKUP_DIR ?? "./data/backups",
    offsiteDir: process.env.BACKUP_OFFSITE_DIR || undefined,
    retentionDays: Number.parseInt(
      process.env.BACKUP_RETENTION_DAYS ?? String(DEFAULT_RETENTION_DAYS),
      10,
    ),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--source" && argv[i + 1]) {
      args.sourcePath = argv[++i] ?? args.sourcePath;
    } else if (token === "--dir" && argv[i + 1]) {
      args.backupDir = argv[++i] ?? args.backupDir;
    } else if (token === "--offsite-dir" && argv[i + 1]) {
      args.offsiteDir = argv[++i];
    } else if (token === "--retention-days" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i] ?? "", 10);
      if (Number.isNaN(parsed) || parsed < 1) {
        throw new Error("--retention-days must be a positive integer");
      }
      args.retentionDays = parsed;
    } else if (token === "--verify" && argv[i + 1]) {
      args.verifyPath = argv[++i];
    } else if (token === "--restore" && argv[i + 1]) {
      args.restorePath = argv[++i];
    } else if (token === "--target" && argv[i + 1]) {
      args.targetPath = argv[++i];
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

function printHelp(): void {
  console.log(
    [
      "Usage: tsx scripts/backup-db.ts [options]",
      "",
      "Options:",
      "  --source <path>           Source SQLite DB path (default: $DATABASE_URL or ./data/deviation.db)",
      "  --dir <path>              Backup directory (default: $BACKUP_DIR or ./data/backups)",
      "  --offsite-dir <path>      Optional off-site EU backup directory",
      "  --retention-days <days>   Days to retain backups (default: 30)",
      "  --verify <backup-path>    Verify an existing backup file",
      "  --restore <backup-path>   Restore a backup file to --target <path>",
      "  --target <db-path>        Target SQLite path for --restore",
      "  -h, --help                Show this help",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  if (args.verifyPath) {
    const check = verifyBackup(args.verifyPath);
    console.log(JSON.stringify(check, null, 2));
    if (!check.ok) {
      process.exitCode = 1;
    }
    return;
  }

  if (args.restorePath) {
    const target = args.targetPath ?? args.sourcePath;
    const result = await restoreDatabase(args.restorePath, target);
    console.log(
      `Restored ${args.restorePath} -> ${result.targetPath} (integrity: ${result.verification.integrityCheck}, tables: ${result.verification.tables.length})`,
    );
    return;
  }

  const result = await backupDatabase({
    sourcePath: args.sourcePath,
    backupDir: args.backupDir,
    offsiteDir: args.offsiteDir,
    retentionDays: args.retentionDays,
  });

  const verification = verifyBackup(result.backupPath);
  if (!verification.ok) {
    throw new Error(`Newly created backup failed verification: ${verification.integrityCheck}`);
  }

  console.log(
    `Backup created: ${result.backupPath} (${result.bytes} bytes, pruned: ${result.prunedFiles.length}${result.offsitePath ? `, offsite: ${result.offsitePath}` : ""})`,
  );
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
