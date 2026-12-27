import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { createExpressApp } from '../server.ts';
import { buildAuditCoverageMeta, planChapterScanBatches } from '../src/auditCoverage.ts';
import { buildBackupEnvelope, parseAndVerifyBackupJson } from '../src/backup.ts';
import { updateKnowledgeIndexIncrementally } from '../src/consistency.ts';
import { evaluateAiAuditFindings, runLocalEvalBenchmark } from '../src/evalBenchmark.ts';
import { markRunningAsInterrupted, type GenerationTaskRecord } from '../src/generationTasks.ts';
import {
  EXPERT_ROLE_SPECS,
  runExpertWorkflow,
  validateWorkflowPatchGate,
} from '../src/orchestrator.ts';
import {
  createNovelSnapshotEntry,
  restoreNovelFromSnapshotSafe,
} from '../src/outlineMatrix.ts';
import { applySyncedChangesWithEngine } from '../src/patchEngine.ts';
import { createWorkspaceNovelRepository } from '../src/repositories/novelRepository.ts';
import type { MultiRoundAuditFinding, SyncedChangeItem } from '../src/types.ts';
import { makeSeededDefectsNovel, makeTestNovel } from './fixtures.ts';

describe('repository abstraction & snapshot rollback', () => {
  it('supports chapter lookup, version-stamped saveChapter, and safe snapshot rollback', () => {
    const repo = createWorkspaceNovelRepository('moshu::test_novels');
    const novel = makeTestNovel(4);

    const found = repo.chapters.getChapter(novel, 'ch-2');
    assert.ok(found);
    assert.equal(found.chapter.chapterNumber, 2);

    const snapshot = createNovelSnapshotEntry(novel, '测试前基线');
    assert.equal(snapshot.summaryOnly, false);

    const saveRes = repo.chapters.saveChapter(
      novel,
      'ch-2',
      { content: '修改后的第二章正文，用于验证修订号递增与回滚。' },
      'user'
    );
    assert.ok(saveRes.updatedChapter);
    assert.equal(saveRes.updatedChapter.revision, 1);
    assert.equal(saveRes.nextNovel.revision, 1);
    assert.equal(saveRes.nextNovel.lastEditSource, 'user');
    assert.match(saveRes.nextNovel.volumes[0].chapters[1].content, /修改后的第二章正文/);

    const rolledBack = repo.snapshots.restoreSafe(saveRes.nextNovel, snapshot);
    assert.equal(rolledBack.ok, true);
    assert.equal(rolledBack.nextNovel.lastEditSource, 'rollback');
    assert.equal(rolledBack.nextNovel.volumes[0].chapters[1].content, novel.volumes[0].chapters[1].content);

    const unsafeSummarySnap = { ...snapshot, summaryOnly: true };
    const blocked = restoreNovelFromSnapshotSafe(saveRes.nextNovel, unsafeSummarySnap);
    assert.equal(blocked.ok, false);
  });
});

describe('200-chapter incremental knowledge index & performance budget', () => {
  it('recomputes only dirty chapters on incremental update within performance budget', () => {
    const bigNovel = makeTestNovel(200);
    const t0 = Date.now();
    const firstPass = updateKnowledgeIndexIncrementally(bigNovel, null);
    const firstElapsed = Date.now() - t0;

    assert.equal(firstPass.report.indexedChapterCount, 200);
    assert.equal(firstPass.report.recomputedChapterCount, 200);
    assert.equal(firstPass.report.reusedCachedChapterCount, 0);
    assert.ok(firstElapsed < 2000, `Initial 200-chapter index took ${firstElapsed}ms`);

    const editedNovel = {
      ...bigNovel,
      volumes: bigNovel.volumes.map((v, vIdx) =>
        vIdx === 1
          ? {
              ...v,
              chapters: v.chapters.map((ch) =>
                ch.chapterNumber === 150
                  ? { ...ch, content: `${ch.content}\n林玄在第150章再次检视青铜残印与破界符。` }
                  : ch
              ),
            }
          : v
      ),
    };

    const t1 = Date.now();
    const secondPass = updateKnowledgeIndexIncrementally(editedNovel, firstPass.cache);
    const secondElapsed = Date.now() - t1;

    assert.equal(secondPass.report.indexedChapterCount, 200);
    assert.equal(secondPass.report.reusedCachedChapterCount, 199);
    assert.equal(secondPass.report.recomputedChapterCount, 1);
    assert.equal(secondPass.report.changedChapterIds.length, 1);
    assert.ok(secondElapsed < 1000, `Incremental 200-chapter index took ${secondElapsed}ms`);
  });
});

describe('expert workflow orchestrator & quality gate', () => {
  it('validates quality gate rules and deduplicates redundant patches', () => {
    const novel = makeTestNovel(3);
    const candidates: SyncedChangeItem[] = [
      {
        id: 'p-1',
        target: 'chapter',
        action: 'update',
        title: '补齐第1章账簿伏笔',
        chapterId: 'ch-1',
        chapterNumber: 1,
        beforePreview: novel.volumes[0].chapters[0].outline,
        afterValue: '【核心事件】修复外门账簿伏笔并补充细节。',
        reason: '补齐账簿违约线索',
      },
      {
        id: 'p-2',
        target: 'chapter',
        action: 'update',
        title: '重复覆盖第1章',
        chapterId: 'ch-1',
        chapterNumber: 1,
        beforePreview: '',
        afterValue: '重复覆盖同一章节的不必要补丁。',
        reason: '重复提案',
      },
      {
        id: 'p-3',
        target: 'chapter',
        action: 'update',
        title: '无效目标章节',
        chapterId: 'non-existent-ch',
        beforePreview: '',
        afterValue: '坏章节补丁',
        reason: '目标不存在',
      },
    ];

    const report = validateWorkflowPatchGate(novel, candidates, { requireReason: true });
    assert.equal(report.accepted.length, 1);
    assert.equal(report.deduplicatedCount, 1);
    assert.equal(report.rejected.length, 2);
  });

  it('executes DAG waves, honors dependencies, and enforces AbortSignal & token budget', async () => {
    assert.ok(EXPERT_ROLE_SPECS.editor_in_chief.defaultMaxTokens > 0);
    const novel = makeTestNovel(3);
    const order: string[] = [];

    const runResult = await runExpertWorkflow({
      novel,
      directive: '核查第1章账簿伏笔并提出细纲补强',
      totalTokenBudget: 20_000,
      applyAcceptedPatches: true,
      steps: [
        {
          id: 'step_archivist',
          role: 'archivist',
          run: async () => {
            order.push('archivist');
            return {
              stepId: 'step_archivist',
              role: 'archivist',
              summary: '已核对设定库',
              usage: { promptTokens: 400, completionTokens: 200, totalTokens: 600 },
            };
          },
        },
        {
          id: 'step_critic',
          role: 'critic',
          run: async () => {
            order.push('critic');
            return {
              stepId: 'step_critic',
              role: 'critic',
              summary: '发现第1章危机钩子偏弱',
              usage: { promptTokens: 500, completionTokens: 300, totalTokens: 800 },
            };
          },
        },
        {
          id: 'step_writer',
          role: 'writer',
          dependsOn: ['step_archivist', 'step_critic'],
          run: async ({ priorResults }) => {
            assert.ok(priorResults.step_archivist);
            assert.ok(priorResults.step_critic);
            order.push('writer');
            return {
              stepId: 'step_writer',
              role: 'writer',
              summary: '生成第1章补强提案',
              proposals: [
                {
                  id: 'p-writer-1',
                  target: 'chapter',
                  action: 'update',
                  title: '第1章细纲补强',
                  chapterId: 'ch-1',
                  chapterNumber: 1,
                  beforePreview: novel.volumes[0].chapters[0].outline,
                  afterValue: '【核心事件】外门执事林玄发现账簿缺页，反手锁定暗桩。',
                  reason: '增强开篇钩子与契约伏笔',
                },
              ],
              usage: { promptTokens: 700, completionTokens: 500, totalTokens: 1200 },
            };
          },
        },
      ],
    });

    assert.equal(runResult.status, 'completed');
    assert.equal(order[2], 'writer');
    assert.equal(runResult.tokensUsed, 2600);
    assert.equal(runResult.qualityGate.accepted.length, 1);
    assert.equal(runResult.patchBatchResult?.appliedCount, 1);
    assert.match(runResult.patchBatchResult?.nextNovel.volumes[0].chapters[0].outline || '', /账簿缺页/);

    const budgetStop = await runExpertWorkflow({
      novel,
      directive: '低预算测试',
      totalTokenBudget: 500,
      steps: [
        {
          id: 'wave1',
          role: 'editor_in_chief',
          run: async () => ({
            stepId: 'wave1',
            role: 'editor_in_chief',
            summary: '超额消耗',
            usage: { totalTokens: 900 },
          }),
        },
        {
          id: 'wave2',
          role: 'writer',
          dependsOn: ['wave1'],
          run: async () => ({
            stepId: 'wave2',
            role: 'writer',
            summary: '不应运行',
          }),
        },
      ],
    });
    assert.equal(budgetStop.status, 'budget_exhausted');
    assert.equal(budgetStop.stepOutputs.wave2, undefined);

    const ctrl = new AbortController();
    ctrl.abort();
    const cancelled = await runExpertWorkflow({
      novel,
      directive: '取消测试',
      signal: ctrl.signal,
      steps: [
        {
          id: 'never',
          role: 'writer',
          run: async () => ({ stepId: 'never', role: 'writer', summary: 'skipped' }),
        },
      ],
    });
    assert.equal(cancelled.status, 'cancelled');
  });
});

describe('defect evaluation benchmark suite', () => {
  it('measures recall, false positive rate, and evidence grounding on seeded defect fixture', () => {
    const fixture = makeSeededDefectsNovel();
    const res = runLocalEvalBenchmark({
      name: 'seeded_defects_baseline',
      novel: fixture,
      groundTruth: [
        {
          id: 'gt_suyao_conflict',
          category: 'character',
          expectedChapterNumbers: [2, 5],
          keywords: ['苏瑶', '状态断裂', '失踪'],
        },
        {
          id: 'gt_xuantieling_inline',
          category: 'continuity',
          expectedChapterNumbers: [5],
          keywords: ['玄铁令', '自相矛盾', '焚毁'],
        },
        {
          id: 'gt_dup_name',
          category: 'character',
          expectedChapterNumbers: [],
          keywords: ['重名跨类冲突', '玄铁令'],
        },
      ],
    });

    assert.equal(res.totalGroundTruth, 3);
    assert.equal(res.recallRate, 100);
    assert.ok(res.evidenceAccuracyRate >= 90);

    const mockAiFindings: MultiRoundAuditFinding[] = [
      {
        id: 'ai-f-1',
        severity: 'high',
        category: 'character',
        title: '第5章苏瑶未交代救援直接现身',
        affectedChapters: [2, 5],
        impactScope: '跨卷角色动线连续性',
        evidence: '第2章失踪，第5章直接走进客栈递茶',
        suggestion: '补充脱困经过',
      },
    ];
    const aiEval = evaluateAiAuditFindings(
      'ai_mock_check',
      mockAiFindings,
      [
        {
          id: 'gt_suyao',
          category: 'character',
          expectedChapterNumbers: [5],
          keywords: ['苏瑶'],
        },
      ],
      420,
      1500
    );
    assert.equal(aiEval.recallRate, 100);
    assert.equal(aiEval.evidenceAccuracyRate, 100);
    assert.equal(aiEval.latencyMs, 420);
    assert.equal(aiEval.tokensUsed, 1500);
  });
});

describe('express server HTTP smoke tests & E2E lifecycle', () => {
  it('responds cleanly on /api/health, /api/ai/provider-status, and validates bad audit payloads', async () => {
    const app = createExpressApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr !== 'string');
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as { ok: boolean; freeModels: string[] };
      assert.equal(healthJson.ok, true);
      assert.ok(Array.isArray(healthJson.freeModels) && healthJson.freeModels.length > 0);

      const statusRes = await fetch(`${baseUrl}/api/ai/provider-status`);
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as Record<string, unknown>;
      assert.equal(typeof statusJson.gemini, 'boolean');

      const badAuditRes = await fetch(`${baseUrl}/api/ai/consistency-audit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapters: [] }),
      });
      assert.equal(badAuditRes.status, 400);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('executes full headless E2E authoring lifecycle: create -> edit -> snapshot -> audit -> patch -> rollback -> backup', async () => {
    const repo = createWorkspaceNovelRepository('moshu::e2e');
    const created = makeTestNovel(4);
    const snapBeforePatch = createNovelSnapshotEntry(created, '联改前快照');

    const edited = repo.chapters.saveChapter(
      created,
      'ch-1',
      { content: '第1章更新正文：林玄翻开因果账簿，发现三万灵石亏空。' },
      'user'
    );
    assert.equal(edited.nextNovel.revision, 1);

    const batches = planChapterScanBatches(edited.nextNovel.volumes.flatMap((v) => v.chapters), 2);
    const coverage = buildAuditCoverageMeta({
      allChapterNumbers: [1, 2, 3, 4],
      batchLedger: batches.map((b) => ({
        batchIndex: b.batchIndex,
        chapterNumbers: b.chapterNumbers,
        status: 'completed',
      })),
    });
    assert.equal(coverage.runStatus, 'completed');
    assert.equal(coverage.coverageRate, 100);

    const gate = validateWorkflowPatchGate(edited.nextNovel, [
      {
        id: 'e2e-patch-1',
        target: 'chapter',
        action: 'update',
        title: '补强第2章追查线索',
        chapterId: 'ch-2',
        chapterNumber: 2,
        beforePreview: edited.nextNovel.volumes[0].chapters[1].outline,
        afterValue: '【核心事件】追查第1章亏空源头，锁死幕后管事退路。',
        reason: '衔接第1章账簿伏笔',
      },
    ]);
    assert.equal(gate.accepted.length, 1);
    const patched = applySyncedChangesWithEngine(edited.nextNovel, gate.accepted);
    assert.equal(patched.appliedCount, 1);
    assert.match(patched.nextNovel.volumes[0].chapters[1].outline, /追查第1章亏空源头/);

    const rolled = repo.snapshots.restoreSafe(patched.nextNovel, snapBeforePatch);
    assert.equal(rolled.ok, true);
    assert.equal(rolled.nextNovel.volumes[0].chapters[1].outline, created.volumes[0].chapters[1].outline);

    const activeTask: GenerationTaskRecord = {
      id: 'e2e-task-1',
      kind: 'approval',
      title: '全书审查',
      status: 'running',
      novelId: created.id,
      novelTitle: created.title,
      chapterId: 'ch-1',
      chapterNumber: 1,
      chapterTitle: created.volumes[0].chapters[0].title,
      model: 'gemini-helium',
      stageLabel: '正在核对第二卷',
      outputText: '部分断点输出',
      wordCount: 6,
      startedAt: 1000,
      updatedAt: 2000,
    };
    const interrupted = markRunningAsInterrupted([activeTask]);
    assert.equal(interrupted[0].status, 'interrupted');

    const envelope = await buildBackupEnvelope({
      novels: [rolled.nextNovel],
      fusionCards: [],
      customTemplates: [],
      templateOverrides: {},
      customSkills: [],
      skillOverrides: {},
      userRefCards: [],
      sceneDefaults: {},
      templateVarOverrides: {},
      mountedSkillIds: [],
    });
    const verifiedBackup = await parseAndVerifyBackupJson(JSON.stringify(envelope));
    assert.equal(verifiedBackup.ok, true);
    if (verifiedBackup.ok) {
      assert.equal(verifiedBackup.envelope.payload.novels.length, 1);
      assert.equal(verifiedBackup.envelope.payload.novels[0].id, created.id);
    }
  });
});
