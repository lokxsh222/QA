import ExcelJS from "exceljs";

export type UsqaJiraStoryRow = {
  storyId: string;
  epicId: string;
  epicTitle: string;
  title: string;
  asA: string;
  iWant: string;
  soThat: string;
  /** One entry per acceptance criterion (row-per-AC Excel). */
  acList: string[];
  usDescription: string;
};

export type UsqaAcPair = { acId: string; acText: string };

/** Split a raw AC line into ID + criteria text when they differ (e.g. "AC-01: Given …"). */
export function parseAcIdAndText(raw: string): UsqaAcPair {
  const trimmed = raw.replace(/\r\n/g, "\n").trim();
  if (!trimmed) return { acId: "", acText: "" };

  const jiraKeyMatch = trimmed.match(/^([A-Z][A-Z0-9]+-\d+)\s*:\s*([\s\S]+)$/);
  if (jiraKeyMatch) {
    return { acId: jiraKeyMatch[1], acText: jiraKeyMatch[2].trim() };
  }

  const acPrefixMatch = trimmed.match(/^(AC[-\s]?\d+)\s*[:.\-)]\s*([\s\S]+)$/i);
  if (acPrefixMatch) {
    const normalizedId = acPrefixMatch[1]
      .replace(/\s+/g, "-")
      .toUpperCase()
      .replace(/^AC(\d)/, "AC-$1");
    return { acId: normalizedId, acText: acPrefixMatch[2].trim() };
  }

  const numberedMatch = trimmed.match(/^(\d+)[\.\)]\s+([\s\S]+)$/);
  if (numberedMatch) {
    return {
      acId: `AC-${numberedMatch[1].padStart(2, "0")}`,
      acText: numberedMatch[2].trim(),
    };
  }

  return { acId: "", acText: trimmed };
}

/** When ID and text are the same, keep ID only in the AC ID column (not duplicated). */
export function normalizeUsqaAcPair(pair: UsqaAcPair): UsqaAcPair {
  const acId = pair.acId.trim();
  let acText = pair.acText.trim();

  if (acId && acText && acId === acText) {
    return { acId, acText: "" };
  }

  if (acId && acText && acText.toLowerCase().startsWith(acId.toLowerCase())) {
    const rest = acText.slice(acId.length).replace(/^[\s:.\-]+/, "").trim();
    if (rest) acText = rest;
  }

  return { acId, acText };
}

/** Map a story AC item (string or structured object) to separate ID + text columns. */
export function storyAcToPair(ac: unknown, index: number): UsqaAcPair {
  if (typeof ac === "object" && ac !== null) {
    const obj = ac as {
      id?: string;
      title?: string;
      given?: string;
      when?: string;
      then?: string;
    };
    const acId = String(obj.id ?? "").trim() || `AC-${String(index + 1).padStart(2, "0")}`;
    const gwt: string[] = [];
    if (obj.given) gwt.push(`Given ${obj.given}`);
    if (obj.when) gwt.push(`When ${obj.when}`);
    if (obj.then) gwt.push(`Then ${obj.then}`);
    const acText = (gwt.join("\n") || obj.title?.trim() || "").trim();
    return normalizeUsqaAcPair({ acId, acText });
  }

  const parsed = parseAcIdAndText(String(ac));
  const acId = parsed.acId || `AC-${String(index + 1).padStart(2, "0")}`;
  return normalizeUsqaAcPair({ acId, acText: parsed.acText });
}

export function formatUsDescription(asA: string, iWant: string, soThat: string): string {
  const lines: string[] = [];
  const persona = asA.trim();
  const want = iWant.trim();
  const benefit = soThat.trim();
  if (persona) lines.push(/^as an?\s/i.test(persona) ? persona : `As a ${persona}`);
  if (want) lines.push(/^i want\s/i.test(want) ? want : `I want ${want}`);
  if (benefit) lines.push(/^so that\s/i.test(benefit) ? benefit : `So that ${benefit}`);
  return lines.join("\n");
}

/** Split a block of text into individual acceptance criteria. */
export function splitAcceptanceCriteria(acBlock: string): string[] {
  const block = acBlock.replace(/\r\n/g, "\n").trim();
  if (!block) return [];

  const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
  const acHeaderPattern = /^AC[-\s]?\d+\s*[:.\-]?\s*/i;
  const hasAcHeaders = lines.some((l) => acHeaderPattern.test(l));

  // Jira / socgen: "AC-01: Title" followed by Given/When/Then belongs to one criterion.
  if (hasAcHeaders) {
    const items: string[] = [];
    let buffer: string[] = [];

    const flush = () => {
      const text = buffer.join("\n").trim();
      if (text) items.push(text);
      buffer = [];
    };

    for (const line of lines) {
      if (acHeaderPattern.test(line) && buffer.length) flush();
      buffer.push(line);
    }
    flush();

    if (items.length > 0) return items;
  }

  const items: string[] = [];
  let buffer: string[] = [];

  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) items.push(text);
    buffer = [];
  };

  const isAcStart = (line: string) =>
    /^(\d+[\.\)]\s+|[-*•]\s+)/.test(line);

  for (const line of lines) {
    if (isAcStart(line) && buffer.length) flush();
    buffer.push(line.replace(/^(\d+[\.\)]\s+|[-*•]\s+)/, "").trim() || line);
  }
  flush();

  if (items.length > 1) return items;

  // Gherkin-only blocks (no AC- headers): each Given starts a new criterion.
  const gwtBlocks = block.split(/(?=Given\s)/i).map((s) => s.trim()).filter(Boolean);
  if (gwtBlocks.length > 1) return gwtBlocks;

  const paragraphSplit = block.split(/\n\s*\n|;\s*\n?/).map((s) => s.trim()).filter(Boolean);
  if (paragraphSplit.length > 1) return paragraphSplit;

  return [block];
}

export function parseJiraDescriptionForUsqa(
  desc: string,
  title: string,
): Pick<UsqaJiraStoryRow, "asA" | "iWant" | "soThat" | "acList" | "usDescription"> {
  const normalized = desc.replace(/\r\n/g, "\n").trim();

  let userStoryText = normalized;
  let acBlock = "";

  const acHeader = normalized.search(
    /(?:^|\n)\s*(?:acceptance criteria|acceptance criterion|ac\s*:|a\/c\s*:)\s*:?\s*/i,
  );
  if (acHeader >= 0) {
    const match = normalized.slice(acHeader).match(
      /(?:acceptance criteria|acceptance criterion|ac\s*:|a\/c\s*:)\s*:?\s*/i,
    );
    const headerLen = match?.[0]?.length ?? 0;
    userStoryText = normalized.slice(0, acHeader).trim();
    acBlock = normalized.slice(acHeader + headerLen).trim();
  }

  const asMatch = userStoryText.match(/as an?\s+([^\n]+)/i);
  const wantMatch = userStoryText.match(/i want\s+([^\n]+)/i);
  const soMatch = userStoryText.match(/so that\s+([^\n]+)/i);

  let asA = asMatch?.[1]?.trim() ?? "";
  let iWant = wantMatch?.[1]?.trim() ?? "";
  let soThat = soMatch?.[1]?.trim() ?? "";

  if (!iWant && title.trim()) iWant = title.trim();
  if (!asA) asA = "user";

  if (!soThat && userStoryText && !asMatch && !wantMatch && !acBlock) {
    soThat = userStoryText.slice(0, 500);
  } else if (!soThat) {
    const leftover = userStoryText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .filter((l) => !/^as an?\s/i.test(l) && !/^i want\s/i.test(l) && !/^so that\s/i.test(l))
      .join("\n")
      .trim();
    if (leftover) soThat = leftover.slice(0, 500);
  }

  let acList = splitAcceptanceCriteria(acBlock);

  if (!acList.length && normalized) {
    const nonPersonaLines = normalized
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .filter((l) => !/^as an?\s/i.test(l) && !/^i want\s/i.test(l) && !/^so that\s/i.test(l));

    const gwtLines = nonPersonaLines.filter((l) => /^given\s/i.test(l));
    if (gwtLines.length) {
      acList = splitAcceptanceCriteria(nonPersonaLines.join("\n"));
    } else if (!asMatch && !wantMatch && acHeader < 0) {
      acList = splitAcceptanceCriteria(normalized);
    } else if (nonPersonaLines.length) {
      acList = splitAcceptanceCriteria(nonPersonaLines.join("\n"));
    }
  }

  const usDescription = formatUsDescription(asA, iWant, soThat);

  return { asA, iWant, soThat, acList, usDescription };
}

/**
 * Build row-per-AC Excel matching the Project Artifacts export / Structuring Agent socgen format:
 * Project | Epic | User Story | US Description | AC ID | Acceptance Criteria | Story Jira ID
 */
export async function buildUsqaExcelBase64(
  projectName: string,
  stories: UsqaJiraStoryRow[],
): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Project Artifacts");

  sheet.addRow([
    "Project",
    "Epic",
    "User Story",
    "US Description",
    "AC ID",
    "Acceptance Criteria",
    "Story Jira ID",
  ]);

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF1A1A2E" },
  };

  for (const story of stories) {
    const usDescription =
      story.usDescription || formatUsDescription(story.asA, story.iWant, story.soThat);

    const pairs = story.acList.length
      ? story.acList.map((raw, index) => {
          const parsed = parseAcIdAndText(raw);
          const acId = parsed.acId || `AC-${String(index + 1).padStart(2, "0")}`;
          return normalizeUsqaAcPair({ acId, acText: parsed.acText });
        })
      : [normalizeUsqaAcPair({ acId: "", acText: "" })];

    pairs.forEach((pair, index) => {
      const isFirst = index === 0;
      sheet.addRow([
        isFirst ? projectName : "",
        isFirst ? story.epicTitle : "",
        isFirst ? story.title : "",
        isFirst ? usDescription : "",
        pair.acId,
        pair.acText,
        isFirst ? story.storyId : "",
      ]);
    });
  }

  sheet.eachRow((row) => {
    row.alignment = { wrapText: true, vertical: "top" };
  });

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer).toString("base64");
}
