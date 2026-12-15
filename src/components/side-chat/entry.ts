import { format } from "date-fns";
import type { Reply } from "@/lib/copilot/side-chat";

// Match only direct requests to create a note. Never use history, file text or a
// mention of an experiment inside the note to decide which record to edit.
const zhCommand = /^(?:(?:今天|今日)\s*)?(?:请\s*)?(?:我想要?|我要|麻烦你?|能否)?\s*(?:帮我|给我|为我)?\s*(?:添加|新增|新建|创建|加|写|记下?)\s*(?:一?[个条份篇])?\s*(?:(?:今天|今日)\s*的?)?\s*(?:新(?:的)?)?\s*(?:entry(?![a-z])|快速记录|实验记录|实验日志|实验笔记|记录)/i;
const enCommand = /^(?:please\s+)?(?:add|create|write|draft|start)\s+(?:me\s+)?(?:(?:an?|new|today['’]s)\s+)*(?:entry|lab (?:note|entry)|journal entry)\b(?:\s+for today\b)?/i;

export function entryRequest(message: string) {
  const text = message.trim();
  const prefix = zhCommand.exec(text)?.[0] ?? enCommand.exec(text)?.[0];
  if (!prefix || /[?？]|(?:吗|么)[。！!]*$/.test(text)) return;
  const rest = text.slice(prefix.length);
  if (/^\s*(?:是什么|怎么|如何|的时候|时为什么|需要什么|有什么)/.test(rest)) return;
  // A leading minus sign may be a temperature or a measurement.
  const body = rest.replace(/^[\s，,。:：]+/, "")
    .replace(/^(?:内容(?:为|是)|主题(?:为|是)|是(?=做)|about\b|for\b)[\s:：]*/i, "").trim();
  return { body };
}

// Resolve the calendar day in the browser when Send is pressed, even if the
// model responds after midnight. Leave ambiguous times for manual review.
export function entryDate(message: string, now = new Date()) {
  if (!/(?:今天|今日|\btoday\b)/i.test(message) ||
    /昨天|昨日|明天|明日|前天|不要.{0,4}日期|不是今|别填|yesterday|tomorrow|not today|\d{4}[-/年]\d{1,2}|\d{1,2}月\d{1,2}/i.test(message)) return;
  return format(now, "yyyy-MM-dd");
}

// An explicit short note can still become a verbatim local draft if the model
// is offline or its reply cannot be validated. Never salvage rejected fields.
export function localEntry(body: string, zh: boolean): Reply {
  const title = body.split(/\r?\n/, 1)[0].replace(/^做\s*(?=.+(?:实验|测试|演示))/, "");
  return {
    action: "form",
    answer: zh ? "已按你的原话整理成快速记录草稿，请核对后保存。" : "Drafted a new entry from your own words. Review it before saving.",
    fields: { title: title.length <= 160 ? title : title.slice(0, 156) + "…", contentMarkdown: body },
  };
}
