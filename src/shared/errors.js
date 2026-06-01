const ERROR_INFO_BY_CODE = {
  API_NOT_CONFIGURED: {
    title: "未配置 API",
    message: "请先在设置页填写 API 地址、API Key 和模型名称。",
    nextAction: "openSettings",
  },
  API_TEST_FAILED: {
    title: "API 测试失败",
    message: "无法通过当前设置连接到 AI 服务，请检查配置后重试。",
    nextAction: "openSettings",
  },
  NO_VIDEO_FOUND: {
    title: "未找到视频",
    message: "当前页面没有检测到可分析的视频内容。",
    nextAction: "tryUpload",
  },
  TASK_NOT_FOUND: {
    title: "\u672a\u627e\u5230\u4efb\u52a1",
    message: "\u5f53\u524d\u4efb\u52a1\u4e0d\u5b58\u5728\uff0c\u53ef\u80fd\u5df2\u88ab\u5220\u9664\u6216\u8fc7\u671f\u3002",
    nextAction: "retry",
  },
  ANALYSIS_IN_PROGRESS: {
    title: "\u5206\u6790\u4ecd\u5728\u8fdb\u884c\u4e2d",
    message: "\u89c6\u9891\u5206\u6790\u5c1a\u672a\u5b8c\u6210\uff0c\u8bf7\u7a0d\u540e\u518d\u67e5\u770b\u7ed3\u679c\u3002",
    nextAction: "retry",
  },
  VIDEO_FRAME_ACCESS_BLOCKED: {
    title: "无法读取视频画面",
    message: "当前页面阻止了视频帧读取，建议改为上传视频截图或图片。",
    nextAction: "tryUpload",
  },
  DRM_OR_CROSS_ORIGIN_RESTRICTED: {
    title: "视频受限制",
    message: "该视频可能受到 DRM 或跨域限制，无法直接提取画面。",
    nextAction: "tryUpload",
  },
  UNSUPPORTED_LOCAL_FILE: {
    title: "不支持该文件类型",
    message: "请选择视频文件后再分析，当前不支持非视频文件。",
    nextAction: "tryUpload",
  },
  FRAME_EXTRACTION_FAILED: {
    title: "提取视频帧失败",
    message: "无法从当前视频提取可用画面，请稍后重试。",
    nextAction: "retry",
  },
  API_TIMEOUT: {
    title: "请求超时",
    message: "AI 请求响应时间过长，请稍后再试。",
    nextAction: "retry",
  },
  API_INVALID_RESPONSE: {
    title: "返回结果无效",
    message: "AI 服务返回了无法解析的结果，请稍后重试。",
    nextAction: "retry",
  },
  API_AUTH_OR_QUOTA: {
    title: "API 认证或额度异常",
    message: "API Key 可能无效，或者当前额度已用尽。",
    nextAction: "checkApiKey",
  },
};

function getFallbackErrorInfo(code) {
  return {
    code,
    title: "发生未知错误",
    message: "出现了未识别的错误，请稍后重试。",
    nextAction: "retry",
  };
}

export function getErrorInfo(code) {
  const errorInfo = ERROR_INFO_BY_CODE[code];

  if (!errorInfo) {
    return getFallbackErrorInfo(code);
  }

  return {
    code,
    title: errorInfo.title,
    message: errorInfo.message,
    nextAction: errorInfo.nextAction,
  };
}

export function createAppError(code, detail) {
  return {
    ...getErrorInfo(code),
    detail,
  };
}
