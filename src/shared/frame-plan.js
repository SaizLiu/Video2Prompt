const DEFAULT_MAX_FRAMES = 8;
const MIN_GAP_SECONDS = 1;

function roundToTwoDecimals(value) {
  return Math.round(value * 100) / 100;
}

function normalizeDuration(durationSeconds) {
  return Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds
    : null;
}

function normalizeFrameLimit(maxFrames) {
  if (!Number.isFinite(maxFrames) || maxFrames <= 0) {
    return DEFAULT_MAX_FRAMES;
  }

  return Math.max(1, Math.floor(maxFrames));
}

export function pickSampleTimes(durationSeconds, maxFrames = DEFAULT_MAX_FRAMES) {
  const normalizedDuration = normalizeDuration(durationSeconds);

  if (!normalizedDuration) {
    return [];
  }

  const requestedFrames = normalizeFrameLimit(maxFrames);
  const maxUsefulFrames = Math.max(1, Math.floor(normalizedDuration / MIN_GAP_SECONDS));
  const frameCount = Math.min(requestedFrames, maxUsefulFrames);

  if (frameCount === 1) {
    return [0];
  }

  const finalSafeTimestamp = Math.max(0, normalizedDuration - MIN_GAP_SECONDS);
  const step = finalSafeTimestamp / (frameCount - 1);
  const sampleTimes = [];

  for (let index = 0; index < frameCount; index += 1) {
    sampleTimes.push(roundToTwoDecimals(step * index));
  }

  return sampleTimes;
}

export function limitFrameDataUrls(frames, maxFrames = DEFAULT_MAX_FRAMES) {
  if (!Array.isArray(frames)) {
    return [];
  }

  const frameLimit = normalizeFrameLimit(maxFrames);

  return frames.filter((frame) => frame?.dataUrl).slice(0, frameLimit);
}

export function describeFrameSelection(durationSeconds, frameCount) {
  const sampleTimes = pickSampleTimes(durationSeconds, frameCount);
  const displayDuration = Number.isInteger(durationSeconds)
    ? durationSeconds
    : roundToTwoDecimals(durationSeconds);

  return `将从 ${displayDuration} 秒视频中抽取 ${sampleTimes.length} 帧进行分析。`;
}
