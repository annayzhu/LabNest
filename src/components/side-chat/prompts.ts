export type ChatPrompt = { label: string; text: string; slot?: string };
type Context = "local" | "message" | "table" | "file";

export function missingPromptSlot(prompt: ChatPrompt | undefined, input: string) {
  if (!prompt?.slot) return;
  if (input.includes(prompt.slot)) return prompt.slot;
  // Deleting the selected slot, including replacing it with whitespace, is still incomplete.
  const [before, after] = prompt.text.split(prompt.slot);
  if (input.startsWith(before) && input.endsWith(after) && !input.slice(before.length, input.length - after.length).trim()) return prompt.slot;
}

// Templates contain only authored text. Neither record details nor attachment values
// belong in the composer unless the user explicitly provides them.
export function chatPrompts(path: string, zh: boolean, context: Context, canImport = false): ChatPrompt[] {
  const page = path.split("/")[1] || "home";
  function prompt(label: string, message: string, enLabel: string, enMessage: string): ChatPrompt {
    const text = zh ? message : enMessage;
    return { label: zh ? label : enLabel, text, slot: text.match(/【[^】]+】|\[[^\]]+\]/)?.[0] };
  }

  if (context === "file") {
    const summary = prompt("提炼要点", "概括附件的主要内容，标出需要我核实的地方。", "Summarize the file", "Summarize the attachment and flag anything I should verify.");
    const question = prompt("询问附件", "根据附件回答【问题】，找不到依据时请说明。", "Ask about the file", "Answer [question] using the attachment. Flag anything it does not cover.");
    const check = prompt("核对数据", "列出附件中能辨认的数值和单位，不清楚的请标记。", "Check values", "List readable values and units in the attachment. Flag anything unclear.");
    if (page === "entries" || page === "home") {
      return [prompt("起草快速记录", "新建一条快速记录，根据附件整理标题和正文。", "Draft an entry", "Create an entry using the attachment for the title and body."), summary, question];
    }
    return [summary, check, question];
  }

  if (context === "table") {
    const stock = prompt("批量入库", "按表格生成入库草稿，供我逐行核对。", "Draft a stock import", "Prepare the items in this table for stock registration and row-by-row review.");
    const results = prompt("汇总实验结果", "用样本量、均值和标准差起草结果。", "Draft results", "Draft results with the count, mean and standard deviation for each measurement.");
    const check = prompt("检查缺失值", "根据统计摘要，哪些数值列有缺失？请列出缺失数。", "Check missing values", "Which numeric columns have missing values? Give the counts from the summaries.");
    const columns = prompt("核对列名", "检查列名，列出含义不清或需要补充单位的列。", "Review headers", "Identify ambiguous column names and any that need units.");
    if (page === "home") return [stock, results, check];
    if (page === "results" && path !== "/results/import") {
      return [results, prompt("按组汇总", "按【分组列名】汇总测量值，起草结果。", "Group results", "Use [column name] to group measurements and draft results for each group."), check];
    }
    if (canImport) {
      const rows = page === "inventory" ? stock
        : page === "purchases" ? prompt("整理采购单", "把表格整理成采购记录，供我逐行核对。", "Draft purchases", "Prepare purchase records from this table for row-by-row review.")
        : page === "samples" ? prompt("登记样本", "把表格填入样本登记页，保留原始编号。", "Register samples", "Prepare these rows for sample registration. Preserve the original IDs.")
        : prompt("预览导入", "按表头匹配当前模块的字段，生成导入预览。", "Preview import", "Match the headers to fields in this module and prepare an import preview.");
      return [rows, columns, check];
    }
    return [columns, check, prompt("解读表格", "根据列名和统计摘要，这张表能回答【问题】吗？", "Explore the table", "Can the headers and summaries answer [question]?")];
  }

  const today = prompt("记录今天的实验", "新增一条今天的快速记录，内容是【实验内容】", "Log today's work", "Create an entry for today: [what I did]");
  const demo = prompt("记录设备演示", "新建今天的实验记录，主题是【设备名称】演示", "Log a device demo", "Create an entry for today: demonstration of [device name]");
  const todo = prompt("记下待办", "新增今天的快速记录，待办事项为【下一步安排】", "Note a follow-up", "Create an entry for today: follow up on [next step]");
  if (context === "local") {
    // The local fallback can only copy the user's words into a new entry.
    if (page === "inventory" || page === "purchases") {
      return [prompt("记录到货情况", "新增今天的快速记录，收到【物品和数量】", "Note deliveries", "Create an entry for today: received [items and quantities]"), today, todo];
    }
    if (page === "results" || page === "samples") {
      return [prompt("记下观察", "新增今天的快速记录，观察到【现象】", "Note an observation", "Create an entry for today: observed [finding]"), today, todo];
    }
    return [today, demo, todo];
  }

  const organize = prompt("整理零散笔记", "把【笔记原文】整理成已完成、观察到的现象和待办。", "Organize notes", "Organize [notes] into work completed, observations and next steps.");
  const project = prompt("起草项目简介", "根据【项目目标和范围】起草项目名称和简介。", "Draft a project", "Draft a project name and description from [goals and scope].");
  const stock = prompt("新增库存", "将【物品名称、数量和单位】填入入库草稿。", "Add stock", "Draft a stock record for [item, quantity and unit].");
  switch (page) {
    case "home": return [today, stock, project];
    case "entries": return [today, demo, organize];
    case "inventory": return [stock,
      prompt("准备入库表格", "批量入库的表格需要哪些列？给我一行示例表头。", "Prepare a stock sheet", "Which columns should a stock sheet include? Show a sample header row."),
      prompt("核对物品信息", "核对【物品信息】，列出入库前还需确认的内容。", "Check item details", "Review [item details] and list what to confirm before registration.")];
    case "purchases": return [
      prompt("起草采购记录", "根据【物品、数量和单位】起草采购记录。", "Draft a purchase", "Draft a purchase record using [item, quantity and unit]."),
      prompt("比较报价", "把【各家报价】按规格、单价和交货期整理，注明缺项。", "Compare quotes", "Compare [quotes] by specification, price and lead time. Mark missing details."), today];
    case "results": return [
      prompt("起草结果摘要", "根据【观察和数据】起草结果摘要，保留原始数值和单位。", "Draft a result summary", "Draft a result summary from [observations and data]. Preserve values and units."),
      prompt("检查结论", "对照【数据和结论】，指出哪些说法缺少依据。", "Check conclusions", "Review [data and conclusions] and flag unsupported statements."), today];
    case "samples": return [
      prompt("准备登记表", "样本登记表需要哪些列？给我一行示例表头。", "Prepare a sample sheet", "Which columns belong in a sample sheet? Show a sample header row."),
      prompt("核对编号", "检查【样本编号列表】中重复或格式不一致的编号。", "Check sample IDs", "Check [sample IDs] for duplicates and inconsistent formats."), today];
    case "projects": return [project,
      prompt("拆分里程碑", "把【项目目标】拆成可核对的里程碑和交付物。", "Plan milestones", "Break [project goals] into milestones and deliverables."), today];
    case "research-plans": return [
      prompt("梳理研究问题", "根据【研究设想】起草研究目标与待验证的假设。", "Frame a question", "Draft objectives and a testable hypothesis from [research idea]."),
      prompt("检查研究设计", "检查【研究设计】中可能的偏倚和混杂因素。", "Review study design", "Identify potential biases and confounders in [study design]."), today];
    case "experiments": return [
      prompt("整理实验记录", "按目的、实际观察和偏差整理【实验笔记】，未知项留空。", "Organize an experiment", "Organize [lab notes] by purpose, observations and deviations. Leave unknowns blank."), organize, today];
    case "protocols": return [
      prompt("整理规程简介", "根据【规程原文】起草标题、用途和适用范围。", "Describe a protocol", "Draft a title, purpose and scope from [protocol text]."), organize, today];
    case "reports": return [
      prompt("拟定报告标题", "根据【报告主题和主要发现】拟定报告标题和标签。", "Title a report", "Suggest a report title and tags from [topic and findings]."),
      prompt("起草报告摘要", "把【报告内容】精简为摘要，区分结果与推测。", "Draft an abstract", "Summarize [report text], separating findings from speculation."), today];
    default: return [today, organize, prompt("解释术语", "用通俗的话解释【术语】，举一个简单的例子。", "Explain a term", "Explain [term] in plain language with a short example.")];
  }
}
