export const problems: Record<string, [string, string]> = {
  settings: ["模型设置已变化，请在 AI 设置中检查连接。", "Model settings changed. Check the connection in AI settings."],
  consent: ["请先允许使用附件并勾选本次发送。", "Enable attachments and select sharing for this message."],
  vision: ["请在 AI 设置中选择能读取图片的服务。", "Choose an image service in AI settings."],
  empty: ["未读到内容，请检查文件或换用可复制文字的版本。", "No readable content. Check the file or use a text version."],
  headers: ["请检查首行列名，不能留空、重复或超过 150 个字符。", "Check the header row for empty, duplicate or overlong names (150 characters max)."],
  large: ["请拆分文件后重试。文件最大 10 MB，原文每次最多 6 万字符。", "Split the file and try again. Limit 10 MB and 60,000 characters per message."],
  limit: ["单次最多核对 500 行，请分批导入。", "Split the table into batches of 500 rows or fewer."],
  numeric: ["请检查所选列的单位和非数值单元格。", "Check the selected columns for units and non-numeric cells."],
  groups: ["请缩小范围，最多 40 组、100 个分组指标。", "Select fewer columns or groups (40 groups and 100 summaries maximum)."],
  format: ["无法读取。请使用 XLSX、UTF-8 CSV/TSV、PDF、DOCX、TXT、MD、JSON 或 JPG、PNG、WebP。", "Use XLSX, UTF-8 CSV/TSV, PDF, DOCX, TXT, MD, JSON, JPG, PNG or WebP."],
  single: ["每次只能处理一个文件。请先移除当前文件。", "Use one file at a time. Remove the current file first."],
  target: ["页面或可填字段已改变。请在目标页面重新生成。", "This form has changed. Generate a new draft on the target page."],
  review: ["请先确认或取消当前的导入预览。", "Confirm or cancel the current preview first."],
  schema: ["模型返回了无法核对的字段。请指定目标栏目后重试。", "The reply contains invalid fields. Specify the target fields and retry."],
  input: ["请检查消息长度、附件格式和表格列名。", "Check the message length, file type and column names."],
  model: ["模型未能完成请求，请检查服务后重试。", "The model request failed. Check the service and retry."],
};
export const pages: Record<string, [string, string]> = {
  tools: ["工具", "Tools"], settings: ["设置", "Settings"], ai: ["AI 设置", "AI settings"],
  search: ["搜索", "Search"], trash: ["回收站", "Recycle bin"], sequences: ["序列", "Sequences"],
  home: ["首页", "Home"], inventory: ["库存", "Inventory"], projects: ["项目", "Projects"],
  results: ["结果", "Results"], purchases: ["采购", "Purchases"], protocols: ["实验规程", "Protocols"],
  samples: ["样本", "Samples"], entries: ["快速记录", "Entries"], experiments: ["实验", "Experiments"],
  "research-plans": ["研究方案", "Research plans"], reports: ["报告", "Reports"],
};

const hints: Record<string, [string, string]> = {
  inventory: ["把表格里的物品填入库存，供我核对", "Prepare these rows for stock registration"],
  results: ["汇总各数值列并填写结果", "Summarize the numeric columns and draft the result"],
  purchases: ["按表格整理采购记录", "Prepare purchase records from this table"],
  samples: ["将表格填入样本登记页", "Fill the sample form from this table"],
};
export function suggestion(page: string, zh: boolean) {
  return hints[page]?.[zh ? 0 : 1];
}

export const fieldNames: Record<string, [string, string]> = {
  title: ["标题", "Title"], name: ["名称", "Name"], tags: ["标签", "Tags"],
  contentMarkdown: ["正文", "Body"], description: ["说明", "Description"], purpose: ["目的", "Purpose"],
  objective: ["研究目标", "Objective"], hypothesis: ["假设", "Hypothesis"], rationale: ["依据", "Rationale"],
  design: ["研究设计", "Design"], material_methods: ["材料与方法", "Material & methods"],
  acceptance_criteria: ["验收标准", "Acceptance criteria"], constraints: ["限制与依赖", "Constraints"],
  references: ["参考资料", "References"], background: ["背景", "Background"], material: ["材料", "Material"],
  setup: ["准备与样本", "Setup & samples"], execution: ["执行记录", "Execution notes"],
  deviations: ["偏差与事件", "Deviations"], conclusion: ["小结与结论", "Conclusion"],
  observations: ["观察与媒体", "Observations"], summary: ["摘要", "Summary"], data_media: ["数据与媒体", "Data & media"],
  analysis: ["分析", "Analysis"], analysisMethod: ["分析方法", "Analysis method"],
  interpretation: ["解释", "Interpretation"], quality_limitations: ["偏差与局限", "Deviations & limitations"],
  executive_summary: ["报告摘要", "Executive summary"], research_question: ["研究问题与设计", "Research question & design"],
  methods: ["方法与执行", "Methods & execution"], results: ["结果与证据", "Results & evidence"],
  limitations_next_steps: ["局限与后续工作", "Limitations & next steps"],
};
