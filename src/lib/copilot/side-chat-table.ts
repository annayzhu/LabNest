import { parseSpreadsheetClipboard } from "../result-dataset-paste";
import type { Reply, Values } from "./side-chat";

export type Table = { headers: string[]; rows: string[][]; sheet?: string };
export type Attachment = { file: File; sheets: Table[]; selected: number };
export const fileTypes = ".xlsx,.csv,.tsv,.txt,.md,.json,.docx,.pdf,.jpg,.jpeg,.png,.webp";
const missing = /^(?:|na|n\/a|nan|null)$/i;
const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const identifier = /(?:编号|编码|条码|货号|批号|日期|电话|手机|身份证|组别|分组|序号|邮编|样本号|住院号|门诊号|病历号|(?:样本|标本|患者|受试者|病人|病例)[ _-]?id|^(?:id|patient|sample|participant|subject|accession|mobile)$|(?:^|[ _-])(?:id|code|group|date|phone|zip|index|batch|barcode|lot|catalog)(?:[ _-]|$)|(?:subject|participant|patient|sample|record|user|well)id$)/i;

export function parseTable(input: unknown[][], sheet?: string): Table {
  const data = input.filter(row => row.some(cell => String(cell ?? "").trim()));
  if (data.length < 2) throw Error("empty");
  if (data.length > 50001 || data[0].length > 256 || data.length * data[0].length > 600000) throw Error("large");
  const headers = Array.from(data[0], cell => String(cell ?? "").trim());
  if (headers.some(h => !h || h.length > 150 || h.startsWith("__") || ["constructor", "prototype"].includes(h))
    || new Set(headers).size !== headers.length) throw Error("headers");
  const rows = data.slice(1).map(row => {
    if (row.slice(headers.length).some(v => String(v ?? "").trim())) throw Error("headers");
    return headers.map((_, index) => {
      const cell = row[index];
      return cell instanceof Date ? cell.toISOString().slice(0, 10) : String(cell ?? "").trim();
    });
  });
  return { headers, rows, sheet };
}

export async function readAttachment(file: File): Promise<Attachment> {
  const ext = /\.[^.]+$/.exec(file.name)?.[0].toLowerCase() ?? "";
  if (!fileTypes.split(",").includes(ext)) throw Error("format");
  if (!file.size) throw Error("empty");
  if (file.size > 10 * 1024 * 1024) throw Error("large");
  const sheets: Table[] = [];
  if (ext === ".xlsx") {
    const { default: readWorkbook } = await import("read-excel-file/browser");
    const workbook = await readWorkbook(file, { trim: true });
    for (const { sheet, data } of workbook) {
      // Keep the workbook index even for a cover sheet. Only physical sheet 1 can use the original import.
      try { sheets.push(parseTable(data, sheet)); }
      catch (error) {
        if (workbook.length === 1) throw error;
        // Preserve the sheet name so an invalid sheet cannot be mistaken for a different one.
        sheets.push({ sheet, headers: [], rows: [] });
      }
    }
    if (!sheets.length) throw Error("empty");
  } else if (ext === ".csv" || ext === ".tsv") {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    sheets.push(parseTable(parseSpreadsheetClipboard(text, ext === ".csv" ? "," : "\t")));
  }
  const first = sheets.findIndex(sheet => sheet.headers.length > 0);
  if (sheets.length && first === -1) throw Error("headers");
  return { file, sheets, selected: Math.max(0, first) };
}

// Strict numeric columns only. NA, N/A, NaN, null and empty cells are missing, never zero.
// The unit here is one table row. No inference about independent biological replicates.
export function describe(headers: string[], rows: string[][]) {
  return headers.flatMap((name, index) => {
    if (identifier.test(name)) return [];
    const values: number[] = [];
    let mean = 0, sumSquares = 0;
    for (const row of rows) {
      const value = row[index];
      if (missing.test(value)) continue;
      if (!numberPattern.test(value) || !Number.isFinite(Number(value)) || /^0\d+$/.test(value)) return [];
      const x = Number(value);
      values.push(x);
      const delta = x - mean;
      mean += delta / values.length;
      sumSquares += delta * (x - mean);
    }
    const n = values.length;
    if (!n || !Number.isFinite(sumSquares)) return [];
    values.sort((a, b) => a - b);
    const median = n % 2 ? values[n >> 1] : values[n / 2 - 1] / 2 + values[n / 2] / 2;
    return [{ name, n, missing: rows.length - n, mean, sd: n > 1 ? Math.sqrt(Math.max(0, sumSquares) / (n - 1)) : null,
      median, min: values[0], max: values[n - 1] }];
  });
}

export function tableContext(table: Table) {
  if (!table.headers.length) throw Error("headers");
  const round = (value: number) => Number(value.toPrecision(7));
  const summary = describe(table.headers, table.rows).map(({ name, n, missing, mean, sd, median, min, max }) => ({
    name, n, missing, mean: round(mean), sd: sd === null ? null : round(sd),
    median: round(median), min: round(min), max: round(max),
  }));
  if (JSON.stringify(summary).length > 30000) throw Error("large");
  return { headers: table.headers, count: table.rows.length, summary };
}

export function resultDraft(table: Table, filename: string, choice: Pick<Reply, "groupBy" | "measures">, zh: boolean): Values {
  const { headers, rows, sheet } = table;
  const groupIndex = choice.groupBy ? headers.indexOf(choice.groupBy) : -1;
  if (choice.groupBy && groupIndex < 0) throw Error("headers");
  const measures = describe(headers, rows).map(stat => stat.name)
    .filter(name => name !== choice.groupBy && (!choice.measures?.length || choice.measures.includes(name)));
  if (!measures.length || choice.measures?.some(name => !measures.includes(name))) throw Error("numeric");
  const groups = new Map<string, string[][]>();
  for (const row of rows) {
    const key = groupIndex < 0 ? "" : row[groupIndex];
    const label = groupIndex >= 0 && missing.test(key) ? (zh ? "（分组缺失）" : "(missing group)") : key;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(row);
  }
  if (groups.size > 40 || groups.size * measures.length > 100) throw Error("groups");
  const fmt = (value: number | null) => value === null ? (zh ? "无法估计" : "undefined") : String(Number(value.toPrecision(6)));
  const analysis: string[] = [];
  for (const [label, group] of groups) {
    const stats = describe(headers, group);
    if (groupIndex >= 0) analysis.push(zh ? `${choice.groupBy} = ${label}（${group.length} 行）` : `${choice.groupBy} = ${label} (${group.length} rows)`);
    for (const name of measures) {
      const s = stats.find(item => item.name === name);
      if (!s) { analysis.push(zh ? `${name} 全部缺失（${group.length} 行）` : `${name} · all ${group.length} values missing`); continue; }
      analysis.push(zh
        ? `${name} · 有效 ${s.n}，缺失 ${s.missing}，均值 ${fmt(s.mean)}，样本标准差 ${fmt(s.sd)}，中位数 ${fmt(s.median)}，范围 ${fmt(s.min)} 至 ${fmt(s.max)}。`
        : `${name} · n = ${s.n}, missing ${s.missing}, mean ${fmt(s.mean)}, sample SD ${fmt(s.sd)}, median ${fmt(s.median)}, range ${fmt(s.min)} to ${fmt(s.max)}.`);
    }
  }
  const ignored = headers.filter(name => name !== choice.groupBy && !measures.includes(name));
  const source = [filename, sheet].filter(Boolean).join(" · ");
  const by = choice.groupBy ? (zh ? `按「${choice.groupBy}」分组` : `Grouped by ${choice.groupBy}`) : (zh ? "全表" : "Overall");
  const omitted = ignored.length ? (zh ? `未纳入统计的列有 ${ignored.join("、")}。` : `Excluded columns include ${ignored.join(", ")}. `) : "";
  return {
    title: filename.replace(/\.[^.]+$/, "").slice(0, 120) + (zh ? " · 描述性统计" : " · Descriptive statistics"),
    summary: zh ? `${by}，共 ${rows.length} 行，汇总 ${measures.length} 个数值指标。` : `${by}, ${rows.length} rows and ${measures.length} numeric measure${measures.length === 1 ? "" : "s"}.`,
    data_media: zh ? `数据来源为 ${source}，共 ${headers.length} 列。首行为列名，全空行已排除。` : `Source file ${source}, ${headers.length} columns. First row treated as headers. Blank rows excluded.`,
    analysis: analysis.join("\n"),
    analysisMethod: zh ? "描述性统计，逐列排除缺失值，样本标准差分母为 n−1" : "Descriptive statistics, available cases per column, sample SD with n−1 denominator",
    interpretation: zh ? "统计量描述各指标的分布。每行作为一次观测，尚未区分生物学重复与技术重复。" : "The summaries describe observed distributions. Rows represent observations. Biological and technical replicates have not been distinguished.",
    quality_limitations: omitted + (zh ? "空值、NA、N/A、NaN 和 null 按缺失计。未进行假设检验。请核对单位、分组与重复类型。" : "Blank, NA, N/A, NaN and null values counted as missing. No hypothesis tests performed. Check units, grouping and replicate types."),
  };
}
