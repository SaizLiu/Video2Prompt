import {
  buildTestConnectionRequest,
  postChatCompletion,
} from "../shared/api-client.js";
import { createAppError } from "../shared/errors.js";
import { limitFrameDataUrls } from "../shared/frame-plan.js";
import { buildVideoPromptRequest } from "../shared/prompt-builder.js";
import { parsePromptResult } from "../shared/result-parser.js";
import { validateSettings } from "../shared/settings.js";
import {
  isMissingReceiverErrorMessage,
  pickTargetTabId,
} from "../shared/tab-targeting.js";

const CONTEXT_MENU_ID = "video2prompt.analyze-video";
const CONTEXT_MENU_TITLE = "\u53cd\u63a8\u89c6\u9891\u63d0\u793a\u8bcd";
const RESULT_PAGE_PATH = "src/result/result.html";
const STORAGE_KEYS = ["apiBaseUrl", "apiKey", "modelName", "systemPrompt"];
const ANALYZE_PAGE_VIDEO = "ANALYZE_PAGE_VIDEO";
const TASK_STATUSES = {
  IDLE: "idle",
  EXTRACTING: "extracting",
  CALLING_API: "calling-api",
  COMPLETE: "complete",
  ERROR: "error",
};

const tasksById = new Map();

let currentTaskId = null;
let activeAnalysisPromise = null;
let lastTargetTabId = null;

function wrapError(error) {
  return {
    ok: false,
    error,
  };
}

function toAppError(result, fallbackCode = "API_TEST_FAILED") {
  if (result?.error?.code) {
    return createAppError(
      result.error.code,
      result.error.detail ?? result.error.message,
    );
  }

  return createAppError(
    result?.code ?? fallbackCode,
    result?.detail ?? result?.message,
  );
}

function createTaskId() {
  return `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createTaskState(source, metadata = {}) {
  return {
    taskId: createTaskId(),
    status: TASK_STATUSES.IDLE,
    source,
    metadata: { ...metadata },
    frames: [],
    result: null,
    error: null,
  };
}

function setCurrentTask(task) {
  currentTaskId = task.taskId;
  tasksById.set(task.taskId, task);
  return task;
}

function getCurrentTask() {
  return currentTaskId ? tasksById.get(currentTaskId) ?? null : null;
}

function updateTask(taskId, updates) {
  const existingTask = tasksById.get(taskId);

  if (!existingTask) {
    return null;
  }

  const nextTask = {
    ...existingTask,
    ...updates,
    metadata: updates.metadata ?? existingTask.metadata,
    frames: updates.frames ?? existingTask.frames,
    result: updates.result ?? existingTask.result,
    error: updates.error ?? existingTask.error,
  };

  tasksById.set(taskId, nextTask);
  return nextTask;
}

function clearTaskResultFields(taskId) {
  return updateTask(taskId, {
    result: null,
    error: null,
  });
}

function getStorageArea() {
  return globalThis.chrome?.storage?.local ?? null;
}

function getStoredSettings() {
  const storageArea = getStorageArea();

  if (!storageArea) {
    return Promise.resolve({
      apiBaseUrl: "",
      apiKey: "",
      modelName: "",
    });
  }

  return new Promise((resolve) => {
    storageArea.get(STORAGE_KEYS, (settings) => {
      resolve({
        apiBaseUrl: typeof settings.apiBaseUrl === "string" ? settings.apiBaseUrl : "",
        apiKey: typeof settings.apiKey === "string" ? settings.apiKey : "",
        modelName: typeof settings.modelName === "string" ? settings.modelName : "",
        systemPrompt: typeof settings.systemPrompt === "string" ? settings.systemPrompt : "",
      });
    });
  });
}

async function getValidatedSettings() {
  const storedSettings = await getStoredSettings();
  const validationResult = validateSettings(storedSettings);

  if (!validationResult.ok) {
    return wrapError(
      createAppError("API_NOT_CONFIGURED", validationResult.message),
    );
  }

  return {
    ok: true,
    settings: validationResult.value,
  };
}

function sendTabMessage(tabId, message) {
  return new Promise((resolve, reject) => {
    try {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        const runtimeError = chrome.runtime.lastError;

        if (runtimeError) {
          reject(new Error(runtimeError.message));
          return;
        }

        resolve(response);
      });
    } catch (error) {
      reject(error);
    }
  });
}

function queryActiveTab() {
  return new Promise((resolve, reject) => {
    try {
      chrome.tabs.query(
        {
          active: true,
          lastFocusedWindow: true,
        },
        (tabs) => {
          const runtimeError = chrome.runtime.lastError;

          if (runtimeError) {
            reject(new Error(runtimeError.message));
            return;
          }

          resolve(Array.isArray(tabs) ? tabs : []);
        },
      );
    } catch (error) {
      reject(error);
    }
  });
}

function getExtensionBaseUrl() {
  return chrome.runtime.getURL("");
}

function injectContentScript(tabId) {
  return new Promise((resolve, reject) => {
    try {
      chrome.scripting.executeScript(
        {
          target: { tabId },
          files: ["src/content/content-script.js"],
        },
        () => {
          const runtimeError = chrome.runtime.lastError;

          if (runtimeError) {
            reject(new Error(runtimeError.message));
            return;
          }

          resolve();
        },
      );
    } catch (error) {
      reject(error);
    }
  });
}

function createResultPageTab() {
  return new Promise((resolve, reject) => {
    try {
      chrome.tabs.create(
        {
          url: chrome.runtime.getURL(RESULT_PAGE_PATH),
        },
        (tab) => {
          const runtimeError = chrome.runtime.lastError;

          if (runtimeError) {
            reject(new Error(runtimeError.message));
            return;
          }

          resolve(tab);
        },
      );
    } catch (error) {
      reject(error);
    }
  });
}

async function openResultSurface(tab = {}) {
  if (chrome.sidePanel?.open) {
    try {
      if (Number.isFinite(tab.id)) {
        await chrome.sidePanel.open({ tabId: tab.id });
        return;
      }

      if (Number.isFinite(tab.windowId)) {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        return;
      }
    } catch {
      // Fall back to the result page tab when side panel open fails.
    }
  }

  await createResultPageTab();
}

function createTaskResponse(task) {
  return {
    ok: true,
    task,
  };
}

function createTaskErrorResponse(code, detail) {
  return wrapError(createAppError(code, detail));
}

function normalizeFrames(frames) {
  return limitFrameDataUrls(Array.isArray(frames) ? frames : []);
}

function summarizeFrames(frames) {
  return frames.map((frame) => ({
    ...(Number.isFinite(frame?.timestamp) ? { timestamp: frame.timestamp } : {}),
    ...(Number.isFinite(frame?.timestampMs) ? { timestampMs: frame.timestampMs } : {}),
    hasDataUrl: Boolean(frame?.dataUrl),
  }));
}

async function callPromptApi({ taskId, settings, frames, metadata }) {
  const usableFrames = normalizeFrames(frames);
  const frameSummaries = summarizeFrames(usableFrames);

  if (!usableFrames.length) {
    const error = createAppError("FRAME_EXTRACTION_FAILED");
    updateTask(taskId, {
      status: TASK_STATUSES.ERROR,
      frames: [],
      error,
    });
    return wrapError(error);
  }

  updateTask(taskId, {
    status: TASK_STATUSES.CALLING_API,
    metadata,
    frames: frameSummaries,
    result: null,
    error: null,
  });

  const requestBody = buildVideoPromptRequest({
    settings,
    frames: usableFrames,
    metadata,
  });
  const apiTextResult = await postChatCompletion({
    settings,
    body: requestBody,
  });

  if (typeof apiTextResult !== "string") {
    const error = toAppError(apiTextResult);
    updateTask(taskId, {
      status: TASK_STATUSES.ERROR,
      error,
    });
    return wrapError(error);
  }

  const parsedResult = parsePromptResult(apiTextResult);

  if (!parsedResult.ok) {
    const error = toAppError(parsedResult, "API_INVALID_RESPONSE");
    updateTask(taskId, {
      status: TASK_STATUSES.ERROR,
      error,
    });
    return wrapError(error);
  }

  const completedTask = updateTask(taskId, {
    status: TASK_STATUSES.COMPLETE,
    metadata,
    frames: frameSummaries,
    result: parsedResult,
    error: null,
  });

  return createTaskResponse(completedTask);
}

async function analyzeWebpageVideo(tabId) {
  const initialTask = setCurrentTask(
    createTaskState("webpage", {
      source: "webpage",
    }),
  );

  updateTask(initialTask.taskId, {
    status: TASK_STATUSES.EXTRACTING,
  });

  const settingsResult = await getValidatedSettings();

  if (!settingsResult.ok) {
    updateTask(initialTask.taskId, {
      status: TASK_STATUSES.ERROR,
      error: settingsResult.error,
    });
    return settingsResult;
  }

  let pageAnalysisResult;

  try {
    pageAnalysisResult = await sendTabMessage(tabId, {
      type: ANALYZE_PAGE_VIDEO,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    if (isMissingReceiverErrorMessage(errorMessage)) {
      try {
        await injectContentScript(tabId);
        pageAnalysisResult = await sendTabMessage(tabId, {
          type: ANALYZE_PAGE_VIDEO,
        });
      } catch (retryError) {
        const taskError = createAppError(
          "NO_VIDEO_FOUND",
          retryError instanceof Error ? retryError.message : String(retryError),
        );
        updateTask(initialTask.taskId, {
          status: TASK_STATUSES.ERROR,
          error: taskError,
        });
        return wrapError(taskError);
      }
    } else {
      const taskError = createAppError("NO_VIDEO_FOUND", errorMessage);
      updateTask(initialTask.taskId, {
        status: TASK_STATUSES.ERROR,
        error: taskError,
      });
      return wrapError(taskError);
    }
  }

  if (!pageAnalysisResult?.ok) {
    const taskError = toAppError(pageAnalysisResult, "NO_VIDEO_FOUND");
    updateTask(initialTask.taskId, {
      status: TASK_STATUSES.ERROR,
      error: taskError,
    });
    return wrapError(taskError);
  }

  return callPromptApi({
    taskId: initialTask.taskId,
    settings: settingsResult.settings,
    frames: pageAnalysisResult.frames,
    metadata: {
      source: "webpage",
      ...pageAnalysisResult.metadata,
    },
  });
}

async function analyzeUploadedFrames({ frames, metadata }) {
  const initialTask = setCurrentTask(
    createTaskState("upload", {
      source: "upload",
      ...(metadata && typeof metadata === "object" ? metadata : {}),
    }),
  );

  clearTaskResultFields(initialTask.taskId);

  const settingsResult = await getValidatedSettings();

  if (!settingsResult.ok) {
    updateTask(initialTask.taskId, {
      status: TASK_STATUSES.ERROR,
      error: settingsResult.error,
    });
    return settingsResult;
  }

  return callPromptApi({
    taskId: initialTask.taskId,
    settings: settingsResult.settings,
    frames,
    metadata: {
      source: "upload",
      ...(metadata && typeof metadata === "object" ? metadata : {}),
    },
  });
}

async function withAnalysisLock(runAnalysis) {
  if (activeAnalysisPromise) {
    return createTaskErrorResponse("ANALYSIS_IN_PROGRESS");
  }

  activeAnalysisPromise = (async () => runAnalysis())();

  try {
    return await activeAnalysisPromise;
  } finally {
    activeAnalysisPromise = null;
  }
}

async function resolveTargetTabId(message = {}) {
  const tabs = await queryActiveTab();
  const activeTab = tabs.find((tab) => Number.isFinite(tab.id)) ?? null;
  const tabId = pickTargetTabId({
    requestedTabId: message.tabId,
    lastTargetTabId,
    activeTab,
    extensionBaseUrl: getExtensionBaseUrl(),
  });

  if (Number.isFinite(tabId)) {
    lastTargetTabId = tabId;
  }

  return tabId;
}

async function handleAnalyzeActiveTab(message = {}) {
  const tabId = await resolveTargetTabId(message);

  if (!Number.isFinite(tabId)) {
    return createTaskErrorResponse(
      "NO_VIDEO_FOUND",
      "No target tab was available for analysis.",
    );
  }

  return withAnalysisLock(() => analyzeWebpageVideo(tabId));
}

async function handleAnalyzeUploadFrames(message = {}) {
  return withAnalysisLock(() => analyzeUploadedFrames(message));
}

function getValidationResultFromMessageSettings(message = {}) {
  const settingsOverride = message?.settings;

  if (!settingsOverride || typeof settingsOverride !== "object") {
    return null;
  }

  const validationResult = validateSettings(settingsOverride);

  if (!validationResult.ok) {
    return wrapError(
      createAppError("API_NOT_CONFIGURED", validationResult.message),
    );
  }

  return {
    ok: true,
    settings: validationResult.value,
  };
}

async function handleTestApiConnection(message = {}) {
  const settingsResult =
    getValidationResultFromMessageSettings(message)
    ?? await getValidatedSettings();

  if (!settingsResult.ok) {
    return settingsResult;
  }

  const probeResult = await postChatCompletion({
    settings: settingsResult.settings,
    body: buildTestConnectionRequest(settingsResult.settings),
  });

  if (typeof probeResult !== "string") {
    return wrapError(toAppError(probeResult));
  }

  return { ok: true };
}

async function handleGetSettingsStatus() {
  const storedSettings = await getStoredSettings();
  const validationResult = validateSettings(storedSettings);

  return {
    ok: true,
    configured: validationResult.ok,
    settings: {
      apiBaseUrl: storedSettings.apiBaseUrl,
      modelName: storedSettings.modelName,
      hasApiKey: Boolean(storedSettings.apiKey),
    },
    ...(validationResult.ok
      ? {}
      : {
          error: createAppError(
            "API_NOT_CONFIGURED",
            validationResult.message,
          ),
        }),
  };
}

async function handleContextMenuClick(info, tab) {
  if (info.menuItemId !== CONTEXT_MENU_ID || !Number.isFinite(tab?.id)) {
    return;
  }

  lastTargetTabId = tab.id;
  await openResultSurface(tab);
  await handleAnalyzeActiveTab({ tabId: tab.id });
}

function createContextMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: CONTEXT_MENU_TITLE,
      contexts: ["video"],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  createContextMenu();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  void handleContextMenuClick(info, tab);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case "GET_CURRENT_TASK": {
        const currentTask = getCurrentTask();
        sendResponse(
          currentTask
            ? createTaskResponse(currentTask)
            : createTaskErrorResponse("TASK_NOT_FOUND"),
        );
        return;
      }

      case "ANALYZE_ACTIVE_TAB":
        sendResponse(await handleAnalyzeActiveTab(message));
        return;

      case "ANALYZE_UPLOAD_FRAMES":
        sendResponse(await handleAnalyzeUploadFrames(message));
        return;

      case "TEST_API_CONNECTION":
        sendResponse(await handleTestApiConnection(message));
        return;

      case "GET_SETTINGS_STATUS":
        sendResponse(await handleGetSettingsStatus());
        return;

      default:
        sendResponse(createTaskErrorResponse("TASK_NOT_FOUND"));
    }
  })().catch((error) => {
    sendResponse(
      createTaskErrorResponse(
        "API_TEST_FAILED",
        error instanceof Error ? error.message : String(error),
      ),
    );
  });

  return true;
});
