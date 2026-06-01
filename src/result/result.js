import { createAppError, getErrorInfo } from "../shared/errors.js";
import { limitFrameDataUrls, pickSampleTimes } from "../shared/frame-plan.js";

const MAX_FRAMES = 8;
const JPEG_QUALITY = 0.82;
const VIDEO_LOAD_TIMEOUT_MS = 8000;
const SEEK_TIMEOUT_MS = 4000;
const TASK_POLL_INTERVAL_MS = 1200;
const OPTIONS_PAGE_PATH = "src/options/options.html";
const TASK_STATUSES = {
  IDLE: "idle",
  EXTRACTING: "extracting",
  CALLING_API: "calling-api",
  COMPLETE: "complete",
  ERROR: "error",
};
const ACTION_LABELS = {
  openSettings: "打开设置页",
  tryUpload: "上传本地视频",
  retry: "重新分析",
  checkApiKey: "检查 API Key",
};

function $(selector) {
  return document.querySelector(selector);
}

function isTaskInFlight(task) {
  return (
    task?.status === TASK_STATUSES.EXTRACTING ||
    task?.status === TASK_STATUSES.CALLING_API
  );
}

function getSourceLabel(source) {
  return source === "upload" ? "本地上传视频" : "当前网页视频";
}

function getStatusChipText(mode) {
  switch (mode) {
    case TASK_STATUSES.EXTRACTING:
      return "提取中";
    case TASK_STATUSES.CALLING_API:
      return "AI 分析中";
    case TASK_STATUSES.COMPLETE:
      return "已完成";
    case TASK_STATUSES.ERROR:
      return "需处理";
    default:
      return "待开始";
  }
}

function getHeroVisual(mode) {
  switch (mode) {
    case TASK_STATUSES.EXTRACTING:
      return {
        label: "FRAME",
        caption: "抽帧处理中",
      };
    case TASK_STATUSES.CALLING_API:
      return {
        label: "AI",
        caption: "正在分析",
      };
    case TASK_STATUSES.COMPLETE:
      return {
        label: "DONE",
        caption: "结果已生成",
      };
    case TASK_STATUSES.ERROR:
      return {
        label: "WARN",
        caption: "需要恢复",
      };
    default:
      return {
        label: "READY",
        caption: "等待开始",
      };
  }
}

function buildProgressSteps(mode, source) {
  if (mode === TASK_STATUSES.EXTRACTING) {
    return [
      {
        label: source === "upload" ? "读取并定位本地视频" : "定位当前网页视频",
        state: "done",
      },
      {
        label: source === "upload" ? "提取本地关键帧" : "提取可访问关键帧",
        state: "active",
      },
      {
        label: "发送到 AI 接口",
        state: "pending",
      },
      {
        label: "整理结构化结果",
        state: "pending",
      },
    ];
  }

  if (mode === TASK_STATUSES.CALLING_API) {
    return [
      {
        label: source === "upload" ? "关键帧已从本地视频准备完成" : "关键帧已从网页视频准备完成",
        state: "done",
      },
      {
        label: "构建请求内容",
        state: "done",
      },
      {
        label: "AI 分析视频内容",
        state: "active",
      },
      {
        label: "整理结构化结果",
        state: "pending",
      },
    ];
  }

  return [];
}

function buildSourceSummary(task) {
  if (!task) {
    return "当前没有进行中的任务";
  }

  const label = getSourceLabel(task.source);
  const pageTitle = typeof task.metadata?.pageTitle === "string"
    ? task.metadata.pageTitle.trim()
    : "";
  const fileName = typeof task.metadata?.fileName === "string"
    ? task.metadata.fileName.trim()
    : "";
  const suffix = pageTitle || fileName;

  return suffix ? `${label} · ${suffix}` : label;
}

export function buildResultMetaText(metadata = {}) {
  const parts = [];

  if (typeof metadata.fileName === "string" && metadata.fileName.trim()) {
    parts.push(metadata.fileName.trim());
  }

  if (Number.isFinite(metadata.durationSeconds)) {
    parts.push(`${metadata.durationSeconds} 秒`);
  }

  if (
    Number.isFinite(metadata.videoWidth) &&
    Number.isFinite(metadata.videoHeight)
  ) {
    parts.push(`${metadata.videoWidth} x ${metadata.videoHeight}`);
  }

  if (!parts.length && typeof metadata.pageTitle === "string" && metadata.pageTitle.trim()) {
    parts.push(metadata.pageTitle.trim());
  }

  return parts.join(" | ");
}

export function getPreferredPromptText(result = {}) {
  if (typeof result?.copyPrompt === "string" && result.copyPrompt.trim()) {
    return result.copyPrompt;
  }

  if (typeof result?.rawText === "string" && result.rawText.trim()) {
    return result.rawText;
  }

  return "";
}

export function isSupportedVideoFile(file) {
  if (!file) {
    return false;
  }

  return !file.type || file.type.startsWith("video/");
}

export function getActionLabel(nextAction) {
  return ACTION_LABELS[nextAction] ?? "继续处理";
}

function normalizeTaskError(task) {
  if (task?.error?.code) {
    return {
      ...getErrorInfo(task.error.code),
      ...task.error,
    };
  }

  return createAppError("API_INVALID_RESPONSE");
}

function createIdleViewModel(settingsStatus) {
  if (settingsStatus?.configured === false) {
    return {
      mode: TASK_STATUSES.IDLE,
      sourceSummary: "当前任务尚未开始",
      chip: getStatusChipText(TASK_STATUSES.IDLE),
      kicker: "准备工作",
      title: "先完成 API 配置",
      description: "开始分析前，请先在设置页填写 API 地址、API Key 和模型名称。",
      note: settingsStatus.error?.message ?? "配置完成后即可分析网页视频或上传本地视频。",
      hero: getHeroVisual(TASK_STATUSES.IDLE),
      progressSummary: "",
      steps: [],
      promptText: "",
      metaText: "",
      errorTitle: "",
      errorMessage: "",
      errorDetail: "",
      nextAction: "",
      nextActionLabel: "",
      primaryAction: "openSettings",
    };
  }

  return {
    mode: TASK_STATUSES.IDLE,
    sourceSummary: "当前没有进行中的任务",
    chip: getStatusChipText(TASK_STATUSES.IDLE),
    kicker: "网页视频分析",
    title: "准备分析当前网页视频",
    description: "在网页上右键点击视频后开始分析；如果网页无法抽帧，也可以直接上传本地视频。",
    note: "优先分析当前页面视频，网页抽帧受限时再改用本地上传。",
    hero: getHeroVisual(TASK_STATUSES.IDLE),
    progressSummary: "",
    steps: [],
    promptText: "",
    metaText: "",
    errorTitle: "",
    errorMessage: "",
    errorDetail: "",
    nextAction: "",
    nextActionLabel: "",
    primaryAction: "analyzePage",
  };
}

function createLocalPhaseViewModel(localPhase) {
  const source = localPhase?.source ?? "webpage";
  const isUpload = source === "upload";
  const mode = localPhase?.mode === TASK_STATUSES.CALLING_API
    ? TASK_STATUSES.CALLING_API
    : TASK_STATUSES.EXTRACTING;

  return {
    mode,
    sourceSummary: getSourceLabel(source),
    chip: getStatusChipText(mode),
    kicker: isUpload ? "本地上传分析" : "网页视频分析",
    title: isUpload
      ? mode === TASK_STATUSES.CALLING_API
        ? "正在调用 AI 分析视频"
        : "正在提取本地视频关键帧"
      : mode === TASK_STATUSES.CALLING_API
        ? "正在调用 AI 分析视频"
        : "正在提取网页视频关键帧",
    description: localPhase?.message ?? "正在准备本轮分析，请稍候...",
    note: isUpload
      ? "本地抽帧完成后，会自动切换到 AI 分析阶段。"
      : "网页视频抽帧完成后，会自动发送给 AI 继续分析。",
    hero: getHeroVisual(mode),
    progressSummary: localPhase?.message ?? "正在同步当前进度...",
    steps: buildProgressSteps(mode, source),
    promptText: "",
    metaText: "",
    errorTitle: "",
    errorMessage: "",
    errorDetail: "",
    nextAction: "",
    nextActionLabel: "",
    primaryAction: "disabled",
  };
}

function createTaskViewModel(task) {
  if (task.status === TASK_STATUSES.COMPLETE) {
    return {
      mode: TASK_STATUSES.COMPLETE,
      sourceSummary: buildSourceSummary(task),
      chip: getStatusChipText(TASK_STATUSES.COMPLETE),
      kicker: task.source === "upload" ? "本地上传分析" : "网页视频分析",
      title: "分析完成",
      description: "结构化视频提示词已经生成，可以直接复制或重新发起新一轮分析。",
      note: "如果需要更换参考视频，建议直接在当前页重新分析或改用本地上传。",
      hero: getHeroVisual(TASK_STATUSES.COMPLETE),
      progressSummary: "",
      steps: [],
      promptText: getPreferredPromptText(task.result),
      metaText: buildResultMetaText(task.metadata),
      errorTitle: "",
      errorMessage: "",
      errorDetail: "",
      nextAction: "",
      nextActionLabel: "",
      primaryAction: "copyPrompt",
    };
  }

  if (task.status === TASK_STATUSES.ERROR) {
    const errorInfo = normalizeTaskError(task);

    return {
      mode: TASK_STATUSES.ERROR,
      sourceSummary: buildSourceSummary(task),
      chip: getStatusChipText(TASK_STATUSES.ERROR),
      kicker: task.source === "upload" ? "本地上传分析" : "网页视频分析",
      title: "分析过程中出现问题",
      description: "结果没有成功生成，请按恢复动作继续处理。",
      note: "恢复动作会根据错误类型自动切换，避免重复走错误路径。",
      hero: getHeroVisual(TASK_STATUSES.ERROR),
      progressSummary: "",
      steps: [],
      promptText: "",
      metaText: "",
      errorTitle: errorInfo.title,
      errorMessage: errorInfo.message,
      errorDetail: errorInfo.detail ?? "",
      nextAction: errorInfo.nextAction,
      nextActionLabel: getActionLabel(errorInfo.nextAction),
      primaryAction: "errorAction",
    };
  }

  if (task.status === TASK_STATUSES.CALLING_API) {
    return {
      mode: TASK_STATUSES.CALLING_API,
      sourceSummary: buildSourceSummary(task),
      chip: getStatusChipText(TASK_STATUSES.CALLING_API),
      kicker: task.source === "upload" ? "本地上传分析" : "网页视频分析",
      title: "正在调用 AI 分析视频",
      description: "关键帧已经准备完成，正在等待 AI 返回结构化提示词。",
      note: "这一步通常比抽帧更耗时，保持页面打开即可。",
      hero: getHeroVisual(TASK_STATUSES.CALLING_API),
      progressSummary: "关键帧已准备，正在进行 AI 分析...",
      steps: buildProgressSteps(TASK_STATUSES.CALLING_API, task.source),
      promptText: "",
      metaText: "",
      errorTitle: "",
      errorMessage: "",
      errorDetail: "",
      nextAction: "",
      nextActionLabel: "",
      primaryAction: "disabled",
    };
  }

  if (task.status === TASK_STATUSES.EXTRACTING) {
    return {
      mode: TASK_STATUSES.EXTRACTING,
      sourceSummary: buildSourceSummary(task),
      chip: getStatusChipText(TASK_STATUSES.EXTRACTING),
      kicker: task.source === "upload" ? "本地上传分析" : "网页视频分析",
      title: task.source === "upload"
        ? "正在提取本地视频关键帧"
        : "正在提取网页视频关键帧",
      description: task.source === "upload"
        ? "正在从本地视频中提取关键帧，请稍候..."
        : "正在从当前网页中提取可访问的视频帧，请稍候...",
      note: "抽帧阶段完成后会自动进入 AI 分析阶段。",
      hero: getHeroVisual(TASK_STATUSES.EXTRACTING),
      progressSummary: "正在准备关键帧...",
      steps: buildProgressSteps(TASK_STATUSES.EXTRACTING, task.source),
      promptText: "",
      metaText: "",
      errorTitle: "",
      errorMessage: "",
      errorDetail: "",
      nextAction: "",
      nextActionLabel: "",
      primaryAction: "disabled",
    };
  }

  return createIdleViewModel(null);
}

export function createViewModel({ task, localPhase, settingsStatus }) {
  if (task?.status) {
    return createTaskViewModel(task);
  }

  if (localPhase?.mode) {
    return createLocalPhaseViewModel(localPhase);
  }

  return createIdleViewModel(settingsStatus);
}

function getAppElements() {
  return {
    surface: $("#empty-state"),
    sourceSummary: $("#status-source-summary"),
    statusChip: $("#status-chip"),
    statusKicker: $("#task-status-kicker"),
    statusTitle: $("#task-status-title"),
    statusDescription: $("#task-status-description"),
    statusNote: $("#task-status-note"),
    heroCoreLabel: $("#hero-core-label"),
    heroCoreCaption: $("#hero-core-caption"),
    progressSection: $("#task-progress-section"),
    progressSummary: $("#task-progress-summary"),
    stepList: $("#task-step-list"),
    errorSection: $("#task-error-section"),
    errorTitle: $("#task-error-title"),
    errorMessage: $("#task-error-message"),
    errorDetail: $("#task-error-detail"),
    errorNextActionButton: $("#error-next-action-button"),
    resultSection: $("#upload-result"),
    resultMeta: $("#upload-result-meta"),
    resultText: $("#upload-result-text"),
    analyzePageButton: $("#analyze-page-button"),
    railAnalyzeButton: $("#rail-analyze-button"),
    railUploadButton: $("#rail-upload-button"),
    railSettingsButton: $("#rail-settings-button"),
    uploadStartButton: $("#upload-start-button"),
    reanalyzeButton: $("#reanalyze-button"),
    openSettingsButton: $("#open-settings-button"),
    focusUploadButton: $("#focus-upload-button"),
    copyPromptButton: $("#copy-prompt-button"),
    fileInput: $("#upload-video-input"),
    uploadProgress: $("#upload-progress"),
    uploadError: $("#upload-error"),
    actionFeedback: $("#action-feedback"),
    clipboardFallback: $("#clipboard-fallback"),
  };
}

function createInitialState() {
  return {
    task: null,
    localPhase: null,
    settingsStatus: null,
    uploadProgressMessage: "",
    uploadErrorMessage: "",
    actionFeedbackMessage: "",
    actionFeedbackTone: "success",
    pollTimerId: 0,
    pollInFlight: false,
  };
}

function setHidden(element, hidden) {
  if (element) {
    element.hidden = hidden;
  }
}

function renderStepList(stepList, steps) {
  if (!stepList) {
    return;
  }

  stepList.replaceChildren();

  for (const step of steps) {
    const item = document.createElement("li");
    item.className = "step-item";
    item.dataset.stepState = step.state;

    const dot = document.createElement("span");
    dot.className = "step-dot";
    dot.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "step-label";
    label.textContent = step.label;

    const state = document.createElement("span");
    state.className = "step-state";
    state.textContent = step.state === "done"
      ? "完成"
      : step.state === "active"
        ? "进行中"
        : "等待中";

    item.append(dot, label, state);
    stepList.append(item);
  }
}

function renderInlineMessage(element, message, tone = "neutral") {
  if (!element) {
    return;
  }

  element.textContent = message;
  element.hidden = !message;
  element.classList.remove("status-inline-error", "status-inline-success");

  if (tone === "error") {
    element.classList.add("status-inline-error");
  }

  if (tone === "success") {
    element.classList.add("status-inline-success");
  }
}

function isBusyState(state) {
  return Boolean(state.localPhase) || isTaskInFlight(state.task);
}

function updateActionButtons(app, state, viewModel) {
  const busy = isBusyState(state);
  const hasPromptText = Boolean(viewModel.promptText);
  const analyzeLabel = viewModel.primaryAction === "openSettings"
    ? "先配置 API"
    : "分析当前页面视频";

  app.analyzePageButton.textContent = analyzeLabel;
  app.analyzePageButton.disabled = busy;
  app.railAnalyzeButton.disabled = busy;
  app.uploadStartButton.disabled = busy;
  app.reanalyzeButton.disabled = busy;
  app.fileInput.disabled = busy;
  app.copyPromptButton.disabled = busy || !hasPromptText;
  app.copyPromptButton.hidden = !hasPromptText;
  app.errorNextActionButton.disabled = busy;
}

function renderApp(app, state) {
  const viewModel = createViewModel({
    task: state.task,
    localPhase: state.localPhase,
    settingsStatus: state.settingsStatus,
  });

  if (app.surface) {
    app.surface.dataset.mode = viewModel.mode;
  }

  app.sourceSummary.textContent = viewModel.sourceSummary;
  app.statusChip.textContent = viewModel.chip;
  app.statusKicker.textContent = viewModel.kicker;
  app.statusTitle.textContent = viewModel.title;
  app.statusDescription.textContent = viewModel.description;
  app.statusNote.textContent = viewModel.note;
  app.heroCoreLabel.textContent = viewModel.hero.label;
  app.heroCoreCaption.textContent = viewModel.hero.caption;

  app.progressSummary.textContent = viewModel.progressSummary;
  renderStepList(app.stepList, viewModel.steps);
  setHidden(app.progressSection, viewModel.steps.length === 0);

  app.errorTitle.textContent = viewModel.errorTitle;
  app.errorMessage.textContent = viewModel.errorMessage;
  app.errorDetail.textContent = viewModel.errorDetail;
  setHidden(app.errorDetail, !viewModel.errorDetail);
  setHidden(app.errorSection, viewModel.mode !== TASK_STATUSES.ERROR);

  if (viewModel.mode === TASK_STATUSES.ERROR && viewModel.nextAction) {
    app.errorNextActionButton.textContent = viewModel.nextActionLabel;
    app.errorNextActionButton.dataset.nextAction = viewModel.nextAction;
    app.errorNextActionButton.hidden = false;
  } else {
    app.errorNextActionButton.dataset.nextAction = "";
    app.errorNextActionButton.hidden = true;
  }

  app.resultMeta.textContent = viewModel.metaText;
  app.resultText.textContent = viewModel.promptText;
  setHidden(app.resultMeta, !viewModel.metaText);
  setHidden(
    app.resultSection,
    viewModel.mode !== TASK_STATUSES.COMPLETE || !viewModel.promptText,
  );

  renderInlineMessage(app.uploadProgress, state.uploadProgressMessage);
  renderInlineMessage(app.uploadError, state.uploadErrorMessage, "error");
  renderInlineMessage(app.actionFeedback, state.actionFeedbackMessage, state.actionFeedbackTone);
  updateActionButtons(app, state, viewModel);
}

function createTaskError(error, source = "webpage", metadata = {}) {
  const normalizedError = error?.code
    ? {
        ...getErrorInfo(error.code),
        ...error,
      }
    : createAppError("API_TEST_FAILED", typeof error === "string" ? error : "");

  return {
    status: TASK_STATUSES.ERROR,
    source,
    metadata,
    result: null,
    error: normalizedError,
  };
}

function sendRuntimeMessage(message) {
  if (!chrome?.runtime?.sendMessage) {
    return Promise.resolve({
      ok: false,
      error: createAppError(
        "API_TEST_FAILED",
        "chrome.runtime.sendMessage is unavailable.",
      ),
    });
  }

  return new Promise((resolve) => {
    let settled = false;

    const settle = (value) => {
      if (settled) {
        return;
      }

      settled = true;
      resolve(value);
    };

    const handleResponse = (response) => {
      const runtimeError = chrome.runtime.lastError?.message;

      if (runtimeError) {
        settle({
          ok: false,
          error: createAppError("API_TEST_FAILED", runtimeError),
        });
        return;
      }

      if (response === undefined) {
        settle({
          ok: false,
          error: createAppError(
            "API_TEST_FAILED",
            "No response was received from the background service worker.",
          ),
        });
        return;
      }

      settle(response);
    };

    try {
      const maybePromise = chrome.runtime.sendMessage(message, handleResponse);

      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(handleResponse).catch((error) => {
          settle({
            ok: false,
            error: createAppError(
              "API_TEST_FAILED",
              error instanceof Error ? error.message : String(error),
            ),
          });
        });
      }
    } catch (error) {
      settle({
        ok: false,
        error: createAppError(
          "API_TEST_FAILED",
          error instanceof Error ? error.message : String(error),
        ),
      });
    }
  });
}

async function loadSettingsStatus(state) {
  const response = await sendRuntimeMessage({ type: "GET_SETTINGS_STATUS" });

  state.settingsStatus = response?.ok
    ? response
    : {
        ok: false,
        configured: false,
        error: response?.error ?? createAppError("API_NOT_CONFIGURED"),
      };
}

async function refreshCurrentTask(state, { silentMissing = false } = {}) {
  const response = await sendRuntimeMessage({ type: "GET_CURRENT_TASK" });

  if (response?.ok && response.task) {
    state.task = response.task;
    return response.task;
  }

  if (response?.error?.code === "TASK_NOT_FOUND") {
    if (!silentMissing) {
      state.task = null;
    }

    return null;
  }

  if (!silentMissing) {
    state.task = createTaskError(response?.error, state.task?.source ?? "webpage");
  }

  return null;
}

function stopTaskPolling(state) {
  if (state.pollTimerId) {
    window.clearInterval(state.pollTimerId);
    state.pollTimerId = 0;
  }
}

function shouldPollState(state) {
  return Boolean(state.localPhase) || isTaskInFlight(state.task);
}

function ensureTaskPolling(app, state) {
  if (!shouldPollState(state)) {
    stopTaskPolling(state);
    return;
  }

  if (state.pollTimerId) {
    return;
  }

  state.pollTimerId = window.setInterval(() => {
    void pollCurrentTask(app, state);
  }, TASK_POLL_INTERVAL_MS);
}

async function pollCurrentTask(app, state) {
  if (state.pollInFlight) {
    return;
  }

  state.pollInFlight = true;

  try {
    const task = await refreshCurrentTask(state, { silentMissing: true });

    if (task?.status) {
      state.localPhase = null;
    }

    if (!shouldPollState(state)) {
      stopTaskPolling(state);
    }

    renderApp(app, state);
  } finally {
    state.pollInFlight = false;
  }
}

function resetMessagesForNewTask(state) {
  state.task = null;
  state.uploadProgressMessage = "";
  state.uploadErrorMessage = "";
  state.actionFeedbackMessage = "";
  state.actionFeedbackTone = "success";
}

function waitForVideoEvent(video, eventNames, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;

    const cleanup = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }

      for (const eventName of eventNames) {
        video.removeEventListener(eventName, onReady);
      }

      video.removeEventListener("error", onError);
    };

    const onReady = () => {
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
      reject(new Error("Video loading failed."));
    };

    for (const eventName of eventNames) {
      video.addEventListener(eventName, onReady, { once: true });
    }

    video.addEventListener("error", onError, { once: true });

    timeoutId = window.setTimeout(() => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      reject(new Error("Video loading timed out."));
    }, timeoutMs);
  });
}

async function ensureFrameReady(video) {
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    return;
  }

  await waitForVideoEvent(video, ["loadeddata", "canplay"], VIDEO_LOAD_TIMEOUT_MS);
}

async function loadVideoFromFile(file) {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");

  video.preload = "metadata";
  video.muted = true;
  video.playsInline = true;
  video.src = objectUrl;
  video.style.display = "none";
  document.body.append(video);

  try {
    if (
      !Number.isFinite(video.videoWidth) ||
      video.videoWidth <= 0 ||
      !Number.isFinite(video.videoHeight) ||
      video.videoHeight <= 0
    ) {
      await waitForVideoEvent(
        video,
        ["loadeddata", "canplay"],
        VIDEO_LOAD_TIMEOUT_MS,
      );
    }

    await ensureFrameReady(video);

    return { video, objectUrl };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    video.remove();
    throw error;
  }
}

function clampTimestamp(timestamp, durationSeconds) {
  if (!Number.isFinite(timestamp) || timestamp < 0) {
    return 0;
  }

  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return timestamp;
  }

  return Math.min(timestamp, Math.max(0, durationSeconds - 0.01));
}

async function seekVideo(video, timestamp) {
  const targetTime = clampTimestamp(timestamp, video.duration);

  if (Math.abs(video.currentTime - targetTime) < 0.05) {
    await ensureFrameReady(video);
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
    }, SEEK_TIMEOUT_MS);

    try {
      video.currentTime = targetTime;
    } catch (error) {
      settled = true;
      cleanup();
      reject(error);
    }
  });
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

function buildUploadMetadata(file, video) {
  const durationSeconds = Number.isFinite(video.duration)
    ? Math.round(video.duration * 10) / 10
    : 0;

  return {
    source: "upload",
    fileName: file.name,
    durationSeconds,
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
  };
}

async function sampleFramesFromVideo(video) {
  const sampleTimes = pickSampleTimes(video.duration, MAX_FRAMES);
  const fallbackTimes = sampleTimes.length ? sampleTimes : [0];
  const rawFrames = [];

  for (const timestamp of fallbackTimes) {
    await seekVideo(video, timestamp);
    rawFrames.push({
      timestamp,
      dataUrl: captureFrame(video),
    });
  }

  return limitFrameDataUrls(rawFrames, MAX_FRAMES);
}

function focusUploadInput(app) {
  app.fileInput?.focus();
  app.fileInput?.click();
}

async function openSettingsPage() {
  try {
    if (chrome?.runtime?.openOptionsPage) {
      const maybePromise = chrome.runtime.openOptionsPage();

      if (maybePromise && typeof maybePromise.then === "function") {
        await maybePromise;
      }

      return true;
    }
  } catch {
    // Fall back to opening the raw options page URL below.
  }

  const optionsUrl = chrome?.runtime?.getURL
    ? chrome.runtime.getURL(OPTIONS_PAGE_PATH)
    : `../options/options.html`;

  try {
    if (chrome?.tabs?.create) {
      chrome.tabs.create({ url: optionsUrl });
      return true;
    }
  } catch {
    // Fall back to window.open when tab creation is unavailable.
  }

  window.open(optionsUrl, "_blank", "noopener");
  return true;
}

async function copyTextToClipboard(text, fallbackElement) {
  if (!text || !fallbackElement) {
    return false;
  }

  if (navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to the hidden textarea path below.
    }
  }

  fallbackElement.value = text;
  fallbackElement.focus();
  fallbackElement.select();
  fallbackElement.setSelectionRange(0, text.length);

  const copied = document.execCommand?.("copy") ?? false;

  fallbackElement.blur();
  fallbackElement.value = "";
  return copied;
}

async function settleAnalysisResponse(app, state, response, source, metadata = {}) {
  state.localPhase = null;

  if (response?.ok && response.task) {
    state.task = response.task;
  } else {
    const refreshedTask = await refreshCurrentTask(state, { silentMissing: true });

    if (!refreshedTask) {
      state.task = createTaskError(response?.error, source, metadata);
    }
  }

  if (source === "upload" && state.task?.status === TASK_STATUSES.COMPLETE) {
    state.uploadProgressMessage = "分析已完成。";
  }

  renderApp(app, state);
  ensureTaskPolling(app, state);
}

async function handleAnalyzeCurrentPage(app, state) {
  const viewModel = createViewModel({
    task: state.task,
    localPhase: state.localPhase,
    settingsStatus: state.settingsStatus,
  });

  if (viewModel.primaryAction === "openSettings") {
    await openSettingsPage();
    return;
  }

  if (isBusyState(state)) {
    return;
  }

  resetMessagesForNewTask(state);
  state.localPhase = {
    mode: TASK_STATUSES.EXTRACTING,
    source: "webpage",
    message: "正在从当前网页提取可访问的视频帧，请稍候...",
  };
  renderApp(app, state);
  ensureTaskPolling(app, state);

  const response = await sendRuntimeMessage({ type: "ANALYZE_ACTIVE_TAB" });
  await settleAnalysisResponse(app, state, response, "webpage");
}

async function handleUploadAnalysis(app, state) {
  const file = app.fileInput?.files?.[0] ?? null;

  state.uploadErrorMessage = "";
  state.actionFeedbackMessage = "";

  if (!file) {
    state.uploadErrorMessage = "请先选择一个视频文件。";
    renderApp(app, state);
    return;
  }

  if (!isSupportedVideoFile(file)) {
    state.uploadErrorMessage = getErrorInfo("UNSUPPORTED_LOCAL_FILE").message;
    renderApp(app, state);
    return;
  }

  resetMessagesForNewTask(state);
  state.localPhase = {
    mode: TASK_STATUSES.EXTRACTING,
    source: "upload",
    message: "正在读取本地视频并准备抽帧...",
  };
  state.uploadProgressMessage = "正在读取本地视频...";
  renderApp(app, state);

  let video = null;
  let objectUrl = "";
  let metadata = {
    source: "upload",
    fileName: file.name,
  };

  try {
    const loadedVideo = await loadVideoFromFile(file);
    video = loadedVideo.video;
    objectUrl = loadedVideo.objectUrl;

    state.localPhase = {
      mode: TASK_STATUSES.EXTRACTING,
      source: "upload",
      message: "正在抽取关键帧...",
    };
    state.uploadProgressMessage = "正在抽取关键帧...";
    renderApp(app, state);

    const frames = await sampleFramesFromVideo(video);

    if (!frames.length) {
      throw new Error(getErrorInfo("FRAME_EXTRACTION_FAILED").message);
    }

    metadata = buildUploadMetadata(file, video);

    URL.revokeObjectURL(objectUrl);
    objectUrl = "";
    video.remove();
    video = null;

    state.localPhase = {
      mode: TASK_STATUSES.CALLING_API,
      source: "upload",
      message: "关键帧已准备，正在发送给 AI 分析...",
    };
    state.uploadProgressMessage = "关键帧已准备，正在发送给 AI 分析...";
    renderApp(app, state);
    ensureTaskPolling(app, state);

    const response = await sendRuntimeMessage({
      type: "ANALYZE_UPLOAD_FRAMES",
      frames,
      metadata,
    });

    await settleAnalysisResponse(app, state, response, "upload", metadata);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);

    state.localPhase = null;
    state.uploadProgressMessage = "";
    state.uploadErrorMessage = detail || getErrorInfo("FRAME_EXTRACTION_FAILED").message;
    state.task = createTaskError(
      createAppError("FRAME_EXTRACTION_FAILED", detail),
      "upload",
      metadata,
    );
    renderApp(app, state);
    ensureTaskPolling(app, state);
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }

    if (video) {
      video.remove();
    }
  }
}

async function handleCopyPrompt(app, state) {
  const text = getPreferredPromptText(state.task?.result);

  if (!text) {
    state.actionFeedbackMessage = "当前还没有可复制的提示词。";
    state.actionFeedbackTone = "error";
    renderApp(app, state);
    return;
  }

  const copied = await copyTextToClipboard(text, app.clipboardFallback);

  state.actionFeedbackMessage = copied
    ? "完整提示词已复制到剪贴板。"
    : "复制失败，请稍后重试。";
  state.actionFeedbackTone = copied ? "success" : "error";
  renderApp(app, state);
}

async function handleErrorNextAction(app, state) {
  const nextAction = app.errorNextActionButton?.dataset.nextAction ?? "";

  switch (nextAction) {
    case "openSettings":
    case "checkApiKey":
      await openSettingsPage();
      return;

    case "tryUpload":
      focusUploadInput(app);
      return;

    case "retry":
      if (state.task?.source === "upload") {
        focusUploadInput(app);
        return;
      }

      await handleAnalyzeCurrentPage(app, state);
      return;

    default:
      return;
  }
}

function bindEvents(app, state) {
  const analyzePage = () => {
    void handleAnalyzeCurrentPage(app, state);
  };
  const focusUpload = () => {
    focusUploadInput(app);
  };
  const openSettings = () => {
    void openSettingsPage();
  };

  app.analyzePageButton.addEventListener("click", analyzePage);
  app.railAnalyzeButton.addEventListener("click", analyzePage);
  app.reanalyzeButton.addEventListener("click", analyzePage);
  app.uploadStartButton.addEventListener("click", () => {
    void handleUploadAnalysis(app, state);
  });
  app.copyPromptButton.addEventListener("click", () => {
    void handleCopyPrompt(app, state);
  });
  app.focusUploadButton.addEventListener("click", focusUpload);
  app.railUploadButton.addEventListener("click", focusUpload);
  app.openSettingsButton.addEventListener("click", openSettings);
  app.railSettingsButton.addEventListener("click", openSettings);
  app.errorNextActionButton.addEventListener("click", () => {
    void handleErrorNextAction(app, state);
  });
  app.fileInput.addEventListener("change", () => {
    const file = app.fileInput.files?.[0] ?? null;

    state.uploadErrorMessage = "";
    state.actionFeedbackMessage = "";
    state.uploadProgressMessage = file ? `已选择文件：${file.name}` : "";
    renderApp(app, state);
  });
}

async function initializeResultPage() {
  const app = getAppElements();

  if (
    !app.surface ||
    !app.fileInput ||
    !app.analyzePageButton ||
    !app.uploadStartButton
  ) {
    return;
  }

  const state = createInitialState();

  bindEvents(app, state);

  await Promise.all([
    loadSettingsStatus(state),
    refreshCurrentTask(state, { silentMissing: true }),
  ]);

  renderApp(app, state);
  ensureTaskPolling(app, state);
}

if (typeof document !== "undefined") {
  void initializeResultPage();
}
