export function isExtensionPageUrl(url = "", extensionBaseUrl = "") {
  return (
    typeof url === "string"
    && typeof extensionBaseUrl === "string"
    && extensionBaseUrl.length > 0
    && url.startsWith(extensionBaseUrl)
  );
}

export function pickTargetTabId({
  requestedTabId,
  lastTargetTabId,
  activeTab,
  extensionBaseUrl,
} = {}) {
  if (Number.isFinite(requestedTabId)) {
    return requestedTabId;
  }

  const activeTabId = Number.isFinite(activeTab?.id) ? activeTab.id : null;

  if (
    Number.isFinite(activeTabId)
    && !isExtensionPageUrl(activeTab?.url ?? "", extensionBaseUrl)
  ) {
    return activeTabId;
  }

  if (Number.isFinite(lastTargetTabId)) {
    return lastTargetTabId;
  }

  return activeTabId;
}

export function isMissingReceiverErrorMessage(message = "") {
  return /Receiving end does not exist/i.test(message)
    || /Could not establish connection/i.test(message);
}
