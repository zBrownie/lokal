import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const pkgPath = path.join(rootDir, "package.json");
const changelogPath = path.join(rootDir, "CHANGELOG.md");

const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const version = (process.argv[2] || pkg.version).replace(/^v/, "").trim();

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractSection(markdown, headingLabel) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const startRe = new RegExp(`^##\\s+\\[${escapeRegExp(headingLabel)}\\](?:\\s*-.*)?\\s*$`, "i");
  const nextSectionRe = /^##\s+\[/;

  let capturing = false;
  const collected = [];

  for (const line of lines) {
    if (!capturing) {
      if (startRe.test(line.trim())) {
        capturing = true;
      }
      continue;
    }
    if (nextSectionRe.test(line.trim())) {
      break;
    }
    collected.push(line);
  }

  return collected.join("\n").trim();
}

let notes = "";
if (fs.existsSync(changelogPath)) {
  const raw = fs.readFileSync(changelogPath, "utf8");
  notes = extractSection(raw, version);
  if (!notes) {
    notes = extractSection(raw, "Não lançado");
  }
}

if (!notes) {
  notes = `Atualização da versão **v${version}** do **Lokal**.`;
}

const fullBody = [
  `## Lokal v${version}`,
  "",
  notes,
  "",
  "---",
  "",
  "### Instalação (Windows 64-bit)",
  `1. Baixe o instalador \`Lokal_${version}_x64-setup.exe\` nos arquivos abaixo.`,
  "2. Execute o instalador e siga as instruções na tela (o WebView2 será verificado automaticamente).",
  "3. *(Opcional)* Confira a integridade do arquivo usando `SHA256SUMS.txt`.",
  "",
].join("\n");

process.stdout.write(fullBody);
