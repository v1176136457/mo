import {
  AgentEditProposal,
  AgentRoleId,
  AgentTraceItem,
  AntiAiSkillMode,
  ApprovalTaskType,
  AssistantMessage,
  ComplianceCheckResult,
  ConsistencyAuditResult,
  DiagnosticPlatform,
  DistilledStyleResult,
  FallbackNoticeInfo,
  FreeModelId,
  LocalBrainstormResponse,
  MemoryExtractionResult,
  MultiRoundAuditFinding,
  MultiRoundAuditMode,
  MultiRoundAuditResult,
  MultiRoundAuditRound,
  PotentialAssessmentResult,
  ProjectPitch,
  ScriptShot,
  SkillRecommendTaskType,
  SkillRecommendationResult,
  StyleFusionCard,
  SyncedChangeItem,
  TaskDiagnosticInfo,
  TenDimAuditReport,
  TenDimObjectiveStats,
  ThinkingLevelOption,
  TokenUsageInfo,
  WizardCard,
} from './types';

type FallbackListener = (info: FallbackNoticeInfo) => void;
const fallbackListeners = new Set<FallbackListener>();

export function subscribeFallbackNotices(listener: FallbackListener): () => void {
  fallbackListeners.add(listener);
  return () => {
    fallbackListeners.delete(listener);
  };
}

function emitFallbackNotice(info: FallbackNoticeInfo) {
  for (const listener of fallbackListeners) {
    try {
      listener(info);
    } catch {
      // ignore listener errors
    }
  }
}

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `请求失败（HTTP ${res.status}）`) as Error & {
      diagnostic?: TaskDiagnosticInfo;
    };
    if (data?.code || data?.advice) {
      err.diagnostic = {
        code: String(data.code || `HTTP_${res.status}`),
        summary: String(data.error || `请求失败（HTTP ${res.status}）`),
        advice: typeof data.advice === 'string' ? data.advice : undefined,
        httpStatus: res.status,
        provider: typeof data.provider === 'string' ? data.provider : undefined,
      };
    }
    throw err;
  }
  if (data && typeof data === 'object' && 'fallbackInfo' in data && data.fallbackInfo) {
    const fb = data.fallbackInfo as Partial<FallbackNoticeInfo>;
    if (fb.fromModel && fb.toModel) {
      emitFallbackNotice({
        fromModel: String(fb.fromModel),
        toModel: String(fb.toModel),
        reason: String(fb.reason || '上游繁忙'),
      });
    }
  }
  return data as T;
}

export interface SseExtraHandlers {
  onTrace?: (trace: AgentTraceItem) => void;
  onProposals?: (proposals: AgentEditProposal[]) => void;
  onThinking?: (info: { chars: number; preview?: string }) => void;
  onUsage?: (usage: TokenUsageInfo) => void;
  onFallback?: (info: FallbackNoticeInfo) => void;
  onDone?: (meta: { finishReason?: string; truncated?: boolean; modelUsed?: string }) => void;
}

export async function streamSse(
  url: string,
  body: unknown,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
  extra?: SseExtraHandlers
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    const err = new Error(errData?.error || `流式请求失败（HTTP ${res.status}）`) as Error & {
      diagnostic?: TaskDiagnosticInfo;
    };
    if (errData?.code || errData?.advice) {
      err.diagnostic = {
        code: String(errData.code || `HTTP_${res.status}`),
        summary: String(errData.error || `流式请求失败（HTTP ${res.status}）`),
        advice: typeof errData.advice === 'string' ? errData.advice : undefined,
        httpStatus: res.status,
        provider: typeof errData.provider === 'string' ? errData.provider : undefined,
      };
    }
    throw err;
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('浏览器不支持流式读取。');
  }

  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let sawDone = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr) return;
    let parsed: {
      type?: string;
      text?: string;
      error?: string;
      code?: string;
      advice?: string;
      httpStatus?: number;
      provider?: string;
      thinkingDisabled?: boolean;
      firstTokenMs?: number;
      chars?: number;
      preview?: string;
      usage?: TokenUsageInfo;
      trace?: AgentTraceItem;
      proposals?: AgentEditProposal[];
      finishReason?: string;
      truncated?: boolean;
      modelUsed?: string;
      fromModel?: string;
      toModel?: string;
      reason?: string;
    };
    try {
      parsed = JSON.parse(payloadStr);
    } catch {
      return;
    }
    if (parsed.type === 'error') {
      const err = new Error(parsed.error || '生成过程中发生错误。') as Error & {
        diagnostic?: TaskDiagnosticInfo;
      };
      if (parsed.code) {
        err.diagnostic = {
          code: parsed.code,
          summary: parsed.error || '生成过程中发生错误。',
          advice: parsed.advice,
          httpStatus: parsed.httpStatus,
          provider: parsed.provider,
          thinkingDisabled: parsed.thinkingDisabled,
          firstTokenMs: parsed.firstTokenMs,
        };
      }
      throw err;
    }
    if (parsed.type === 'fallback' && parsed.fromModel && parsed.toModel) {
      const fbInfo: FallbackNoticeInfo = {
        fromModel: parsed.fromModel,
        toModel: parsed.toModel,
        reason: parsed.reason || '上游繁忙',
      };
      emitFallbackNotice(fbInfo);
      extra?.onFallback?.(fbInfo);
      return;
    }
    if (parsed.type === 'done') {
      sawDone = true;
      extra?.onDone?.({
        finishReason: parsed.finishReason,
        truncated: Boolean(parsed.truncated),
        modelUsed: parsed.modelUsed,
      });
      return;
    }
    if (parsed.type === 'delta' && parsed.text) {
      onDelta(parsed.text);
    }
    if (parsed.type === 'thinking' && typeof parsed.chars === 'number') {
      extra?.onThinking?.({ chars: parsed.chars, preview: parsed.preview });
    }
    if (parsed.type === 'usage' && parsed.usage) {
      extra?.onUsage?.(parsed.usage);
    }
    if (parsed.type === 'trace' && parsed.trace) {
      extra?.onTrace?.(parsed.trace);
    }
    if (parsed.type === 'proposals' && Array.isArray(parsed.proposals)) {
      extra?.onProposals?.(parsed.proposals);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      processLine(rawLine);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    for (const rawLine of buffer.split('\n')) {
      processLine(rawLine);
    }
  }

  if (!sawDone && !signal?.aborted) {
    const err = new Error('流式连接意外中断，未收到完成信号，请检查网络或切换模型重试。') as Error & {
      diagnostic?: TaskDiagnosticInfo;
    };
    err.diagnostic = {
      code: 'STREAM_TRUNCATED',
      summary: '流式连接在返回完成标记前断开',
      advice: '可能是上游模型响应超时或网络抖动；建议切换「Gemini Flash Lite」或「DeepSeek V4 Pro」后重试。',
    };
    throw err;
  }
}

export const api = {
  wizardCards: (
    payload: {
      step: 'worldview' | 'protagonist' | 'goldenFinger';
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
      channel: string;
      genre: string;
      subGenre?: string;
      tags: string[];
      selectedWorldview?: WizardCard | null;
      selectedProtagonist?: WizardCard | null;
      customHint?: string;
      mountedSkills?: Array<{ name: string; instruction: string }>;
    },
    signal?: AbortSignal
  ) => postJson<{ leadIn: string; cards: WizardCard[] }>('/api/ai/wizard-cards', payload, signal),

  generatePitch: (
    payload: {
      mode: 'wizard' | 'imitation' | 'import' | 'furnace';
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
      targetWordCountWan: number;
      platform: string;
      preferenceNote?: string;
      channel?: string;
      genre?: string;
      subGenre?: string;
      tags?: string[];
      worldview?: WizardCard | null;
      protagonist?: WizardCard | null;
      goldenFinger?: WizardCard | null;
      books?: Array<{
        title: string;
        genre?: string;
        isPrimary?: boolean;
        weight?: number;
        traits?: string;
        excerpt?: string;
      }>;
      importTitle?: string;
      importGenre?: string;
      rawText?: string;
      mountedSkills?: Array<{ name: string; instruction: string }>;
    },
    signal?: AbortSignal
  ) => postJson<ProjectPitch>('/api/ai/pitch', payload, signal),

  fuseStyle: (
    payload: {
      name: string;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
      books: Array<{ title: string; isPrimary?: boolean; weight: number; traits: string; excerpt: string }>;
      extraNote?: string;
    },
    signal?: AbortSignal
  ) =>
    postJson<{
      summary: string;
      pacing: string;
      sentenceStyle: string;
      emotionalHook: string;
      characterTension: string;
      conflictPattern: string;
      bannedCliches: string[];
      promptDirective: string;
    }>('/api/ai/fuse-style', payload, signal),

  approveStream: (
    payload: {
      taskType: ApprovalTaskType;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
      promptTemplateContent?: string;
      customInstruction?: string;
      followUpInstruction?: string;
      previousDraft?: string;
      continueFromDraft?: boolean;
      adaptiveVolumeMode?: boolean;
      volumeCount?: number;
      chaptersPerVolume?: number;
      startChapter?: number;
      endChapter?: number;
      wordMin?: number;
      wordMax?: number;
      existingChapterWords?: number;
      previousDraftWords?: number;
      lengthAdjustMode?: 'precision_expand' | 'precision_trim';
      novel: Record<string, unknown>;
      activeChapter?: Record<string, unknown> | null;
      worldBible?: Array<{ category: string; name: string; description: string; status?: string }>;
      foreshadowings?: Array<{ name: string; description: string; firstChapter?: number }>;
      recentSummaries?: Array<{ chapterNumber: number; title: string; summary: string }>;
      previousTail?: string;
      fusionCard?: StyleFusionCard | null;
      enabledContextKeys?: string[];
      mountedSkills?: Array<{ name: string; instruction: string }>;
    },
    onDelta: (text: string) => void,
    signal?: AbortSignal,
    extra?: SseExtraHandlers
  ) => streamSse('/api/ai/approve-stream', payload, onDelta, signal, extra),

  assistantStream: (
    payload: {
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
      agentRole?: AgentRoleId;
      antiAiSkillMode?: AntiAiSkillMode;
      novel: Record<string, unknown>;
      activeChapter?: Record<string, unknown> | null;
      messages: Array<Pick<AssistantMessage, 'role' | 'content'>>;
      referencedItems: Array<{ label: string; detail: string }>;
      workspaceSnapshot?: {
        chapters: Array<{
          chapterNumber: number;
          title: string;
          outline: string;
          summary: string;
          content: string;
        }>;
        worldBible: Array<{
          category: string;
          name: string;
          description: string;
          status: string;
          resolved?: boolean;
        }>;
      };
    },
    onDelta: (text: string) => void,
    signal?: AbortSignal,
    extra?: SseExtraHandlers
  ) => streamSse('/api/ai/assistant-stream', payload, onDelta, signal, extra),

  polishStream: (
    payload: {
      text: string;
      stylePreset?: string;
      intensity?: 'light' | 'medium' | 'deep';
      polishSkillMode?: AntiAiSkillMode;
      mountedSkills?: Array<{ id?: string; name: string; instruction: string }>;
      targetedFlags?: string;
      customNote?: string;
      bannedCliches?: string[];
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
    },
    onDelta: (text: string) => void,
    signal?: AbortSignal,
    extra?: SseExtraHandlers
  ) => streamSse('/api/ai/polish-stream', payload, onDelta, signal, extra),

  extractMemory: (
    payload: {
      novelTitle: string;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
      chapter: { chapterNumber: number; title: string; content: string };
      existingBible: Array<{ category: string; name: string }>;
    },
    signal?: AbortSignal
  ) => postJson<MemoryExtractionResult>('/api/ai/extract-memory', payload, signal),

  toScript: (
    payload: {
      title: string;
      text: string;
      format: 'short-drama' | 'comic';
      shotCount: number;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
    },
    signal?: AbortSignal
  ) =>
    postJson<{
      scriptTitle: string;
      hookNote: string;
      shots: ScriptShot[];
    }>('/api/ai/to-script', payload, signal),

  generateRefCard: (
    payload: {
      query: string;
      channel?: '男频' | '女频' | '通用';
      genre?: string;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
    },
    signal?: AbortSignal
  ) =>
    postJson<{
      title: string;
      channel: '男频' | '女频' | '通用';
      genre: string;
      traits: string;
      excerpt: string;
      structureTags: string[];
    }>('/api/ai/generate-ref-card', payload, signal),

  recommendSkills: (
    payload: {
      taskType: SkillRecommendTaskType;
      model?: FreeModelId;
      novel: {
        title: string;
        categoryLine?: string;
        platform?: string;
        coreConflict?: string;
        goldenFinger?: string;
        synopsis?: string;
        worldRules?: string;
      };
      chapter?: {
        chapterNumber: number;
        title: string;
        outline?: string;
        excerpt?: string;
      } | null;
      skills: Array<{
        id: string;
        name: string;
        stage: string;
        description: string;
        isFusionMaster?: boolean;
        genreScope?: string;
      }>;
      currentlyMountedIds?: string[];
    },
    signal?: AbortSignal
  ) => postJson<SkillRecommendationResult>('/api/ai/recommend-skills', payload, signal),

  consistencyAudit: (
    payload: {
      novel: {
        title: string;
        categoryLine?: string;
        platform?: string;
        worldRules?: string;
        powerHierarchy?: string;
        coreConflict?: string;
      };
      chapters: Array<{
        chapterNumber: number;
        title: string;
        outline?: string;
        summary?: string;
        excerpt?: string;
      }>;
      worldBible: Array<{
        category: string;
        name: string;
        description: string;
        status?: string;
        firstChapter?: number;
        targetPayoff?: string;
        resolved?: boolean;
      }>;
      scope: 'recent_10' | 'all_summaries' | 'foreshadow_only';
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
    },
    signal?: AbortSignal
  ) => postJson<ConsistencyAuditResult>('/api/ai/consistency-audit', payload, signal),

  novelPotential: (
    payload: {
      novel: {
        title: string;
        channel?: string;
        categoryLine?: string;
        tags?: string[];
        targetWordCountWan?: number;
        tagline?: string;
        synopsis?: string;
        goldenFinger?: string;
        coreConflict?: string;
        worldRules?: string;
        protagonistIdentity?: string;
        upgradePath?: string;
      };
      platform: DiagnosticPlatform;
      sampleChapters?: Array<{
        chapterNumber: number;
        title: string;
        summary?: string;
        excerpt?: string;
      }>;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
    },
    signal?: AbortSignal
  ) => postJson<PotentialAssessmentResult>('/api/ai/novel-potential', payload, signal),

  complianceCheck: (
    payload: {
      novel: {
        title: string;
        categoryLine?: string;
        tagline?: string;
        synopsis?: string;
        coreConflict?: string;
        worldRules?: string;
        goldenFinger?: string;
        protagonistIdentity?: string;
      };
      platform: DiagnosticPlatform;
      includeProfile: boolean;
      chapters?: Array<{
        chapterNumber: number;
        title: string;
        content: string;
      }>;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
    },
    signal?: AbortSignal
  ) => postJson<ComplianceCheckResult>('/api/ai/compliance-check', payload, signal),

  distillStyle: (
    payload: {
      novelTitle?: string;
      sourceLabel?: string;
      sampleText: string;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
    },
    signal?: AbortSignal
  ) => postJson<DistilledStyleResult>('/api/ai/distill-style', payload, signal),

  outlineBrainstorm: (
    payload: {
      novel: {
        title: string;
        categoryLine?: string;
        platform?: string;
        coreConflict?: string;
        worldRules?: string;
        powerHierarchy?: string;
        goldenFinger?: string;
        protagonistIdentity?: string;
        upgradePath?: string;
        masterOutlineExcerpt?: string;
      };
      focus: {
        kind: 'master_section' | 'volume' | 'chapter';
        heading?: string;
        volumeIndex?: number;
        volumeTitle?: string;
        chapterNumber?: number;
        chapterTitle?: string;
        content: string;
        surroundingContext?: string;
      };
      worldBible: Array<{
        category: string;
        name: string;
        description: string;
        status?: string;
        firstChapter?: number;
        targetPayoff?: string;
        resolved?: boolean;
      }>;
      volumes: Array<{ title: string; arc: string }>;
      chapters: Array<{
        chapterNumber: number;
        title: string;
        outline?: string;
        summary?: string;
      }>;
      history: Array<{ role: 'user' | 'assistant'; content: string }>;
      prompt: string;
      mode: 'diverge' | 'commit_changes';
      mountedSkills?: Array<{ name: string; instruction: string }>;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
    },
    signal?: AbortSignal
  ) => postJson<LocalBrainstormResponse>('/api/ai/outline-brainstorm', payload, signal),

  tenDimAudit: (
    payload: {
      novel: {
        id: string;
        title: string;
        channel?: string;
        categoryLine?: string;
        platform?: string;
        targetWordCountWan?: number;
        tagline?: string;
        synopsis?: string;
        goldenFinger?: string;
        coreConflict?: string;
        worldRules?: string;
        powerHierarchy?: string;
        protagonistIdentity?: string;
        upgradePath?: string;
        masterOutline?: string;
      };
      volumes: Array<{ title: string; arc: string; chapterCount: number }>;
      chapters: Array<{
        chapterNumber: number;
        title: string;
        outline?: string;
        summary?: string;
        excerpt?: string;
        wordCount?: number;
      }>;
      worldBible: Array<{
        category: string;
        name: string;
        description: string;
        status?: string;
        firstChapter?: number;
        targetPayoff?: string;
        resolved?: boolean;
      }>;
      objectiveStats: TenDimObjectiveStats;
      previousReportSummary?: { totalScore: number; dimensionScores: Record<string, number> } | null;
      mountedSkills?: Array<{ name: string; instruction: string }>;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
    },
    signal?: AbortSignal
  ) => postJson<TenDimAuditReport>('/api/ai/ten-dim-audit', payload, signal),

    providerStatus: async (): Promise<{ gemini: boolean; agentar: boolean; openrouter: boolean }> => {
      const res = await fetch('/api/ai/provider-status');
      if (!res.ok) return { gemini: true, agentar: true, openrouter: false };
      return res.json();
    },

  multiRoundAudit: async (
    payload: {
      mode: MultiRoundAuditMode;
      rounds?: 1 | 2 | 3;
      focusAreas?: string[];
      upstreamFocusHints?: string[];
      externalReportText?: string;
      customDirective?: string;
      scope?: 'outlines_and_bible' | 'full_book' | 'chapter_range';
      startChapter?: number;
      endChapter?: number;
      mountedSkills?: Array<{ name: string; instruction: string }>;
      priorRounds?: MultiRoundAuditRound[];
      resumeState?: {
        partialOverview?: string;
        partialFindings?: MultiRoundAuditFinding[];
        upstreamChangesDone?: boolean;
        upstreamChanges?: SyncedChangeItem[];
        chapterChanges?: SyncedChangeItem[];
        completedChapterBatches?: number;
      };
      novel: {
        title: string;
        categoryLine?: string;
        platform?: string;
        tagline?: string;
        synopsis?: string;
        goldenFinger?: string;
        coreConflict?: string;
        worldRules?: string;
        powerHierarchy?: string;
        protagonistIdentity?: string;
        upgradePath?: string;
        masterOutline?: string;
      };
      volumes: Array<{ title: string; arc: string; chapterCount: number }>;
      chapters: Array<{
        chapterNumber: number;
        title: string;
        outline?: string;
        summary?: string;
        excerpt?: string;
      }>;
      worldBible: Array<{
        category: string;
        name: string;
        description: string;
        status?: string;
        firstChapter?: number;
        targetPayoff?: string;
        resolved?: boolean;
      }>;
      model?: FreeModelId;
      thinkingLevel?: ThinkingLevelOption;
      strictModel?: boolean;
      chapterBatchSize?: number;
      auditScopeLayer?: 'upstream_only' | 'downstream_chapters' | 'full_pipeline';
    },
    handlers?: {
      onRoundStart?: (info: { round: number; totalRounds: number; focus: string }) => void;
      onProgress?: (info: {
        stage: 'round' | 'upstream_patches' | 'chapter_patches';
        round?: number;
        batchIndex?: number;
        totalBatches?: number;
        batchRange?: [number, number];
        phase: 'thinking' | 'text';
        chars: number;
        preview?: string;
      }) => void;
      onRoundDone?: (round: MultiRoundAuditRound) => void;
      onStagePatchDone?: (info: {
        stage: 'upstream_patches' | 'chapter_patches';
        overview?: string;
        findings?: MultiRoundAuditFinding[];
        changes: SyncedChangeItem[];
        totalChapterBatches?: number;
        batchIndex?: number;
        totalBatches?: number;
        batchRange?: [number, number];
      }) => void;
      onUsage?: (usage: TokenUsageInfo) => void;
      onFallback?: (info: FallbackNoticeInfo) => void;
    },
    signal?: AbortSignal
  ): Promise<MultiRoundAuditResult> => {
    const res = await fetch('/api/ai/multi-round-audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.error || `请求失败（HTTP ${res.status}）`);
    }
    const reader = res.body?.getReader();
    if (!reader) throw new Error('浏览器不支持流式读取。');
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalResult: MultiRoundAuditResult | null = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr) continue;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          continue;
        }
        if (parsed.type === 'error') {
          const err = new Error(String(parsed.error || '多轮自审失败')) as Error & {
            diagnostic?: TaskDiagnosticInfo;
          };
          if (parsed.code) {
            err.diagnostic = {
              code: String(parsed.code),
              summary: String(parsed.error || '多轮自审失败'),
              advice: parsed.advice ? String(parsed.advice) : undefined,
              httpStatus: typeof parsed.httpStatus === 'number' ? parsed.httpStatus : undefined,
              provider: parsed.provider ? String(parsed.provider) : undefined,
            };
          }
          throw err;
        }
        if (parsed.type === 'fallback' && parsed.fromModel && parsed.toModel) {
          const fbInfo: FallbackNoticeInfo = {
            fromModel: String(parsed.fromModel),
            toModel: String(parsed.toModel),
            reason: String(parsed.reason || '上游繁忙'),
          };
          emitFallbackNotice(fbInfo);
          handlers?.onFallback?.(fbInfo);
        }
        if (parsed.type === 'round_start') {
          handlers?.onRoundStart?.({
            round: Number(parsed.round || 1),
            totalRounds: Number(parsed.totalRounds || 1),
            focus: String(parsed.focus || ''),
          });
        }
        if (parsed.type === 'progress') {
          handlers?.onProgress?.({
            stage:
              parsed.stage === 'upstream_patches' || parsed.stage === 'chapter_patches'
                ? parsed.stage
                : 'round',
            round: typeof parsed.round === 'number' ? parsed.round : undefined,
            batchIndex: typeof parsed.batchIndex === 'number' ? parsed.batchIndex : undefined,
            totalBatches: typeof parsed.totalBatches === 'number' ? parsed.totalBatches : undefined,
            batchRange:
              Array.isArray(parsed.batchRange) && parsed.batchRange.length === 2
                ? [Number(parsed.batchRange[0]), Number(parsed.batchRange[1])]
                : undefined,
            phase: parsed.phase === 'thinking' ? 'thinking' : 'text',
            chars: Number(parsed.chars || 0),
            ...(typeof parsed.preview === 'string' && parsed.preview
              ? { preview: parsed.preview }
              : {}),
          });
        }
        if (parsed.type === 'round_done' && parsed.round) {
          handlers?.onRoundDone?.(parsed.round as MultiRoundAuditRound);
        }
        if (parsed.type === 'stage_patch_done') {
          handlers?.onStagePatchDone?.({
            stage: parsed.stage === 'chapter_patches' ? 'chapter_patches' : 'upstream_patches',
            overview: typeof parsed.overview === 'string' ? parsed.overview : undefined,
            findings: Array.isArray(parsed.findings)
              ? (parsed.findings as MultiRoundAuditFinding[])
              : undefined,
            changes: Array.isArray(parsed.changes)
              ? (parsed.changes as SyncedChangeItem[])
              : [],
            totalChapterBatches:
              typeof parsed.totalChapterBatches === 'number' ? parsed.totalChapterBatches : undefined,
            batchIndex: typeof parsed.batchIndex === 'number' ? parsed.batchIndex : undefined,
            totalBatches: typeof parsed.totalBatches === 'number' ? parsed.totalBatches : undefined,
            batchRange:
              Array.isArray(parsed.batchRange) && parsed.batchRange.length === 2
                ? [Number(parsed.batchRange[0]), Number(parsed.batchRange[1])]
                : undefined,
          });
        }
        if (parsed.type === 'usage' && parsed.usage) {
          handlers?.onUsage?.(parsed.usage as TokenUsageInfo);
        }
        if (parsed.type === 'result' && parsed.result) {
          finalResult = parsed.result as MultiRoundAuditResult;
        }
      }
    }

    if (!finalResult) {
      throw new Error('多轮自审连接提前结束，未返回完整修正方案。');
    }
    return finalResult;
  },
};
