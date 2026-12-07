import AdmZip from "adm-zip";
import ExcelJS from "exceljs";
import { pathToFileURL } from "node:url";

const resourceUrl = "https://www.statistiques.developpement-durable.gouv.fr/media/8938/download?inline=";
const referenceYear = 2025;
const publishedAt = "2026-01-20";

export async function readRpls() {
  const response = await fetch(resourceUrl, { signal: AbortSignal.timeout(5 * 60_000) });
  if (!response.ok) throw new Error(`National RPLS workbook failed: HTTP ${response.status}`);
  const archive = new AdmZip(Buffer.from(await response.arrayBuffer()));
  const entry = archive.getEntry("statistiques_sdes_resultats_rpls_2025_secret_donnees.xlsx");
  if (!entry) throw new Error("National RPLS archive is missing the 2025 workbook");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(entry.getData() as any);
  const configurations = [
    { sheet: "REGION", codeHeader: "REG" },
    { sheet: "DEPARTEMENT", codeHeader: "DEP" },
    { sheet: "COMMUNE", codeHeader: "DEPCOM_ARM" },
  ];
  const rows: { code: string; density: number; stock: number | null }[] = [];
  let rowsRead = 0;
  const numberValue = (value: unknown) => {
    if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
    const number = Number(typeof value === "string" ? value.trim().replace(",", ".") : value);
    return Number.isFinite(number) ? number : null;
  };
  for (const configuration of configurations) {
    const sheet = workbook.getWorksheet(configuration.sheet);
    if (!sheet) throw new Error(`RPLS workbook is missing ${configuration.sheet}`);
    const headers = sheet.getRow(6).values as any[];
    const codeColumn = headers.findIndex(value => String(value ?? "") === configuration.codeHeader);
    const densityColumn = headers.findIndex(value => String(value ?? "") === "densite");
    const stockColumn = headers.findIndex(value => String(value ?? "") === "nb_ls");
    if (codeColumn < 1 || densityColumn < 1) throw new Error(`RPLS ${configuration.sheet} schema changed`);
    for (let index = 7; index <= sheet.rowCount; index++) {
      rowsRead++;
      const values = sheet.getRow(index).values as any[];
      const rawCode = String(values[codeColumn] ?? "").trim();
      const density = numberValue(values[densityColumn]);
      const stock = numberValue(values[stockColumn]);
      if (!rawCode || density === null) continue;
      const code = configuration.sheet === "REGION" ? `R${rawCode}` : rawCode;
      rows.push({ code, density, stock });
    }
  }
  if (!rows.length) throw new Error("No usable RPLS 2025 indicators");
  return { rows, rowsRead };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { OFFICIAL_SOURCES, runIngestion } = await import("../../lib/data-platform.js");
  const { indicatorRow, publishIndicators } = await import("../../lib/territorial-source.js");
  const source = OFFICIAL_SOURCES.find(item => item.slug === "sdes-rpls")!;
  await runIngestion({ domain: "territories", jobName: "sync-rpls", source }, async ({ sourceId, dryRun }) => {
    const { rows, rowsRead } = await readRpls();
    const indicators = rows.map(({ code, density, stock }) => indicatorRow({
      territoryCode: code,
      indicatorCode: "housing_social_share",
      domain: "housing",
      value: density,
      unit: "% primary residences",
      year: referenceYear,
      sourceId: sourceId!,
      sourceUrl: resourceUrl,
      sourceUpdatedAt: `${publishedAt}T00:00:00Z`,
      components: { socialHousingStock: stock, field: "RPLS decree scope", publishedAt },
      methodology: "sdes-rpls-density-v1",
    }));
    const rowsWritten = await publishIndicators(indicators, dryRun);
    console.log(`${dryRun ? "Validated" : "Published"} ${indicators.length} RPLS ${referenceYear} social-housing indicators.`);
    return { result: undefined, rowsRead, rowsWritten, details: { referenceYear } };
  });
}
