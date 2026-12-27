import type {
  CcaSettings,
  LlmRuntimeConfig,
  ModelPresetItem,
  ModelProviderPreset,
  PhoneAgentProtocol,
} from '../types/cca';

export const MODEL_PROVIDER_PRESETS: ModelProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    keyPlaceholder: 'sk-...',
    keyGuideUrl: 'https://platform.deepseek.com/api_keys',
    description: '高性价比中文对话与工具调用首选，推理能力强',
    models: [
      { id: 'deepseek-chat', name: 'DeepSeek V3', supportsTools: true, recommended: true, note: '日常聊天 / MCP 首选' },
      { id: 'deepseek-reasoner', name: 'DeepSeek R1', reasoning: true, note: '深度思考' },
    ],
  },
  {
    id: 'qwen',
    name: '通义千问（阿里云百炼）',
    shortName: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyPlaceholder: 'sk-...',
    keyGuideUrl: 'https://bailian.console.aliyun.com/',
    description: '国内访问快，对话与 Qwen-VL 视觉定位都很稳',
    models: [
      { id: 'qwen-plus', name: 'Qwen Plus', supportsTools: true, recommended: true, note: '均衡主力' },
      { id: 'qwen-max', name: 'Qwen Max', supportsTools: true, note: '最强对话' },
      { id: 'qwen-turbo', name: 'Qwen Turbo', supportsTools: true, note: '极速省钱' },
      { id: 'qwen2.5-vl-72b-instruct', name: 'Qwen2.5-VL 72B', supportsVision: true, recommended: true, note: '视觉看屏推荐' },
      { id: 'qwen-vl-max', name: 'Qwen VL Max', supportsVision: true, note: '旗舰多模态' },
    ],
  },
  {
    id: 'zhipu',
    name: '智谱 GLM（支持 AutoGLM）',
    shortName: '智谱',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keyPlaceholder: 'xxx.xxx',
    keyGuideUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    description: '原生支持 AutoGLM 手机代操作专用模型，免费额度友好',
    models: [
      { id: 'glm-4.5', name: 'GLM-4.5', supportsTools: true, recommended: true, note: '旗舰对话' },
      { id: 'glm-4-flash', name: 'GLM-4 Flash', supportsTools: true, note: '免费高速' },
      { id: 'autoglm-phone', name: 'AutoGLM Phone', supportsVision: true, isGuiSpecialist: true, recommended: true, note: '手机代操作专用' },
      { id: 'glm-4v-plus', name: 'GLM-4V Plus', supportsVision: true, note: '通用视觉' },
    ],
  },
  {
    id: 'doubao',
    name: '火山方舟（豆包 / UI-TARS）',
    shortName: '豆包',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyPlaceholder: 'ark-api-key',
    keyGuideUrl: 'https://console.volcengine.com/ark',
    description: '国内低延迟，支持豆包旗舰与 UI-TARS 视觉操控模型',
    models: [
      { id: 'doubao-seed-1-6-250615', name: 'Doubao 1.6', supportsVision: true, supportsTools: true, recommended: true, note: '多模态 + 工具' },
      { id: 'doubao-1-5-pro-32k-250115', name: 'Doubao 1.5 Pro', supportsTools: true, note: '稳定中文对话' },
      { id: 'doubao-1-5-ui-tars-250428', name: 'UI-TARS 1.5', supportsVision: true, isGuiSpecialist: true, recommended: true, note: 'GUI 定位专用' },
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi（Moonshot）',
    shortName: 'Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    keyPlaceholder: 'sk-...',
    keyGuideUrl: 'https://platform.moonshot.cn/console/api-keys',
    description: '长上下文与自然口语风格优秀',
    models: [
      { id: 'kimi-k2-0711-preview', name: 'Kimi K2', supportsTools: true, recommended: true, note: '工具调用很稳' },
      { id: 'moonshot-v1-auto', name: 'Moonshot v1 Auto', supportsTools: true, note: '自动长度' },
      { id: 'moonshot-v1-8k-vision-preview', name: 'Moonshot Vision', supportsVision: true, note: '看图识别' },
    ],
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    shortName: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    keyPlaceholder: 'sk-...',
    keyGuideUrl: 'https://cloud.siliconflow.cn/account/ak',
    description: '一站式聚合 DeepSeek / Qwen-VL 开源模型，注册常送额度',
    models: [
      { id: 'deepseek-ai/DeepSeek-V3', name: 'DeepSeek V3', supportsTools: true, recommended: true },
      { id: 'Qwen/Qwen2.5-VL-72B-Instruct', name: 'Qwen2.5-VL 72B', supportsVision: true, recommended: true, note: '看屏推荐' },
      { id: 'Qwen/Qwen2.5-72B-Instruct', name: 'Qwen2.5 72B', supportsTools: true },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: 'sk-proj-...',
    keyGuideUrl: 'https://platform.openai.com/api-keys',
    description: 'GPT-4o / GPT-4.1 原生多模态与强工具调用',
    models: [
      { id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini', supportsVision: true, supportsTools: true, recommended: true, note: '快而准' },
      { id: 'gpt-4o', name: 'GPT-4o', supportsVision: true, supportsTools: true, note: '全能多模态' },
      { id: 'gpt-4.1', name: 'GPT-4.1', supportsVision: true, supportsTools: true },
    ],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyPlaceholder: 'AIza...',
    keyGuideUrl: 'https://aistudio.google.com/apikey',
    description: 'Gemini 2.5 Flash 免费额度大、视觉与速度极佳',
    models: [
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', supportsVision: true, supportsTools: true, recommended: true, note: '多模态极速' },
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', supportsVision: true, supportsTools: true, reasoning: true, note: '旗舰推理' },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter（聚合全球模型）',
    shortName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-v1-...',
    keyGuideUrl: 'https://openrouter.ai/keys',
    description: '一个 Key 畅用 Claude / GPT / Gemini / Qwen / DeepSeek',
    models: [
      { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4', supportsVision: true, supportsTools: true, recommended: true },
      { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash', supportsVision: true, supportsTools: true },
      { id: 'openai/gpt-4.1-mini', name: 'GPT-4.1 Mini', supportsVision: true, supportsTools: true },
      { id: 'deepseek/deepseek-chat-v3-0324', name: 'DeepSeek V3', supportsTools: true },
    ],
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    shortName: '自定义',
    baseUrl: '',
    keyPlaceholder: '可留空（本地 vLLM / Ollama）',
    description: '接入任意中转站、Ollama、vLLM、LM Studio 或自建 AutoGLM',
    models: [],
  },
];

export function getProviderPreset(providerId: string): ModelProviderPreset {
  return MODEL_PROVIDER_PRESETS.find((p) => p.id === providerId) || MODEL_PROVIDER_PRESETS[0];
}

export function getModelPreset(providerId: string, modelId: string): ModelPresetItem | undefined {
  return getProviderPreset(providerId).models.find((m) => m.id === modelId);
}

export function normalizeChatCompletionsUrl(baseUrl: string): string {
  const clean = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v\d+(?:\/openai)?$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/chat/completions`;
}

export function detectPhoneProtocol(modelId: string, hint: PhoneAgentProtocol = 'auto'): 'som' | 'autoglm' {
  if (hint === 'autoglm') return 'autoglm';
  if (hint === 'som') return 'som';
  if (/autoglm[-_ ]?phone|autoglm-gui|ui-tars|os-atlas/i.test(modelId || '')) {
    return 'autoglm';
  }
  return 'som';
}

export function resolveActiveChatLlm(settings: CcaSettings): LlmRuntimeConfig | null {
  const providerId = settings.activeProviderId || 'deepseek';
  if (providerId === 'custom') {
    const baseUrl = (settings.customBaseUrl || '').trim().replace(/\/+$/, '');
    const model = (settings.customModelId || settings.activeModelId || '').trim();
    if (!baseUrl || !model) return null;
    return {
      providerId: 'custom',
      providerName: '自定义接口',
      baseUrl,
      apiKey: (settings.providerKeys?.custom || '').trim(),
      model,
      supportsVision: true,
      supportsTools: true,
    };
  }
  const preset = getProviderPreset(providerId);
  const apiKey = (settings.providerKeys?.[providerId] || '').trim();
  const model = (settings.activeModelId || preset.models[0]?.id || '').trim();
  if (!apiKey || !model) return null;
  const meta = preset.models.find((m) => m.id === model);
  return {
    providerId: preset.id,
    providerName: preset.shortName,
    baseUrl: preset.baseUrl,
    apiKey,
    model,
    supportsVision: meta?.supportsVision,
    supportsTools: meta?.supportsTools !== false,
  };
}

/**
 * Resolve the normal vision model for phone-agent fallback:
 * 1. Explicit visionProviderId + visionModelId if configured with key
 * 2. Active chat model if it supports vision
 * 3. Any configured provider key that has a vision-capable preset model
 * 4. Fall back to active chat model itself (best-effort text+node mode)
 */
export function resolveNormalVisionLlm(settings: CcaSettings): LlmRuntimeConfig | null {
  if (settings.visionProviderId && settings.visionModelId) {
    const vp = getProviderPreset(settings.visionProviderId);
    const vKey = (settings.providerKeys?.[vp.id] || '').trim();
    const vBase = vp.id === 'custom' ? (settings.customBaseUrl || '').trim() : vp.baseUrl;
    if (vBase && settings.visionModelId.trim() && (vp.id === 'custom' || vKey)) {
      return {
        providerId: vp.id,
        providerName: vp.shortName,
        baseUrl: vBase.replace(/\/+$/, ''),
        apiKey: vKey,
        model: settings.visionModelId.trim(),
        supportsVision: true,
        protocol: detectPhoneProtocol(settings.visionModelId, 'som'),
      };
    }
  }

  const active = resolveActiveChatLlm(settings);
  if (active && active.supportsVision) {
    return { ...active, protocol: 'som' };
  }

  // Auto-pick first vision model among providers that already have an API key
  for (const preset of MODEL_PROVIDER_PRESETS) {
    if (preset.id === 'custom') continue;
    const key = (settings.providerKeys?.[preset.id] || '').trim();
    if (!key) continue;
    const vm = preset.models.find((m) => m.supportsVision && !m.isGuiSpecialist) || preset.models.find((m) => m.supportsVision);
    if (vm) {
      return {
        providerId: preset.id,
        providerName: preset.shortName,
        baseUrl: preset.baseUrl,
        apiKey: key,
        model: vm.id,
        supportsVision: true,
        protocol: 'som',
      };
    }
  }

  return active ? { ...active, protocol: 'som' } : null;
}

/**
 * Resolve optional advanced dedicated GUI phone-agent model (AutoGLM / UI-TARS / custom).
 * Returns undefined when disabled or incomplete so caller seamlessly uses normal vision model.
 */
export function resolveAdvancedPhoneLlm(settings: CcaSettings): {
  enabled: true;
  baseUrl: string;
  apiKey?: string;
  model: string;
  protocol: PhoneAgentProtocol;
} | undefined {
  if (!settings.phoneAgentAdvancedEnabled) return undefined;
  const protocol = settings.phoneAgentProtocol || 'auto';

  const customBase = (settings.phoneAgentApiBaseUrl || '').trim().replace(/\/+$/, '');
  const customModel = (settings.phoneAgentCustomModel || '').trim();
  if (customBase && customModel) {
    return {
      enabled: true,
      baseUrl: customBase,
      apiKey: (settings.phoneAgentApiKey || '').trim() || undefined,
      model: customModel,
      protocol,
    };
  }

  const pid = (settings.phoneAgentProviderId || '').trim();
  const mid = (settings.phoneAgentModelRef || '').trim();
  if (pid && mid) {
    const preset = getProviderPreset(pid);
    const key = (settings.providerKeys?.[pid] || '').trim();
    const base = pid === 'custom' ? (settings.customBaseUrl || '').trim().replace(/\/+$/, '') : preset.baseUrl;
    if (base && (pid === 'custom' || key)) {
      return {
        enabled: true,
        baseUrl: base,
        apiKey: key || undefined,
        model: mid,
        protocol,
      };
    }
  }

  return undefined;
}
