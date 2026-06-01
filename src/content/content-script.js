const ANALYZE_PAGE_VIDEO = "ANALYZE_PAGE_VIDEO";
const DEFAULT_MAX_FRAMES = 8;
const JPEG_QUALITY = 0.82;
const METADATA_WAIT_MS = 4000;
const SEEK_WAIT_MS = 4000;
const MIN_GAP_SECONDS = 1;

let pickSampleTimesPromise = null;

function roundToTwoDecimals(value) {
  return Math.round(value * 100) / 100;
}

function normalizeDuration(durationSeconds) {
  return Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds
    : 0;
}

function normalizeFrameLimit(maxFrames) {
  if (!Number.isFinite(maxFrames) || maxFrames <= 0) {
    return DEFAULT_MAX_FRAMES;
  }

  return Math.max(1, Math.floor(maxFrames));
}

function fallbackPickSampleTimes(durationSeconds, maxFrames = DEFAULT_MAX_FRAMES) {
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

async function loadPickSampleTimes() {
  if (!pickSampleTimesPromise) {
    pickSampleTimesPromise = import(chrome.runtime.getURL("src/shared/frame-plan.js"))
      .then((module) => (
        typeof module.pickSampleTimes === "function"
          ? module.pickSampleTimes
          : fallbackPickSampleTimes
      ))
      .catch(() => fallbackPickSampleTimes);
  }

  return pickSampleTimesPromise;
}

function createErrorResponse(code, message) {
  return {
    ok: false,
    error: {
      code,
      message,
    },
  };
}

function isElementVisible(video) {
  const rect = video.getBoundingClientRect();
  const style = window.getComputedStyle(video);

  if (
    rect.width <= 1 ||
    rect.height <= 1 ||
    style.display === "none" ||
    style.visibility === "hidden" ||
    Number.parseFloat(style.opacity || "1") === 0
  ) {
    return false;
  }

  const visibleWidth = Math.max(
    0,
    Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0),
  );
  const visibleHeight = Math.max(
    0,
    Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0),
  );

  return visibleWidth > 1 && visibleHeight > 1;
}

function getVisibleArea(video) {
  const rect = video.getBoundingClientRect();
  const visibleWidth = Math.max(
    0,
    Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0),
  );
  const visibleHeight = Math.max(
    0,
    Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0),
  );

  return visibleWidth * visibleHeight;
}

function findCandidateVideos() {
  return [...document.querySelectorAll("video")]
    .filter(isElementVisible)
    .map((video) => ({
      video,
      visibleArea: getVisibleArea(video),
    }))
    .filter(({ visibleArea }) => visibleArea > 0)
    .sort((left, right) => right.visibleArea - left.visibleArea)
    .map(({ video }) => video);
}

function hasUsableMetadata(video) {
  return (
    video.readyState >= HTMLMediaElement.HAVE_METADATA &&
    Number.isFinite(video.videoWidth) &&
    video.videoWidth > 0 &&
    Number.isFinite(video.videoHeight) &&
    video.videoHeight > 0
  );
}

function waitForEvent(target, eventNames, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;

    const cleanup = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }

      for (const eventName of eventNames) {
        target.removeEventListener(eventName, onResolve);
      }

      target.removeEventListener("error", onReject);
    };

    const onResolve = () => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      resolve();
    };

    const onReject = () => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      reject(new Error("Media event failed."));
    };

    for (const eventName of eventNames) {
      target.addEventListener(eventName, onResolve, { once: true });
    }

    target.addEventListener("error", onReject, { once: true });

    timeoutId = window.setTimeout(() => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      reject(new Error("Media event timed out."));
    }, timeoutMs);
  });
}

async function waitForMetadata(video) {
  if (hasUsableMetadata(video)) {
    return true;
  }

  try {
    await waitForEvent(video, ["loadedmetadata", "loadeddata", "resize"], METADATA_WAIT_MS);
  } catch {
    return hasUsableMetadata(video);
  }

  return hasUsableMetadata(video);
}

function clampTimestamp(timestamp, durationSeconds) {
  if (!Number.isFinite(timestamp) || timestamp < 0) {
    return 0;
  }

  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return roundToTwoDecimals(timestamp);
  }

  return roundToTwoDecimals(Math.min(timestamp, Math.max(0, durationSeconds - 0.01)));
}

function buildSampleTimes(durationSeconds, currentTime, pickSampleTimes) {
  const normalizedDuration = normalizeDuration(durationSeconds);
  const rawTimes = pickSampleTimes(normalizedDuration, DEFAULT_MAX_FRAMES);
  const fallbackTime = clampTimestamp(currentTime, normalizedDuration);
  const candidateTimes = rawTimes.length > 0 ? rawTimes : [fallbackTime];
  const dedupedTimes = [];
  const seen = new Set();

  for (const time of candidateTimes) {
    const normalizedTime = clampTimestamp(time, normalizedDuration);
    const key = normalizedTime.toFixed(2);

    if (!seen.has(key)) {
      seen.add(key);
      dedupedTimes.push(normalizedTime);
    }
  }

  return dedupedTimes.length > 0 ? dedupedTimes : [0];
}

function isCanvasAccessBlocked(error) {
  return error instanceof DOMException && error.name === "SecurityError";
}

function captureFrame(video) {
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;

  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("Canvas 2D context is unavailable.");
  }

  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
}

async function seekToTime(video, timestamp) {
  const clampedTimestamp = clampTimestamp(timestamp, normalizeDuration(video.duration));

  if (Math.abs(video.currentTime - clampedTimestamp) < 0.05) {
    return;
  }

  await new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;

    const cleanup = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }

      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };

    const onSeeked = () => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      resolve();
    };

    const onError = () => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      reject(new Error("Video seek failed."));
    };

    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });

    timeoutId = window.setTimeout(() => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      reject(new Error("Video seek timed out."));
    }, SEEK_WAIT_MS);

    try {
      video.currentTime = clampedTimestamp;
    } catch (error) {
      settled = true;
      cleanup();
      reject(error);
    }
  });
}

async function restorePlaybackState(video, playbackState) {
  try {
    await seekToTime(video, playbackState.currentTime);
  } catch {
    // Ignore restoration failures so the main result can still be returned.
  }

  if (!playbackState.wasPaused) {
    try {
      await video.play();
    } catch {
      // Ignore autoplay or resume failures after extraction.
    }
  } else {
    video.pause();
  }
}

async function sampleFramesFromVideo(video) {
  const pickSampleTimes = await loadPickSampleTimes();
  const playbackState = {
    wasPaused: video.paused,
    currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
  };
  const sampleTimes = buildSampleTimes(video.duration, video.currentTime, pickSampleTimes);
  const frames = [];

  video.pause();

  try {
    for (const timestamp of sampleTimes) {
      try {
        await seekToTime(video, timestamp);
      } catch {
        continue;
      }

      let dataUrl;

      try {
        dataUrl = captureFrame(video);
      } catch (error) {
        if (isCanvasAccessBlocked(error)) {
          throw error;
        }

        continue;
      }

      if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/jpeg")) {
        frames.push({
          timestamp,
          dataUrl,
        });
      }
    }
  } finally {
    await restorePlaybackState(video, playbackState);
  }

  return frames;
}

async function analyzeVideoCandidate(video) {
  const metadataReady = await waitForMetadata(video);

  if (!metadataReady) {
    return null;
  }

  const durationSeconds = roundToTwoDecimals(normalizeDuration(video.duration));

  let frames;

  try {
    frames = await sampleFramesFromVideo(video);
  } catch (error) {
    if (isCanvasAccessBlocked(error)) {
      return createErrorResponse(
        "VIDEO_FRAME_ACCESS_BLOCKED",
        "The browser could not read frames from this video.",
      );
    }

    return null;
  }

  if (!frames.length) {
    return null;
  }

  return {
    ok: true,
    metadata: {
      source: "webpage",
      pageTitle: document.title,
      pageUrl: location.href,
      durationSeconds,
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
    },
    frames,
  };
}

async function analyzePageVideo() {
  const candidateVideos = findCandidateVideos();

  if (!candidateVideos.length) {
    return createErrorResponse(
      "NO_VIDEO_FOUND",
      "No visible video was available on this page.",
    );
  }

  for (const video of candidateVideos) {
    const result = await analyzeVideoCandidate(video);

    if (!result) {
      continue;
    }

    if (!result.ok) {
      return result;
    }

    return result;
  }

  return createErrorResponse(
    "NO_VIDEO_FOUND",
    "No visible video was available on this page.",
  );
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== ANALYZE_PAGE_VIDEO) {
    return undefined;
  }

  (async () => {
    try {
      sendResponse(await analyzePageVideo());
    } catch {
      sendResponse(
        createErrorResponse(
          "NO_VIDEO_FOUND",
          "No visible video was available on this page.",
        ),
      );
    }
  })();

  return true;
});
