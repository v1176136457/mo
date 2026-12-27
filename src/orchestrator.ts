import { applySyncedChangesWithEngine, type PatchApplyBatchResult } from './patchEngine';
import type { FreeModelId, Novel, SyncedChangeItem, TokenUsageInfo } from './types';

export type ExpertRoleKey =
  | 'editor_in_chief'
  | 'archivist'
  | 'writer'
  | 'critic'
  | 'qa_inspector';

export interface ExpertRoleSpec {
  role: ExpertRoleKey;
  title: string;
  responsibility: string;
  defaultMaxTokens: number;
  defaultTimeoutMs: number;
  allowedOutputKinds: Array<'analysis' | 'proposals' | 'verdict'>;
}

export const EXPERT_ROLE_SPECS: Record<ExpertRoleKey, ExpertRoleSpec> = {
  editor_in_chief: {
    role: 'editor_in_chief',
    title: '总编统筹',
    responsibility: '拆解审查/创作目标、设定预算上限与仲裁多角色冲突',
    defaultMaxTokens: 4096,
    defaultTimeoutMs: 45_000,
    allowedOutputKinds: ['analysis', 'verdict'],
  },
  archivist: {
    role: 'archivist',
    title: '考据档案官',
    responsibility: '核查六维设定库、战力规则、伏笔台账与跨章证据链',
    defaultMaxTokens: 6144,
    defaultTimeoutMs: 60_000,
    allowedOutputKinds: ['analysis', 'proposals'],
  },
  writer: {
    role: 'writer',
    title: '主笔创作官',
    responsibility: '执行细纲推演、正文落笔与局部改稿提案生成',
    defaultMaxTokens: 8192,
    defaultTimeoutMs: 90_000,
    allowedOutputKinds: ['proposals'],
  },
  critic: {
    role: 'critic',
    title: '毒舌审稿官',
    responsibility: '定位节奏漏洞、爽点空窗、对话平庸与 AI 腔痕迹',
    defaultMaxTokens: 6144,
    defaultTimeoutMs: 60_000,
    allowedOutputKinds: ['analysis', 'proposals'],
  },
  qa_inspector: {
    role: 'qa_inspector',
    title: '终审质检官',
    responsibility: '校验 JSON 结构完整性、证据引用真实性与补丁 ID 唯一性',
    defaultMaxTokens: 4096,
    defaultTimeoutMs: 45_000,
    allowedOutputKinds: ['verdict', 'proposals'],
  },
};

export interface WorkflowStepInput {
  novel: Novel;
  directive: string;
  priorResults: Record<string, WorkflowStepOutput>;
  signal: AbortSignal;
  budgetRemainingTokens: number;
}

export interface WorkflowStepOutput {
  stepId: string;
  role: ExpertRoleKey;
  model?: FreeModelId;
  summary: string;
  proposals?: SyncedChangeItem[];
  evidenceQuotes?: string[];
  usage?: TokenUsageInfo;
  confidence?: number;
}

export interface WorkflowDagStep {
  id: string;
  role: ExpertRoleKey;
  dependsOn?: string[];
  maxTokens?: number;
  timeoutMs?: number;
  run: (ctx: WorkflowStepInput) => Promise<WorkflowStepOutput>;
}

export interface QualityGateReport {
  accepted: SyncedChangeItem[];
  rejected: Array<{ item: SyncedChangeItem; reason: string }>;
  deduplicatedCount: number;
}

/**
 * Quality Gate before Patch Engine: validates structure, required replacement payloads,
 * evidence/reason clarity, and deduplicates conflicting duplicate proposals targeting the same entity.
 */
export function validateWorkflowPatchGate(
  novel: Novel,
  candidates: SyncedChangeItem[],
  options?: { requireReason?: boolean }
): QualityGateReport {
  const accepted: SyncedChangeItem[] = [];
  const rejected: Array<{ item: SyncedChangeItem; reason: string }> = [];
  const seenKeys = new Set<string>();
  let deduplicatedCount = 0;

  const validChapterIds = new Set(novel.volumes.flatMap((v) => v.chapters.map((c) => c.id)));
  const validBibleIds = new Set((novel.worldBible || []).map((b) => b.id));

  for (const rawItem of candidates) {
    if (!rawItem || !rawItem.target) {
      rejected.push({ item: rawItem, reason: '缺少目标模块类型 (target)' });
      continue;
    }
    if (options?.requireReason && !(rawItem.reason || '').trim()) {
      rejected.push({ item: rawItem, reason: '未提供修改依据说明，质量门拦截自动应用' });
      continue;
    }
    if (rawItem.target === 'chapter') {
      if (rawItem.action !== 'add' && !rawItem.chapterId && typeof rawItem.chapterNumber !== 'number') {
        rejected.push({ item: rawItem, reason: '缺少章节定位 ID 或有效章号' });
        continue;
      }
      if (rawItem.chapterId && rawItem.action !== 'add' && !validChapterIds.has(rawItem.chapterId)) {
        rejected.push({ item: rawItem, reason: `目标章节 ID（${rawItem.chapterId}）不存在于当前作品` });
        continue;
      }
      if (rawItem.action !== 'flag_review' && !(rawItem.afterValue || '').trim()) {
        rejected.push({ item: rawItem, reason: '章节修改提案缺少目标内容 (afterValue)' });
        continue;
      }
    }
    if (rawItem.target === 'world_bible') {
      if (rawItem.bibleAction === 'update' && rawItem.bibleEntryId && !validBibleIds.has(rawItem.bibleEntryId)) {
        rejected.push({ item: rawItem, reason: `目标设定 ID（${rawItem.bibleEntryId}）不存在` });
        continue;
      }
      if (!(rawItem.bibleName || '').trim() && !rawItem.bibleEntryId) {
        rejected.push({ item: rawItem, reason: '设定提案缺少条目名称与 ID' });
        continue;
      }
    }

    const dedupKey = [
      rawItem.target,
      rawItem.action,
      rawItem.chapterId || rawItem.chapterNumber || '',
      rawItem.bibleEntryId || `${rawItem.bibleCategory || ''}:${rawItem.bibleName || ''}`,
      rawItem.sectionHeading || '',
      rawItem.novelField || '',
      rawItem.volumeId || rawItem.volumeTitle || '',
    ].join('|');

    if (seenKeys.has(dedupKey)) {
      deduplicatedCount += 1;
      rejected.push({ item: rawItem, reason: '与同批次更高优先级补丁存在重复目标，已去重跳过' });
      continue;
    }
    seenKeys.add(dedupKey);
    accepted.push(rawItem);
  }

  return { accepted, rejected, deduplicatedCount };
}

export interface OrchestratorRunOptions {
  novel: Novel;
  directive: string;
  steps: WorkflowDagStep[];
  totalTokenBudget?: number;
  signal?: AbortSignal;
  applyAcceptedPatches?: boolean;
}

export interface OrchestratorRunResult {
  status: 'completed' | 'partial' | 'cancelled' | 'budget_exhausted';
  stepOutputs: Record<string, WorkflowStepOutput>;
  failedSteps: Array<{ stepId: string; role: ExpertRoleKey; error: string }>;
  qualityGate: QualityGateReport;
  patchBatchResult?: PatchApplyBatchResult;
  tokensUsed: number;
  elapsedMs: number;
}

/**
 * Bounded DAG Workflow Orchestrator: executes steps in topological waves (with parallel branches),
 * enforces token budgets & AbortSignal, runs patches through the Quality Gate, and applies via Patch Engine.
 */
export async function runExpertWorkflow(opts: OrchestratorRunOptions): Promise<OrchestratorRunResult> {
  const startedAt = Date.now();
  const totalBudget = opts.totalTokenBudget ?? 60_000;
  let tokensUsed = 0;

  const masterAbort = new AbortController();
  const forwardAbort = () => masterAbort.abort();
  if (opts.signal) {
    if (opts.signal.aborted) masterAbort.abort();
    opts.signal.addEventListener('abort', forwardAbort, { once: true });
  }

  const remaining = new Map<string, WorkflowDagStep>();
  for (const s of opts.steps) remaining.set(s.id, s);

  const stepOutputs: Record<string, WorkflowStepOutput> = {};
  const failedSteps: Array<{ stepId: string; role: ExpertRoleKey; error: string }> = [];
  let abortedStatus: OrchestratorRunResult['status'] | null = null;

  try {
    while (remaining.size > 0) {
      if (masterAbort.signal.aborted) {
        abortedStatus = 'cancelled';
        break;
      }
      if (tokensUsed >= totalBudget) {
        abortedStatus = 'budget_exhausted';
        break;
      }

      const readyWave = Array.from(remaining.values()).filter((step) =>
        (step.dependsOn || []).every((dep) => Boolean(stepOutputs[dep]))
      );

      if (readyWave.length === 0) {
        for (const blocked of remaining.values()) {
          failedSteps.push({
            stepId: blocked.id,
            role: blocked.role,
            error: '前置依赖步骤未完成或存在环路依赖，已跳过',
          });
        }
        break;
      }

      await Promise.all(
        readyWave.map(async (step) => {
          remaining.delete(step.id);
          if (masterAbort.signal.aborted) return;

          const roleSpec = EXPERT_ROLE_SPECS[step.role];
          const stepTimeoutMs = step.timeoutMs ?? roleSpec.defaultTimeoutMs;
          const stepCtrl = new AbortController();
          const onMaster = () => stepCtrl.abort();
          masterAbort.signal.addEventListener('abort', onMaster, { once: true });
          const timer = setTimeout(() => stepCtrl.abort(), stepTimeoutMs);

          try {
            const output = await step.run({
              novel: opts.novel,
              directive: opts.directive,
              priorResults: { ...stepOutputs },
              signal: stepCtrl.signal,
              budgetRemainingTokens: Math.max(0, totalBudget - tokensUsed),
            });
            stepOutputs[step.id] = output;
            const stepTokens =
              output.usage?.totalTokens ??
              (output.usage?.promptTokens || 0) + (output.usage?.completionTokens || 0);
            tokensUsed += stepTokens;
          } catch (err) {
            failedSteps.push({
              stepId: step.id,
              role: step.role,
              error: err instanceof Error ? err.message : String(err),
            });
          } finally {
            clearTimeout(timer);
            masterAbort.signal.removeEventListener('abort', onMaster);
          }
        })
      );
    }
  } finally {
    if (opts.signal) {
      opts.signal.removeEventListener('abort', forwardAbort);
    }
  }

  const allProposals = Object.values(stepOutputs).flatMap((o) => o.proposals || []);
  const qualityGate = validateWorkflowPatchGate(opts.novel, allProposals);
  const patchBatchResult =
    opts.applyAcceptedPatches && qualityGate.accepted.length > 0
      ? applySyncedChangesWithEngine(opts.novel, qualityGate.accepted)
      : undefined;

  const status: OrchestratorRunResult['status'] = abortedStatus
    ? abortedStatus
    : failedSteps.length > 0
      ? 'partial'
      : 'completed';

  return {
    status,
    stepOutputs,
    failedSteps,
    qualityGate,
    patchBatchResult,
    tokensUsed,
    elapsedMs: Date.now() - startedAt,
  };
}
