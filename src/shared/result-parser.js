const COPY_PROMPT_SECTION_NAME = "copy-ready complete prompt";
const INVALID_RESPONSE = {
  ok: false,
  code: "API_INVALID_RESPONSE",
  message: "The AI response was empty.",
};

function normalizeSectionHeading(line) {
  return line
    .trim()
    .replace(/^#{1,6}\s*/, "")
    .replace(/:$/, "")
    .trim()
    .toLowerCase();
}

function isListItem(line) {
  return /^[-*]\s/.test(line) || /^\d+\.\s/.test(line);
}

function looksLikeSectionHeading(line, nextNonEmptyLine = "") {
  const trimmed = line.trim();

  if (!trimmed) {
    return false;
  }

  if (/^#{1,6}\s+\S/.test(trimmed)) {
    return true;
  }

  if (isListItem(trimmed)) {
    return false;
  }

  if (/[:：]$/.test(trimmed) || /[.!?。！？]$/.test(trimmed)) {
    return false;
  }

  const words = trimmed.split(/\s+/);
  if (words.length > 6) {
    return false;
  }

  return isListItem(nextNonEmptyLine.trim());
}

function findNextNonEmptyLine(lines, startIndex) {
  for (let index = startIndex; index < lines.length; index += 1) {
    if (lines[index].trim()) {
      return lines[index];
    }
  }

  return "";
}

function extractCopyPrompt(rawText) {
  const normalizedText = rawText.replace(/\r\n?/g, "\n");
  const lines = normalizedText.split("\n");
  const sectionIndex = lines.findIndex(
    (line) => normalizeSectionHeading(line) === COPY_PROMPT_SECTION_NAME,
  );

  if (sectionIndex === -1) {
    return rawText;
  }

  const collectedLines = [];
  let sawContent = false;
  let pendingBlankCount = 0;

  for (let index = sectionIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      if (sawContent) {
        pendingBlankCount += 1;
      }
      continue;
    }

    if (
      sawContent &&
      pendingBlankCount > 0 &&
      looksLikeSectionHeading(line, findNextNonEmptyLine(lines, index + 1))
    ) {
      break;
    }

    while (pendingBlankCount > 0) {
      collectedLines.push("");
      pendingBlankCount -= 1;
    }

    collectedLines.push(line);
    sawContent = true;
  }

  const extractedText = collectedLines.join("\n").trim();
  return extractedText || rawText;
}

export function parsePromptResult(aiText) {
  if (typeof aiText !== "string" || !aiText.trim()) {
    return INVALID_RESPONSE;
  }

  return {
    ok: true,
    rawText: aiText,
    copyPrompt: extractCopyPrompt(aiText),
  };
}
