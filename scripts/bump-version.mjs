import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const pkgPath = path.join(rootDir, "package.json");
const lockPath = path.join(rootDir, "package-lock.json");
const tauriConfPath = path.join(rootDir, "src-tauri", "tauri.conf.json");
const cargoTomlPath = path.join(rootDir, "src-tauri", "Cargo.toml");
const changelogPath = path.join(rootDir, "CHANGELOG.md");

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

function parseVersion(ver) {
  const match = SEMVER_RE.exec(ver.trim());
  if (!match) {
    throw new Error(`Versão SemVer inválida: "${ver}". Use o formato X.Y.Z (ex: 0.2.0 ou 1.0.0-beta.1).`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? "",
  };
}

function computeNextVersion(current, target) {
  const parsed = parseVersion(current);
  switch (target) {
    case "patch":
      return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
    case "minor":
      return `${parsed.major}.${parsed.minor + 1}.0`;
    case "major":
      return `${parsed.major + 1}.0.0`;
    default:
      parseVersion(target);
      return target.trim();
  }
}

function updateJsonVersion(filePath, nextVersion, isPackageLock = false) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, "utf8");
  const data = JSON.parse(raw);
  data.version = nextVersion;
  if (isPackageLock && data.packages && data.packages[""]) {
    data.packages[""].version = nextVersion;
  }
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function updateCargoTomlVersion(filePath, nextVersion) {
  const raw = fs.readFileSync(filePath, "utf8");
  const updated = raw.replace(
    /(\[package\][\s\S]*?^version\s*=\s*")[^"]+(")/m,
    `$1${nextVersion}$2`
  );
  if (updated === raw) {
    throw new Error("Não foi possível localizar o campo version em [package] no Cargo.toml.");
  }
  fs.writeFileSync(filePath, updated, "utf8");
}

function updateChangelog(filePath, nextVersion) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, "utf8");
  const header = `## [${nextVersion}]`;
  if (raw.includes(header)) return;

  const today = new Date().toISOString().slice(0, 10);
  const newSection = `## [${nextVersion}] - ${today}\n\n### Changed\n- Version bump to v${nextVersion}.\n\n`;

  const unreleasedMarker = raw.includes("## [Unreleased]")
    ? "## [Unreleased]"
    : "## [Não lançado]";
  if (raw.includes(unreleasedMarker)) {
    const idx = raw.indexOf("\n## [", raw.indexOf(unreleasedMarker) + unreleasedMarker.length);
    if (idx !== -1) {
      const updated = raw.slice(0, idx + 1) + "\n" + newSection + raw.slice(idx + 1);
      fs.writeFileSync(filePath, updated, "utf8");
      return;
    }
  }
  fs.writeFileSync(filePath, raw + "\n" + newSection, "utf8");
}

const args = process.argv.slice(2);
const shouldTag = args.includes("--tag");
const positional = args.filter((a) => !a.startsWith("--"));
const target = positional[0];

if (!target) {
  console.error("Uso: node scripts/bump-version.mjs <patch|minor|major|X.Y.Z> [--tag]");
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const currentVersion = pkg.version;
const nextVersion = computeNextVersion(currentVersion, target);

if (nextVersion === currentVersion) {
  console.log(`A aplicação já está na versão v${currentVersion}.`);
  process.exit(0);
}

updateJsonVersion(pkgPath, nextVersion);
updateJsonVersion(lockPath, nextVersion, true);
updateJsonVersion(tauriConfPath, nextVersion);
updateCargoTomlVersion(cargoTomlPath, nextVersion);
updateChangelog(changelogPath, nextVersion);

console.log(`Lokal atualizado: v${currentVersion} -> v${nextVersion}`);
console.log("Arquivos sincronizados:");
console.log("  - package.json");
console.log("  - package-lock.json");
console.log("  - src-tauri/tauri.conf.json");
console.log("  - src-tauri/Cargo.toml");
console.log("  - CHANGELOG.md");

if (shouldTag) {
  try {
    execSync(
      "git add package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml CHANGELOG.md",
      { cwd: rootDir, stdio: "inherit" }
    );
    execSync(`git commit -m "chore(release): v${nextVersion}"`, {
      cwd: rootDir,
      stdio: "inherit",
    });
    execSync(`git tag -a "v${nextVersion}" -m "Lokal v${nextVersion}"`, {
      cwd: rootDir,
      stdio: "inherit",
    });
    console.log(`Commit e tag Git v${nextVersion} criados com sucesso.`);
  } catch (err) {
    console.error("Versão atualizada nos arquivos, mas falhou ao criar commit/tag Git:", err.message);
    process.exit(1);
  }
}
