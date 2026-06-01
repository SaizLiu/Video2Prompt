const INVALID_BASE_URL_RESULT = {
  ok: false,
  code: "INVALID_BASE_URL",
  message: "API Base URL must be a valid http or https URL.",
};

function asTrimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function trimChatCompletionsSuffix(pathname) {
  return pathname.replace(/\/chat\/completions\/?$/i, "");
}

export function normalizeBaseUrl(input) {
  const trimmedInput = asTrimmedString(input);

  if (!trimmedInput) {
    return null;
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(trimmedInput);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return null;
  }

  const normalizedPath = trimChatCompletionsSuffix(
    parsedUrl.pathname.replace(/\/+$/, ""),
  );
  const normalizedBaseUrl = `${parsedUrl.origin}${normalizedPath}`;

  return normalizedBaseUrl || null;
}

export function buildChatCompletionsUrl(baseUrl) {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);

  if (!normalizedBaseUrl) {
    return null;
  }

  return `${normalizedBaseUrl}/chat/completions`;
}

export function toStoredSettings(formValues = {}, currentSettings = {}) {
  const trimmedApiKey = asTrimmedString(formValues.apiKey);
  const trimmedSystemPrompt = asTrimmedString(formValues.systemPrompt);

  return {
    apiBaseUrl: normalizeBaseUrl(formValues.apiBaseUrl),
    apiKey: trimmedApiKey || asTrimmedString(currentSettings.apiKey),
    modelName: asTrimmedString(formValues.modelName),
    systemPrompt: trimmedSystemPrompt,
  };
}

export function validateSettings(settings = {}) {
  const storedSettings = toStoredSettings(settings);

  if (!storedSettings.apiKey) {
    return {
      ok: false,
      code: "MISSING_API_KEY",
      message: "API Key is required.",
    };
  }

  if (!storedSettings.modelName) {
    return {
      ok: false,
      code: "MISSING_MODEL",
      message: "Model Name is required.",
    };
  }

  if (!storedSettings.apiBaseUrl) {
    return INVALID_BASE_URL_RESULT;
  }

  return {
    ok: true,
    value: storedSettings,
  };
}

export function redactApiKey(apiKey) {
  const trimmedApiKey = asTrimmedString(apiKey);

  if (!trimmedApiKey) {
    return "";
  }

  const visibleSuffixLength = trimmedApiKey.length <= 1
    ? 0
    : trimmedApiKey.length <= 4
      ? 1
      : 4;
  if (visibleSuffixLength === 0) {
    return "****";
  }
  const visibleSuffix = trimmedApiKey.slice(-visibleSuffixLength);

  return `****${visibleSuffix}`;
}
