import { buildChatCompletionsUrl } from "./settings.js";

const TEST_CONNECTION_PROMPT = "Reply with OK.";

function createFailure(code, message, detail) {
  return {
    ok: false,
    code,
    message,
    ...(detail ? { detail } : {}),
  };
}

export function buildHeaders(apiKey) {
  return new Headers({
    "content-type": "application/json",
    authorization: `Bearer ${apiKey}`,
  });
}

function getModelName(settings = {}) {
  const modelName = typeof settings === "string"
    ? settings
    : settings.modelName ?? settings.model;

  return typeof modelName === "string" ? modelName.trim() : "";
}

function isQwenFamilyModel(settings = {}) {
  return /(^|\/)qwen[\w.-]*|tongyi|qwq/i.test(getModelName(settings));
}

function buildProviderRequestOptions(settings = {}) {
  if (isQwenFamilyModel(settings)) {
    return {
      chat_template_kwargs: {
        enable_thinking: false,
      },
      enable_thinking: false,
    };
  }

  return {};
}

export function buildTestConnectionRequest(settings = {}) {
  const isQwen = isQwenFamilyModel(settings);

  return {
    model: settings.modelName,
    messages: [
      {
        role: "user",
        content: TEST_CONNECTION_PROMPT,
      },
    ],
    max_tokens: isQwen ? 64 : 8,
  };
}

function readTextFromPart(part) {
  if (typeof part === "string") {
    return part;
  }

  if (!part || typeof part !== "object") {
    return "";
  }

  if (typeof part.text === "string") {
    return part.text;
  }

  if (typeof part.content === "string") {
    return part.content;
  }

  return "";
}

function joinContent(content) {
  if (typeof content === "string") {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => readTextFromPart(part))
      .filter(Boolean)
      .join("\n")
      .trim();
  }

  if (content && typeof content === "object") {
    return readTextFromPart(content).trim();
  }

  return "";
}

function extractChoiceText(choice) {
  if (!choice || typeof choice !== "object") {
    return "";
  }

  return (
    joinContent(choice?.message?.content)
    || joinContent(choice?.content)
    || (typeof choice?.message?.text === "string" ? choice.message.text.trim() : "")
    || (typeof choice?.text === "string" ? choice.text.trim() : "")
  );
}

function extractResponsesOutputText(responseJson) {
  if (typeof responseJson?.output_text === "string") {
    return responseJson.output_text.trim();
  }

  if (!Array.isArray(responseJson?.output)) {
    return "";
  }

  const parts = responseJson.output.flatMap((item) => {
    if (typeof item?.content === "string") {
      return [item.content];
    }

    if (Array.isArray(item?.content)) {
      return item.content
        .map((part) => readTextFromPart(part))
        .filter(Boolean);
    }

    if (item?.content && typeof item.content === "object") {
      const text = readTextFromPart(item.content);
      return text ? [text] : [];
    }

    return [];
  });

  return parts.join("\n").trim();
}

export function extractChatCompletionText(responseJson) {
  const content = extractChoiceText(responseJson?.choices?.[0])
    || extractResponsesOutputText(responseJson);

  if (!content) {
    return createFailure(
      "API_INVALID_RESPONSE",
      "Missing choices[0].message.content in API response.",
    );
  }

  return content;
}

export function mapApiFailure(status, responseText = "") {
  const detail = typeof responseText === "string" ? responseText.trim() : "";

  if (status === 401 || status === 403 || status === 429) {
    return createFailure(
      "API_AUTH_OR_QUOTA",
      "The API rejected the credentials or quota for this request.",
      detail,
    );
  }

  return createFailure(
    "API_TEST_FAILED",
    "The API request failed.",
    detail ? `HTTP ${status}: ${detail}` : `HTTP ${status}`,
  );
}

export async function postChatCompletion({
  settings = {},
  body = {},
  fetchImpl,
  signal,
} = {}) {
  const fetchFn = fetchImpl ?? globalThis.fetch?.bind(globalThis);

  if (!fetchFn) {
    return createFailure(
      "API_TEST_FAILED",
      "The API request failed.",
      "Fetch implementation is unavailable.",
    );
  }

  const url = buildChatCompletionsUrl(settings.apiBaseUrl);

  if (!url) {
    return createFailure(
      "API_TEST_FAILED",
      "The API request failed.",
      "Invalid API base URL.",
    );
  }

  const requestBody = {
    ...buildProviderRequestOptions(settings),
    ...body,
  };

  delete requestBody.apiKey;

  try {
    const response = await fetchFn(url, {
      method: "POST",
      headers: buildHeaders(settings.apiKey),
      body: JSON.stringify(requestBody),
      signal,
    });

    if (!response.ok) {
      const responseText = await response.text();
      return mapApiFailure(response.status, responseText);
    }

    let responseJson;

    try {
      responseJson = await response.json();
    } catch (error) {
      return createFailure(
        "API_INVALID_RESPONSE",
        "Missing choices[0].message.content in API response.",
        error instanceof Error ? error.message : String(error),
      );
    }

    return extractChatCompletionText(responseJson);
  } catch (error) {
    if (error?.name === "AbortError") {
      return createFailure(
        "API_TIMEOUT",
        "The API request timed out.",
      );
    }

    return createFailure(
      "API_TEST_FAILED",
      "The API request failed.",
      error instanceof Error ? error.message : String(error),
    );
  }
}
