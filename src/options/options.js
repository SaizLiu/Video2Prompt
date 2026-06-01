import { DEFAULT_SYSTEM_PROMPT } from "../shared/default-system-prompt.js";
import { getErrorInfo } from "../shared/errors.js";
import {
  redactApiKey,
  toStoredSettings,
  validateSettings,
} from "../shared/settings.js";

const STORAGE_KEYS = ["apiBaseUrl", "apiKey", "modelName", "systemPrompt"];
const LOCALIZED_MESSAGES = {
  MISSING_API_KEY: "请输入 API Key。",
  MISSING_MODEL: "请输入模型名称。",
  INVALID_BASE_URL: "请输入有效的 http 或 https API Base URL。",
};
const STATUS_BADGE_MESSAGES = {
  loading: "正在加载设置",
  idle: "等待配置更新",
  ready: "配置已就绪",
};
const TEST_CONNECTION_IDLE_LABEL = "测试连接";
const TEST_CONNECTION_PENDING_LABEL = "测试中...";
const TEST_CONNECTION_SUCCESS_MESSAGE = "连接测试成功。";
const TEST_CONNECTION_UNAVAILABLE_MESSAGE =
  "测试连接暂时不可用：当前版本的后台服务尚未返回测试结果。";

function getStorageArea() {
  return globalThis.chrome?.storage?.local ?? null;
}

function getRuntime() {
  return globalThis.chrome?.runtime ?? null;
}

function createConnectionFailure(code, detail, source = "response") {
  return {
    ok: false,
    error: {
      code,
      detail,
      source,
    },
  };
}

function loadStoredSettings() {
  const storageArea = getStorageArea();

  if (!storageArea) {
    return Promise.resolve({
      apiBaseUrl: "",
      apiKey: "",
      modelName: "",
      systemPrompt: "",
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

function saveStoredSettings(settings) {
  const storageArea = getStorageArea();

  if (!storageArea) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    storageArea.set(settings, resolve);
  });
}

function sendRuntimeMessage(message) {
  const runtime = getRuntime();

  if (!runtime?.sendMessage) {
    return Promise.resolve(
      createConnectionFailure(
        "API_TEST_FAILED",
        "chrome.runtime.sendMessage is unavailable.",
        "transport",
      ),
    );
  }

  return new Promise((resolve) => {
    let isSettled = false;

    const settle = (response) => {
      if (isSettled) {
        return;
      }

      isSettled = true;
      resolve(response);
    };

    const handleResponse = (response) => {
      const runtimeErrorMessage = globalThis.chrome?.runtime?.lastError?.message;

      if (runtimeErrorMessage) {
        settle(
          createConnectionFailure(
            "API_TEST_FAILED",
            runtimeErrorMessage,
            "transport",
          ),
        );
        return;
      }

      if (response === undefined) {
        settle(
          createConnectionFailure(
            "API_TEST_FAILED",
            "No response was received from the background service worker.",
            "transport",
          ),
        );
        return;
      }

      settle(response);
    };

    try {
      const maybePromise = runtime.sendMessage(message, handleResponse);

      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(handleResponse).catch((error) => {
          settle(
            createConnectionFailure(
              "API_TEST_FAILED",
              error instanceof Error ? error.message : String(error),
              "transport",
            ),
          );
        });
      }
    } catch (error) {
      settle(
        createConnectionFailure(
          "API_TEST_FAILED",
          error instanceof Error ? error.message : String(error),
          "transport",
        ),
      );
    }
  });
}

function getAppElements() {
  return {
    form: document.querySelector("#settings-form"),
    statusBadge: document.querySelector("#status-badge"),
    apiBaseUrlInput: document.querySelector("#apiBaseUrl"),
    apiKeyInput: document.querySelector("#apiKey"),
    modelNameInput: document.querySelector("#modelName"),
    systemPromptInput: document.querySelector("#systemPrompt"),
    saveButton: document.querySelector("#save-button"),
    testConnectionButton: document.querySelector("#test-button"),
    resetPromptButton: document.querySelector("#reset-prompt-button"),
    clearKeyButton: document.querySelector("#clear-key-button"),
    validationMessage: document.querySelector("#validation-message"),
    connectionMessage: document.querySelector("#connection-message"),
    savedKeyStatus: document.querySelector("#saved-key-status"),
    promptStatus: document.querySelector("#prompt-status"),
  };
}

function setStatusBadge(app, message, tone = "neutral") {
  if (!app.statusBadge) {
    return;
  }

  app.statusBadge.textContent = message;
  app.statusBadge.dataset.tone = tone;
}

function showMessage(element, message, tone = "info") {
  if (!element) {
    return;
  }

  element.textContent = message;
  element.hidden = !message;
  element.dataset.tone = tone;
}

function getLocalizedValidationMessage(validationResult) {
  return LOCALIZED_MESSAGES[validationResult.code] ?? validationResult.message;
}

function resolveEditableSystemPrompt(settings = {}) {
  const systemPrompt = typeof settings.systemPrompt === "string"
    ? settings.systemPrompt.trim()
    : "";

  return systemPrompt || DEFAULT_SYSTEM_PROMPT;
}

function isUsingDefaultSystemPrompt(systemPrompt = "") {
  return systemPrompt.trim() === DEFAULT_SYSTEM_PROMPT.trim();
}

function updateSavedKeyStatus(app, apiKey) {
  const redactedKey = redactApiKey(apiKey);

  app.savedKeyStatus.textContent = redactedKey
    ? `已保存 API Key：${redactedKey}`
    : "当前未保存 API Key";
}

function updatePromptStatus(app) {
  const currentText = app.systemPromptInput.value.trim();

  app.promptStatus.textContent = isUsingDefaultSystemPrompt(currentText)
    ? "当前使用默认系统提示词"
    : "当前使用自定义系统提示词";
}

function syncInputsFromSettings(app, settings) {
  app.apiBaseUrlInput.value = settings.apiBaseUrl;
  app.apiKeyInput.value = "";
  app.modelNameInput.value = settings.modelName;
  app.systemPromptInput.value = resolveEditableSystemPrompt(settings);
  updateSavedKeyStatus(app, settings.apiKey);
  updatePromptStatus(app);
}

function readFormValues(app) {
  return {
    apiBaseUrl: app.apiBaseUrlInput.value,
    apiKey: app.apiKeyInput.value,
    modelName: app.modelNameInput.value,
    systemPrompt: app.systemPromptInput.value,
  };
}

export function buildTestConnectionMessage(formValues, currentSettings = {}) {
  const nextSettings = toStoredSettings(formValues, currentSettings);
  const validationResult = validateSettings(nextSettings);

  if (!validationResult.ok) {
    return validationResult;
  }

  return {
    ok: true,
    settings: validationResult.value,
    message: {
      type: "TEST_API_CONNECTION",
      settings: validationResult.value,
    },
  };
}

async function persistValidatedSettings(app, currentSettings, successMessage = "") {
  const nextSettings = toStoredSettings(readFormValues(app), currentSettings);
  const validationResult = validateSettings(nextSettings);

  if (!validationResult.ok) {
    showMessage(
      app.validationMessage,
      getLocalizedValidationMessage(validationResult),
      "error",
    );
    setStatusBadge(app, "配置存在缺失项", "warning");
    return {
      ok: false,
      currentSettings,
    };
  }

  await saveStoredSettings(validationResult.value);
  syncInputsFromSettings(app, validationResult.value);
  showMessage(
    app.validationMessage,
    successMessage,
    successMessage ? "success" : "info",
  );
  setStatusBadge(app, STATUS_BADGE_MESSAGES.ready, "success");

  return {
    ok: true,
    currentSettings: validationResult.value,
  };
}

export function getConnectionFeedback(result) {
  if (result?.ok === true || result?.success === true) {
    return {
      message: TEST_CONNECTION_SUCCESS_MESSAGE,
      state: "success",
    };
  }

  if (result?.error?.source === "transport") {
    return {
      message: TEST_CONNECTION_UNAVAILABLE_MESSAGE,
      state: "error",
    };
  }

  if (typeof result?.error?.code === "string") {
    const baseMessage = getErrorInfo(result.error.code).message;
    const detail = typeof result.error.detail === "string"
      ? result.error.detail.trim()
      : "";

    return {
      message: detail ? `${baseMessage}\n${detail}` : baseMessage,
      state: "error",
    };
  }

  return {
    message: getErrorInfo("API_INVALID_RESPONSE").message,
    state: "error",
  };
}

async function initializeOptionsPage() {
  const app = getAppElements();

  if (
    !app.form
    || !app.statusBadge
    || !app.apiBaseUrlInput
    || !app.apiKeyInput
    || !app.modelNameInput
    || !app.systemPromptInput
    || !app.validationMessage
    || !app.connectionMessage
    || !app.savedKeyStatus
    || !app.promptStatus
    || !app.testConnectionButton
    || !app.clearKeyButton
    || !app.resetPromptButton
  ) {
    return;
  }

  setStatusBadge(app, STATUS_BADGE_MESSAGES.loading, "neutral");

  let currentSettings = await loadStoredSettings();
  syncInputsFromSettings(app, currentSettings);
  setStatusBadge(
    app,
    currentSettings.apiBaseUrl && currentSettings.modelName && currentSettings.apiKey
      ? STATUS_BADGE_MESSAGES.ready
      : STATUS_BADGE_MESSAGES.idle,
    currentSettings.apiBaseUrl && currentSettings.modelName && currentSettings.apiKey
      ? "success"
      : "neutral",
  );

  app.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    showMessage(app.connectionMessage, "");

    const persistResult = await persistValidatedSettings(
      app,
      currentSettings,
      "设置已保存。",
    );

    if (!persistResult.ok) {
      return;
    }

    currentSettings = persistResult.currentSettings;
  });

  app.systemPromptInput.addEventListener("input", () => {
    updatePromptStatus(app);
  });

  app.resetPromptButton.addEventListener("click", () => {
    app.systemPromptInput.value = DEFAULT_SYSTEM_PROMPT;
    updatePromptStatus(app);
    showMessage(
      app.validationMessage,
      "默认系统提示词已恢复，保存后生效。",
      "info",
    );
    setStatusBadge(app, "默认提示词已载入", "neutral");
  });

  app.clearKeyButton.addEventListener("click", async () => {
    showMessage(app.connectionMessage, "");

    const nextSettings = {
      apiBaseUrl: currentSettings.apiBaseUrl,
      apiKey: "",
      modelName: currentSettings.modelName,
      systemPrompt: currentSettings.systemPrompt,
    };

    await saveStoredSettings(nextSettings);
    currentSettings = nextSettings;
    syncInputsFromSettings(app, currentSettings);
    showMessage(app.validationMessage, "API Key 已清除。", "success");
    setStatusBadge(app, STATUS_BADGE_MESSAGES.idle, "warning");
  });

  app.testConnectionButton.addEventListener("click", async () => {
    showMessage(app.connectionMessage, "");

    const connectionInput = buildTestConnectionMessage(
      readFormValues(app),
      currentSettings,
    );

    if (!connectionInput.ok) {
      showMessage(
        app.validationMessage,
        getLocalizedValidationMessage(connectionInput),
        "error",
      );
      setStatusBadge(app, "配置存在缺失项", "warning");
      return;
    }
    app.testConnectionButton.disabled = true;
    app.testConnectionButton.textContent = TEST_CONNECTION_PENDING_LABEL;
    setStatusBadge(app, "正在测试连接", "neutral");

    try {
      const response = await sendRuntimeMessage(connectionInput.message);
      const feedback = getConnectionFeedback(response);

      showMessage(app.connectionMessage, feedback.message, feedback.state);
      setStatusBadge(
        app,
        feedback.state === "success" ? "连接测试成功" : "连接测试失败",
        feedback.state === "success" ? "success" : "error",
      );
    } finally {
      app.testConnectionButton.disabled = false;
      app.testConnectionButton.textContent = TEST_CONNECTION_IDLE_LABEL;
    }
  });
}

if (typeof document !== "undefined") {
  void initializeOptionsPage();
}
