import { DEFAULT_SYSTEM_PROMPT } from "./default-system-prompt.js";

function formatDurationSeconds(durationSeconds) {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
    return null;
  }

  return Number.isInteger(durationSeconds)
    ? String(durationSeconds)
    : durationSeconds.toFixed(1);
}

export function buildUserAnalysisText({ metadata = {}, frameCount = 0 }) {
  const lines = ["Analyze this video using the provided frames and metadata."];

  const pageTitle = metadata.pageTitle ?? metadata.title;
  if (pageTitle) {
    lines.push(`Page title: ${pageTitle}`);
  }

  const durationSeconds = formatDurationSeconds(
    metadata.durationSeconds ?? metadata.durationMs / 1000
  );
  if (durationSeconds !== null) {
    lines.push(`Duration: ${durationSeconds} seconds`);
  }

  lines.push(`Frame count: ${frameCount} frames`);

  const pageUrl = metadata.pageUrl ?? metadata.sourceUrl ?? metadata.url;
  if (pageUrl) {
    lines.push(`Source URL: ${pageUrl}`);
  }

  const videoWidth = metadata.videoWidth ?? metadata.width;
  const videoHeight = metadata.videoHeight ?? metadata.height;
  if (Number.isFinite(videoWidth) && Number.isFinite(videoHeight)) {
    lines.push(`Frame size: ${videoWidth} x ${videoHeight}`);
  }

  lines.push(
    "Use only visible evidence from the frames. Clearly label uncertainty and inference."
  );

  return lines.join("\n");
}

export function buildVideoPromptRequest({
  settings = {},
  frames = [],
  metadata = {},
}) {
  const systemPrompt = typeof settings.systemPrompt === "string"
    && settings.systemPrompt.trim()
    ? settings.systemPrompt.trim()
    : DEFAULT_SYSTEM_PROMPT;
  const userContent = [
    {
      type: "text",
      text: buildUserAnalysisText({
        metadata,
        frameCount: frames.length,
      }),
    },
    ...frames
      .filter((frame) => frame?.dataUrl)
      .map((frame) => ({
        type: "image_url",
        image_url: {
          url: frame.dataUrl,
        },
      })),
  ];

  return {
    model: settings.modelName,
    temperature: 0.3,
    messages: [
      {
        role: "system",
        content: systemPrompt,
      },
      {
        role: "user",
        content: userContent,
      },
    ],
  };
}
