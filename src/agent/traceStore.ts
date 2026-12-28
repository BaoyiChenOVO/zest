import type { AgentMode } from './toolRouter';

export const AGENT_TRACES_STORAGE_KEY = 'zest.agent.traces.v1';
const MAX_TRACES = 30;

export interface AgentTraceEvent {
  at: number;
  kind: 'mode' | 'plan' | 'tool_call' | 'tool_result' | 'arg_repair' | 'verify_fail' | 'verify_pass' | 'compact' | 'loop_guard' | 'continue' | 'error';
  label: string;
  detail?: string;
}

export interface AgentTraceRecord {
  id: string;
  startedAt: number;
  durationMs: number;
  model: string;
  mode: AgentMode;
  reasoningEffort?: string;
  routedToolsCount: number;
  rounds: number;
  autoRepairs: number;
  compactedChars?: number;
  ok: boolean;
  error?: string;
  userPromptPreview: string;
  events: AgentTraceEvent[];
}

export function loadAgentTraces(): AgentTraceRecord[] {
  try {
    const raw = localStorage.getItem(AGENT_TRACES_STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as AgentTraceRecord[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveAgentTrace(record: AgentTraceRecord): void {
  try {
    const list = loadAgentTraces();
    const next = [record, ...list.filter((r) => r.id !== record.id)].slice(0, MAX_TRACES);
    localStorage.setItem(AGENT_TRACES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAgentTraces(): void {
  try {
    localStorage.removeItem(AGENT_TRACES_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function formatTraceForCopy(record: AgentTraceRecord): string {
  const ts = new Date(record.startedAt).toLocaleString('zh-CN', { hour12: false });
  const lines = [
    `[Zest Agent Trace] ${record.id}`,
    `时间: ${ts} | 模式: ${record.mode} | 模型: ${record.model}${record.reasoningEffort ? ` (effort=${record.reasoningEffort})` : ''}`,
    `耗时: ${(record.durationMs / 1000).toFixed(1)}s | 轮次: ${record.rounds} | 路由工具: ${record.routedToolsCount} | 自修次数: ${record.autoRepairs}${record.compactedChars ? ` | 折叠上下文: ${record.compactedChars}字` : ''} | 状态: ${record.ok ? '成功' : '失败'}`,
    `输入: ${record.userPromptPreview}`,
    ...(record.error ? [`错误: ${record.error}`] : []),
    '事件时间线:',
    ...record.events.map((e) => {
      const offset = `+${((e.at - record.startedAt) / 1000).toFixed(1)}s`;
      return `  ${offset} [${e.kind}] ${e.label}${e.detail ? ` — ${e.detail}` : ''}`;
    }),
  ];
  return lines.join('\n');
}
