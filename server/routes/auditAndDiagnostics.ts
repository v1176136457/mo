import { Router } from 'express';
import {
  buildAuditCoverageMeta,
  classifyTenDimEvidenceLevel,
  planChapterScanBatches,
  resolveFindingEvidence,
} from '../../src/auditCoverage.ts';
import { resolveModel } from '../../src/shared/modelRegistry.ts';
import type { AuditBatchLedgerItem, EvidenceLevel, TenDimKey } from '../../src/types.ts';
import { runTextCompletionWithMeta } from '../providers/textRunner.ts';
import { formatApiError } from '../utils/errors.ts';
import { mergeUsagePayloads, safeJsonParse } from '../utils/json.ts';
import type { TokenUsagePayload } from '../utils/json.ts';
import {
  PLATFORM_RUBRIC_GUIDES,
  SYNCED_CHANGE_JSON_SCHEMA,
  normalizeDiagPlatform,
  normalizeSyncedChanges,
  sortChangesTopDown,
} from '../utils/syncedChanges.ts';

export function createAuditAndDiagnosticsRouter(): Router {
  const router = Router();

  // 11. Cross-chapter Consistency & Foreshadowing Deep Audit
  router.post('/api/ai/consistency-audit', async (req, res) => {
    const abortCtrl = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) abortCtrl.abort();
    });

    try {
      const {
        novel = {},
        chapters = [],
        worldBible = [],
        scope = 'recent_10',
        model,
        thinkingLevel,
      } = req.body ?? {};

      type AuditChapterInput = {
        id?: string;
        chapterNumber: number;
        title?: string;
        outline?: string;
        summary?: string;
        excerpt?: string;
      };

      const chapterList = (Array.isArray(chapters) ? (chapters as AuditChapterInput[]) : [])
        .filter((c) => c && Number.isFinite(Number(c.chapterNumber)))
        .sort((a, b) => a.chapterNumber - b.chapterNumber);

      if (chapterList.length === 0) {
        res.status(400).json({ error: '当前作品暂无可核查的章节内容。' });
        return;
      }

      const bibleList = (Array.isArray(worldBible) ? worldBible : []).slice(0, 75);
      const chapterByNum = new Map<number, AuditChapterInput>();
      for (const ch of chapterList) {
        chapterByNum.set(Math.round(ch.chapterNumber), ch);
      }

      const targetChapters = scope === 'recent_10' ? chapterList.slice(-10) : chapterList;
      const batchSize = scope === 'recent_10' ? 10 : 40;
      const plannedBatches = planChapterScanBatches(targetChapters, batchSize);
      const batchLedger: AuditBatchLedgerItem[] = plannedBatches.map((b) => ({
        batchIndex: b.batchIndex,
        chapterNumbers: b.chapterNumbers,
        status: 'queued',
      }));

      const bibleContext = bibleList
        .map(
          (b: {
            category?: string;
            name?: string;
            description?: string;
            status?: string;
            firstChapter?: number;
            targetPayoff?: string;
            resolved?: boolean;
          }) => {
            const resolvedTag = b.category === 'foreshadow' ? (b.resolved ? '[已回收]' : '[待回收]') : '';
            const meta = [
              b.firstChapter ? `始于第${b.firstChapter}章` : '',
              b.targetPayoff ? `预计回收：${b.targetPayoff}` : '',
              b.status || '',
            ]
              .filter(Boolean)
              .join(' · ');
            return `- [${b.category || 'note'}] ${String(b.name || '').slice(0, 40)} ${resolvedTag}${meta ? `（${meta}）` : ''}：${String(b.description || '').slice(0, 180)}`;
          }
        )
        .join('\n')
        .slice(0, 8000);

      const focusNote =
        scope === 'foreshadow_only'
          ? '重点检查：伏笔是否超期未回收、是否已被正文隐晦揭晓却未闭环、关键人物人设/称谓/生死状态是否前后矛盾。'
          : '全面检查：时间线矛盾、人设/称谓/动机漂移、世界观规则/战力冲突、伏笔漏收/抢收与章际衔接断层。';

      const resolvedModel = typeof model === 'string' && model.trim() ? model.trim() : 'deepseek-v4-pro';
      let lastActualModel = resolvedModel;
      let capturedFallback: { fromModel: string; toModel: string; reason: string } | undefined;

      const validSeverities = new Set(['high', 'medium', 'low']);
      const validCategories = new Set(['timeline', 'character', 'world_rule', 'foreshadow', 'continuity']);

      const collectedFindings: Array<{
        id: string;
        severity: 'high' | 'medium' | 'low';
        category: 'timeline' | 'character' | 'world_rule' | 'foreshadow' | 'continuity';
        title: string;
        evidence: string;
        chapterNumbers: number[];
        suggestion: string;
        evidenceLevel: EvidenceLevel;
        evidenceRefs: ReturnType<typeof resolveFindingEvidence>['evidenceRefs'];
      }> = [];
      const overviewPieces: string[] = [];

      for (let i = 0; i < plannedBatches.length; i++) {
        const batch = plannedBatches[i];
        if (abortCtrl.signal.aborted) {
          batchLedger[i].status = 'skipped';
          continue;
        }
        batchLedger[i].status = 'running';
        const batchStart = Date.now();
        const isMultiBatch = plannedBatches.length > 1;

        const batchLines = batch.chapters
          .map((c) => {
            const parts = [`第${c.chapterNumber}章《${String(c.title || '').slice(0, 50)}》`];
            if (c.summary) parts.push(`摘要：${String(c.summary).slice(0, isMultiBatch ? 220 : 320)}`);
            if (c.outline) parts.push(`细纲：${String(c.outline).slice(0, isMultiBatch ? 180 : 220)}`);
            if (c.excerpt) {
              const maxExcerpt = scope === 'recent_10' ? 900 : isMultiBatch ? 220 : 380;
              parts.push(`片段：${String(c.excerpt).slice(0, maxExcerpt)}`);
            }
            return parts.join('\n');
          })
          .join('\n\n---\n\n')
          .slice(0, 22000);

        const globalAnchorDigest =
          isMultiBatch && chapterList.length > batch.chapters.length
            ? `【全书跨批锚点参考（共 ${chapterList.length} 章，当前重点扫第 ${batch.chapterNumbers[0]}–${batch.chapterNumbers[batch.chapterNumbers.length - 1]} 章）】\n${chapterList
                .filter((_, idx) => idx < 3 || idx >= chapterList.length - 3)
                .map((c) => `第${c.chapterNumber}章《${String(c.title || '').slice(0, 30)}》：${String(c.summary || c.outline || '').slice(0, 65)}`)
                .join('\n')}\n\n`
            : '';

        const prompt = `请担任资深长篇小说总审校，对下方作品设定与章节材料执行跨章一致性核查。
${focusNote}
严禁无中生有挑刺；每条问题都必须引用材料中真实存在的章号与证据。若整体无明显硬伤，可只返回 0–2 条轻度优化建议。

作品：《${String(novel?.title || '未命名').slice(0, 60)}》（${String(novel?.categoryLine || '').slice(0, 60)} · ${String(novel?.platform || '通用网文')}）
核心规则：${String(novel?.worldRules || '').slice(0, 400) || '未填写'}
力量/体系层级：${String(novel?.powerHierarchy || '').slice(0, 400) || '未填写'}
核心冲突：${String(novel?.coreConflict || '').slice(0, 300) || '未填写'}

【设定库与伏笔台账】
${bibleContext || '暂无设定条目'}

${globalAnchorDigest}【本批待核查章节材料（第 ${batch.chapterNumbers[0]}–${batch.chapterNumbers[batch.chapterNumbers.length - 1]} 章，共 ${batch.chapters.length} 章）】
${batchLines}`;

        try {
          const { text: outputText, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
            model: resolvedModel,
            defaultModel: 'deepseek-v4-pro',
            thinkingLevel,
            autoThinking: 'medium',
            abortSignal: abortCtrl.signal,
            input: prompt,
            systemInstruction:
              '严格按 JSON Schema 返回结构化体检报告。overview 用 1–2 句话概括整体一致性状态；findings 最多 10 条，按严重度降序排列；chapterNumbers 填入涉事章节编号整数数组；evidence 必须摘自或准确概述原文事实；suggestion 给出可立即落地的修正方案。',
            jsonSchema: {
              schema: {
                type: 'object',
                properties: {
                  overview: { type: 'string' },
                  findings: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        severity: { type: 'string', enum: ['high', 'medium', 'low'] },
                        category: {
                          type: 'string',
                          enum: ['timeline', 'character', 'world_rule', 'foreshadow', 'continuity'],
                        },
                        title: { type: 'string' },
                        evidence: { type: 'string' },
                        chapterNumbers: { type: 'array', items: { type: 'integer' } },
                        suggestion: { type: 'string' },
                      },
                      required: ['severity', 'category', 'title', 'evidence', 'chapterNumbers', 'suggestion'],
                    },
                  },
                },
                required: ['overview', 'findings'],
              },
            },
          });

          if (actualModel) lastActualModel = actualModel;
          if (fallbackInfo && !capturedFallback) capturedFallback = fallbackInfo;

          const parsed = safeJsonParse<{
            overview?: string;
            findings?: Array<{
              severity?: string;
              category?: string;
              title?: string;
              evidence?: string;
              chapterNumbers?: unknown[];
              suggestion?: string;
            }>;
          }>(outputText, { overview: '', findings: [] });

          if (parsed.overview && parsed.overview.trim()) {
            overviewPieces.push(
              isMultiBatch
                ? `第${batch.chapterNumbers[0]}–${batch.chapterNumbers[batch.chapterNumbers.length - 1]}章：${parsed.overview.trim()}`
                : parsed.overview.trim()
            );
          }

          for (const [idx, f] of (Array.isArray(parsed.findings) ? parsed.findings : []).slice(0, 10).entries()) {
            if (!f || typeof f.title !== 'string' || !f.title.trim()) continue;
            const chapNums = (Array.isArray(f.chapterNumbers) ? f.chapterNumbers : [])
              .map((n) => Math.round(Number(n)))
              .filter((n) => Number.isFinite(n) && n >= 1)
              .slice(0, 6);
            const ev = resolveFindingEvidence(chapNums, chapterByNum);
            collectedFindings.push({
              id: `audit_${Date.now()}_${batch.batchIndex}_${idx}`,
              severity: (validSeverities.has(String(f.severity)) ? String(f.severity) : 'medium') as
                | 'high'
                | 'medium'
                | 'low',
              category: (validCategories.has(String(f.category)) ? String(f.category) : 'continuity') as
                | 'timeline'
                | 'character'
                | 'world_rule'
                | 'foreshadow'
                | 'continuity',
              title: String(f.title).trim().slice(0, 120),
              evidence: String(f.evidence || '').trim().slice(0, 400),
              chapterNumbers: chapNums,
              suggestion: String(f.suggestion || '').trim().slice(0, 360),
              evidenceLevel: ev.evidenceLevel,
              evidenceRefs: ev.evidenceRefs,
            });
          }

          batchLedger[i].status = 'completed';
          batchLedger[i].durationMs = Date.now() - batchStart;
        } catch (batchErr) {
          batchLedger[i].durationMs = Date.now() - batchStart;
          if (abortCtrl.signal.aborted || (batchErr instanceof Error && batchErr.name === 'AbortError')) {
            batchLedger[i].status = 'skipped';
            batchLedger[i].error = '请求已中止';
            for (let j = i + 1; j < batchLedger.length; j++) batchLedger[j].status = 'skipped';
            break;
          }
          batchLedger[i].status = 'failed';
          batchLedger[i].error = batchErr instanceof Error ? batchErr.message : '批次核查失败';
        }
      }

      if (batchLedger.every((b) => b.status === 'failed')) {
        const firstErr = batchLedger[0]?.error || '一致性核查请求失败';
        throw new Error(firstErr);
      }

      const scopeNote =
        scope === 'recent_10'
          ? `按「近10章」范围核查（最近 ${targetChapters.length}/${chapterList.length} 章）`
          : plannedBatches.length > 1
            ? `分段扫描全书共 ${plannedBatches.length} 批（每批至多 ${batchSize} 章，无中间漏扫）`
            : undefined;
      const auditCoverage = buildAuditCoverageMeta({
        allChapterNumbers: chapterList.map((c) => Math.round(c.chapterNumber)),
        batchLedger,
        aborted: abortCtrl.signal.aborted,
        scopeNote,
      });

      const seenFindingKeys = new Set<string>();
      const severityOrder = { high: 0, medium: 1, low: 2 };
      const dedupedFindings = collectedFindings
        .filter((f) => {
          const key = `${f.title}::${f.chapterNumbers.join(',')}`;
          if (seenFindingKeys.has(key)) return false;
          seenFindingKeys.add(key);
          return true;
        })
        .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity])
        .slice(0, 18);

      const finalOverview =
        overviewPieces.join(' ').slice(0, 300) ||
        (auditCoverage.runStatus === 'partial'
          ? `已完成部分章节核查（${auditCoverage.coveredChapters}/${auditCoverage.totalChapters} 章），存在未完成批次。`
          : '已完成跨章一致性核查。');

      res.json({
        overview: finalOverview,
        findings: dedupedFindings,
        checkedChapterCount: auditCoverage.coveredChapters,
        coverage: auditCoverage,
        modelUsed: lastActualModel || resolvedModel,
        ...(capturedFallback ? { fallbackInfo: capturedFallback } : {}),
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        advice: formatted.advice,
        provider: formatted.provider,
      });
    }
  });

  // 12. Web Novel Potential Assessment (Platform-Targeted)
  router.post('/api/ai/novel-potential', async (req, res) => {
    try {
      const {
        novel = {},
        platform = '番茄',
        sampleChapters = [],
        model,
        thinkingLevel,
      } = req.body ?? {};

      const targetPlatform = normalizeDiagPlatform(platform);
      const guide = PLATFORM_RUBRIC_GUIDES[targetPlatform].potential;

      const title = String(novel?.title || '').trim();
      const synopsis = String(novel?.synopsis || '').trim();
      if (!title && !synopsis) {
        res.status(400).json({ error: '请先填写作品书名或简介后再进行潜力评估。' });
        return;
      }

      const chapterText = (Array.isArray(sampleChapters) ? sampleChapters : [])
        .slice(0, 3)
        .map((c: { chapterNumber?: number; title?: string; summary?: string; excerpt?: string }) => {
          const header = `第${Number(c.chapterNumber || 0)}章《${String(c.title || '').slice(0, 60)}》`;
          const parts = [header];
          if (c.summary) parts.push(`摘要：${String(c.summary).slice(0, 260)}`);
          if (c.excerpt) parts.push(`片段：${String(c.excerpt).slice(0, 1400)}`);
          return parts.join('\n');
        })
        .join('\n\n---\n\n')
        .slice(0, 5000);

      const prompt = `请担任资深【${targetPlatform}】签约主编，对下面这部作品进行客观、犀利且可落地的「网文商业潜力评估」。
评估侧重：${guide}
严禁空泛夸赞或套话，所有点评必须针对当前作品设定与文本事实。若信息缺失（例如未写开篇正文），请在对应维度合理扣分并在修改清单中明确指出补足方向。

作品档案：
- 书名：《${title || '未命名'}》
- 频道 / 赛道：${String(novel?.channel || '通用')} / ${String(novel?.categoryLine || '未填写')}
- 标签：${Array.isArray(novel?.tags) ? novel.tags.slice(0, 12).join('、') : '未填写'}
- 目标篇幅：${Number(novel?.targetWordCountWan || 0) || '未设定'} 万字
- 一句话卖点：${String(novel?.tagline || '未填写').slice(0, 200)}
- 黄金简介：${synopsis.slice(0, 1200) || '未填写'}
- 金手指机制：${String(novel?.goldenFinger || '未填写').slice(0, 500)}
- 核心冲突：${String(novel?.coreConflict || '未填写').slice(0, 500)}
- 世界规则：${String(novel?.worldRules || '未填写').slice(0, 400)}
- 主角人设与升级线：${String(novel?.protagonistIdentity || '未填写').slice(0, 350)} / ${String(novel?.upgradePath || '未填写').slice(0, 350)}

${chapterText ? `【已有开篇/章节参考】\n${chapterText}` : '【已有开篇/章节参考】暂无正文，请重点依据档案立项评估。'}`;

      const resolvedModel = typeof model === 'string' && model.trim() ? model.trim() : 'gemini-helium';

      const { text: outputText, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
        model: resolvedModel,
        defaultModel: 'gemini-helium',
        thinkingLevel,
        autoThinking: 'low',
        input: prompt,
        systemInstruction:
          '严格按 JSON Schema 返回结构化评估报告。overallScore 与各维度 score 为 0-100 整数；grade 取 S/A+/A/B+/B/C 之一；dimensions 必须且仅包含以下 5 项 key：market_heat（题材热度）、opening_hook（开篇钩子）、selling_point（卖点辨识度）、pacing（爽点节奏）、monetization（商业化潜力）。optimizedTagline 给出更抓人的一句话卖点（45 字内），optimizedSynopsis 给出可直接用于平台投稿的精炼简介（120-260 字）。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              overallScore: { type: 'integer' },
              grade: { type: 'string' },
              summary: { type: 'string' },
              dimensions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    key: {
                      type: 'string',
                      enum: ['market_heat', 'opening_hook', 'selling_point', 'pacing', 'monetization'],
                    },
                    label: { type: 'string' },
                    score: { type: 'integer' },
                    comment: { type: 'string' },
                  },
                  required: ['key', 'label', 'score', 'comment'],
                },
              },
              strengths: { type: 'array', items: { type: 'string' } },
              risks: { type: 'array', items: { type: 'string' } },
              actionPlan: { type: 'array', items: { type: 'string' } },
              optimizedTagline: { type: 'string' },
              optimizedSynopsis: { type: 'string' },
            },
            required: [
              'overallScore',
              'grade',
              'summary',
              'dimensions',
              'strengths',
              'risks',
              'actionPlan',
              'optimizedTagline',
              'optimizedSynopsis',
            ],
          },
        },
      });

      const parsed = safeJsonParse<Record<string, unknown>>(outputText, {});
      const clampScore = (v: unknown, fallback = 70) => {
        const n = Math.round(Number(v));
        if (!Number.isFinite(n)) return fallback;
        return Math.max(0, Math.min(100, n));
      };

      const dimDefaults: Array<{ key: 'market_heat' | 'opening_hook' | 'selling_point' | 'pacing' | 'monetization'; label: string }> = [
        { key: 'market_heat', label: '题材热度' },
        { key: 'opening_hook', label: '开篇钩子' },
        { key: 'selling_point', label: '卖点辨识度' },
        { key: 'pacing', label: '爽点节奏' },
        { key: 'monetization', label: '商业化潜力' },
      ];
      const rawDims = Array.isArray(parsed.dimensions) ? parsed.dimensions : [];
      const dimensions = dimDefaults.map((def) => {
        const found = rawDims.find(
          (d: unknown) => d && typeof d === 'object' && (d as { key?: string }).key === def.key
        ) as { label?: string; score?: unknown; comment?: string } | undefined;
        return {
          key: def.key,
          label: String(found?.label || def.label).slice(0, 20),
          score: clampScore(found?.score, 68),
          comment: String(found?.comment || '需结合正文进一步校验表现。').trim().slice(0, 220),
        };
      });

      const overallFallback = Math.round(
        dimensions.reduce((sum, d) => sum + d.score, 0) / dimensions.length
      );
      const strList = (arr: unknown, max: number) =>
        (Array.isArray(arr) ? arr : [])
          .map((x) => String(x || '').trim())
          .filter(Boolean)
          .slice(0, max);

      res.json({
        platform: targetPlatform,
        overallScore: clampScore(parsed.overallScore, overallFallback),
        grade: String(parsed.grade || (overallFallback >= 82 ? 'A' : overallFallback >= 72 ? 'B+' : 'B')).trim().slice(0, 6),
        summary: String(parsed.summary || '已完成网文商业潜力评估，请结合以下维度逐项优化。').trim().slice(0, 360),
        dimensions,
        strengths: strList(parsed.strengths, 5),
        risks: strList(parsed.risks, 5),
        actionPlan: strList(parsed.actionPlan, 6),
        optimizedTagline: String(parsed.optimizedTagline || '').trim().slice(0, 120),
        optimizedSynopsis: String(parsed.optimizedSynopsis || '').trim().slice(0, 800),
        modelUsed: actualModel || resolvedModel,
        ...(fallbackInfo ? { fallbackInfo } : {}),
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        advice: formatted.advice,
        provider: formatted.provider,
      });
    }
  });

  // 13. Content Compliance & Platform Review Pre-check
  router.post('/api/ai/compliance-check', async (req, res) => {
    try {
      const {
        novel = {},
        platform = '番茄',
        includeProfile = true,
        chapters = [],
        model,
        thinkingLevel,
      } = req.body ?? {};

      const targetPlatform = normalizeDiagPlatform(platform);
      const guide = PLATFORM_RUBRIC_GUIDES[targetPlatform].compliance;

      const sections: string[] = [];
      if (includeProfile) {
        sections.push(
          `【作品档案设定】\n书名：《${String(novel?.title || '').slice(0, 80)}》\n赛道：${String(novel?.categoryLine || '').slice(0, 60)}\n一句话卖点：${String(novel?.tagline || '').slice(0, 200)}\n简介：${String(novel?.synopsis || '').slice(0, 1000)}\n核心冲突：${String(novel?.coreConflict || '').slice(0, 500)}\n世界规则：${String(novel?.worldRules || '').slice(0, 600)}\n金手指：${String(novel?.goldenFinger || '').slice(0, 400)}\n主角设定：${String(novel?.protagonistIdentity || '').slice(0, 400)}`
        );
      }

      const chapterArr = (Array.isArray(chapters) ? chapters : []).slice(0, 3);
      chapterArr.forEach((c: { chapterNumber?: number; title?: string; content?: string }) => {
        if (c && (c.title || c.content)) {
          sections.push(
            `【第${Number(c.chapterNumber || 0)}章《${String(c.title || '').slice(0, 60)}》】\n${String(c.content || '').slice(0, 3800)}`
          );
        }
      });

      const combinedText = sections.join('\n\n---\n\n').slice(0, 16000);
      if (!combinedText.trim()) {
        res.status(400).json({ error: '请至少勾选作品档案或一个含内容的章节后再执行过审预检。' });
        return;
      }

      const prompt = `请担任【${targetPlatform}】内容安全与过审风控审核编辑，对下面提交的作品材料进行上线前过审预检。
审核规则重点：${guide}
要求：
1. 必须忠实基于提交文本识别真实风险点，不得臆造原文不存在的句子；若材料整体合规干净，可将 riskLevel 设为 "safe" 且 issues 为空或仅列 1-2 条温和预防建议（severity: "low"）。
2. 每条问题给出准确的 risk 类别、原文定位摘录（quote）、风险原因（reason）以及不损剧情张力的安全改写建议（rewriteSuggestion）。
3. 注意：本结果仅作创作者自查辅助，不替代平台人工最终审核。

待检材料：
${combinedText}`;

      const resolvedModel = typeof model === 'string' && model.trim() ? model.trim() : 'gemini-helium';

      const { text: outputText, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
        model: resolvedModel,
        defaultModel: 'gemini-helium',
        thinkingLevel,
        autoThinking: 'low',
        input: prompt,
        systemInstruction:
          '严格按 JSON Schema 返回结构化过审预检报告。riskLevel 取 safe/caution/high_risk；issues 按严重度降序排列，最多 12 条；severity 取 high/medium/low；checklist 给出 3-5 条投稿前必查项。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              riskLevel: { type: 'string', enum: ['safe', 'caution', 'high_risk'] },
              summary: { type: 'string' },
              issues: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    severity: { type: 'string', enum: ['high', 'medium', 'low'] },
                    category: { type: 'string' },
                    quote: { type: 'string' },
                    reason: { type: 'string' },
                    rewriteSuggestion: { type: 'string' },
                  },
                  required: ['severity', 'category', 'quote', 'reason', 'rewriteSuggestion'],
                },
              },
              checklist: { type: 'array', items: { type: 'string' } },
            },
            required: ['riskLevel', 'summary', 'issues', 'checklist'],
          },
        },
      });

      const parsed = safeJsonParse<Record<string, unknown>>(outputText, {});
      const validRisk = new Set(['safe', 'caution', 'high_risk']);
      const validSev = new Set(['high', 'medium', 'low']);

      const issues = (Array.isArray(parsed.issues) ? parsed.issues : [])
        .slice(0, 12)
        .filter((it) => it && typeof it === 'object')
        .map((it: { severity?: string; category?: string; quote?: string; reason?: string; rewriteSuggestion?: string }, idx: number) => ({
          id: `comp_${Date.now()}_${idx}`,
          severity: (validSev.has(String(it.severity)) ? String(it.severity) : 'medium') as
            | 'high'
            | 'medium'
            | 'low',
          category: String(it.category || '常规合规').trim().slice(0, 32),
          quote: String(it.quote || '').trim().slice(0, 220),
          reason: String(it.reason || '').trim().slice(0, 260),
          rewriteSuggestion: String(it.rewriteSuggestion || '').trim().slice(0, 300),
        }));

      const hasHigh = issues.some((i) => i.severity === 'high');
      const inferredRisk = hasHigh ? 'high_risk' : issues.length > 0 ? 'caution' : 'safe';
      const rawRisk = String(parsed.riskLevel || '');

      res.json({
        platform: targetPlatform,
        riskLevel: (validRisk.has(rawRisk) ? rawRisk : inferredRisk) as 'safe' | 'caution' | 'high_risk',
        summary: String(parsed.summary || '已完成平台过审预检，请重点关注高/中风险条目。').trim().slice(0, 360),
        issues,
        checklist: (Array.isArray(parsed.checklist) ? parsed.checklist : [])
          .map((x) => String(x || '').trim())
          .filter(Boolean)
          .slice(0, 6),
        modelUsed: actualModel || resolvedModel,
        ...(fallbackInfo ? { fallbackInfo } : {}),
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        advice: formatted.advice,
        provider: formatted.provider,
      });
    }
  });

  // 15. Local Outline Q&A Brainstorm & Cascading Sync Generator
  router.post('/api/ai/outline-brainstorm', async (req, res) => {
    try {
      const {
        novel = {},
        focus = {},
        worldBible = [],
        volumes = [],
        chapters = [],
        history = [],
        prompt = '',
        mode = 'diverge',
        mountedSkills = [],
        model,
        thinkingLevel,
      } = req.body ?? {};

      const cleanPrompt = String(prompt || '').trim();
      if (!cleanPrompt) {
        res.status(400).json({ error: '请输入您对当前剧情的调整诉求或疑问。' });
        return;
      }

      const mountedSkillGuide = Array.isArray(mountedSkills)
        ? mountedSkills
            .filter((s: { name?: string; instruction?: string }) => s && s.instruction)
            .slice(0, 6)
            .map((s: { name?: string; instruction?: string }) => `【挂载 Skill：${String(s.name || '规则')}】\n${String(s.instruction || '').slice(0, 800)}`)
            .join('\n\n')
        : '';

      const focusKind = String(focus?.kind || 'chapter');
      const bibleSummary = (Array.isArray(worldBible) ? worldBible : [])
        .slice(0, 45)
        .map(
          (b: {
            category?: string;
            name?: string;
            description?: string;
            firstChapter?: number;
            targetPayoff?: string;
            resolved?: boolean;
          }) =>
            `- [${b.category || 'note'}] ${String(b.name || '')}${
              b.category === 'foreshadow' ? (b.resolved ? '(已收)' : '(待收)') : ''
            }${b.firstChapter ? `(第${b.firstChapter}章)` : ''}：${String(b.description || '').slice(0, 140)}`
        )
        .join('\n');

      const neighborChapters = (Array.isArray(chapters) ? chapters : [])
        .slice(0, 18)
        .map(
          (c: { chapterNumber: number; title?: string; outline?: string; summary?: string }) =>
            `第${c.chapterNumber}章《${String(c.title || '')}》：${String(
              c.outline || c.summary || '暂无'
            ).slice(0, 220)}`
        )
        .join('\n');

      const historyText = (Array.isArray(history) ? history : [])
        .slice(-6)
        .map(
          (m: { role?: string; content?: string }) =>
            `${m.role === 'user' ? '作者' : '架构师'}：${String(m.content || '').slice(0, 600)}`
        )
        .join('\n\n');

      const focusDescriptor =
        focusKind === 'master_section'
          ? `总纲小节「${String(focus.heading || '')}」`
          : focusKind === 'volume'
            ? `第 ${focus.volumeIndex || ''} 卷「${String(focus.volumeTitle || '')}」卷纲`
            : `第 ${focus.chapterNumber || ''} 章《${String(focus.chapterTitle || '')}》细纲`;

      const modeDirective =
        mode === 'commit_changes'
          ? '当前模式为【落盘推演（commit_changes）】：请根据多轮讨论敲定的最终改动方向，立即生成完整可执行的 `changes` 联动修改清单！必须同时包含：1) 对当前选定焦点的改写后完整内容；2) 所有因此受牵连的前后章细纲、人物设定、世界观规则、力量代价、伏笔或作品核心档案的同步修改项（绝不遗漏因果连锁）。directions 可留空或给 1 条总结。'
          : '当前模式为【问答发散（diverge）】：请先犀利诊断作者指出的剧情问题，在 `reply` 中用编辑口吻给出明确可落地的交流分析，并在 `directions` 中提供 2–3 个互有差异的改法方向（含爽点增益与潜在连带风险）。如果已经明确可以直接给出的小范围同步补丁，也可一并在 `changes` 中附上 1–3 项预览。';

      const input = `${modeDirective}

【作品核心档案】
书名：《${String(novel?.title || '未命名')}》（${String(novel?.categoryLine || '')} · ${String(novel?.platform || '通用网文')}）
核心冲突：${String(novel?.coreConflict || '未填').slice(0, 350)}
世界观规则：${String(novel?.worldRules || '未填').slice(0, 400)}
力量体系：${String(novel?.powerHierarchy || '未填').slice(0, 400)}
金手指：${String(novel?.goldenFinger || '未填').slice(0, 300)}
主角档案：${String(novel?.protagonistIdentity || '未填').slice(0, 260)}

【当前讨论焦点】${focusDescriptor}
${String(focus?.content || '').slice(0, 4500)}

${focus?.surroundingContext ? `【上下游关联上下文】\n${String(focus.surroundingContext).slice(0, 2500)}\n` : ''}
${neighborChapters ? `【周边章节细纲参考】\n${neighborChapters}\n` : ''}
【设定库与伏笔参照】
${bibleSummary || '暂无'}

${historyText ? `【前期问答记录】\n${historyText}\n` : ''}${mountedSkillGuide ? `${mountedSkillGuide}\n\n` : ''}【作者最新提问 / 修改要求】
${cleanPrompt}`;

      const resolvedModel = typeof model === 'string' && model.trim() ? model.trim() : 'gemini-helium';
      const { text: outputText, usage, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
        model: resolvedModel,
        defaultModel: 'gemini-helium',
        thinkingLevel,
        autoThinking: 'medium',
        input,
        systemInstruction:
          '你是资深网文总架构师，擅长局部剧情发散与跨文档因果联动修正。严格输出 JSON：1) reply 用直白有洞见的中文编辑口吻回复；2) directions 给 0-3 个可点击采纳方案；3) changes 中每一项的 afterValue 必须是可直接替换写回的完整正文/设定文本（如修改 chapter 时给出完整重构后的该章细纲并可附 extraMeta 矩阵字段；修改 master_outline 小节时用 section_replace 并填准确的 sectionHeading；若作品总体体量与最初设定相比有增减，总卷数绝不要死板锁死在初始值，务必据实更新「分卷大纲规划」的卷数标题、索引与对应 ### 第X卷 子节，杜绝新旧卷数/卷名自相矛盾；修改/新增人物伏笔世界观时填准确的 bibleName 与 bibleCategory）。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              reply: { type: 'string' },
              directions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    summary: { type: 'string' },
                    riskNote: { type: 'string' },
                  },
                  required: ['title', 'summary', 'riskNote'],
                },
              },
              changes: SYNCED_CHANGE_JSON_SCHEMA,
            },
            required: ['reply', 'directions', 'changes'],
          },
        },
      });

      const parsed = safeJsonParse<{
        reply?: string;
        directions?: Array<{ title?: string; summary?: string; riskNote?: string }>;
        changes?: unknown[];
      }>(outputText, {});

      const normalizedChanges = normalizeSyncedChanges(parsed.changes, {
        novel,
        volumes,
        chapters,
        worldBible,
      });

      res.json({
        reply: String(parsed.reply || '已完成方案推演，请查看下方方向与变更清单。').trim(),
        directions: (Array.isArray(parsed.directions) ? parsed.directions : [])
          .slice(0, 3)
          .map((d) => ({
            title: String(d?.title || '备选方案').trim().slice(0, 48),
            summary: String(d?.summary || '').trim().slice(0, 420),
            riskNote: String(d?.riskNote || '').trim().slice(0, 180),
          }))
          .filter((d) => d.summary),
        changes: normalizedChanges,
        modelUsed: actualModel || resolvedModel,
        ...(usage ? { usage } : {}),
        ...(fallbackInfo ? { fallbackInfo } : {}),
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        advice: formatted.advice,
        provider: formatted.provider,
      });
    }
  });

  // 16. Multi-Round AI Self-Audit & External Review Report Synced Refactor (SSE)
  router.post('/api/ai/multi-round-audit', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const abortCtrl = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        abortCtrl.abort();
      }
    });

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!clientClosed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const heartbeat = setInterval(() => {
      if (!clientClosed && !res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 10000);

    let roundCount = 1;
    let lastRequestedModel = 'gemini-helium';
    let isStrictModel = true;
    const roundResults: Array<{
      round: number;
      focus: string;
      summary: string;
      criticalIssues: string[];
      modelUsed: string;
      durationMs: number;
      usage?: TokenUsagePayload;
    }> = [];

    try {
      const {
        mode = 'self_audit',
        rounds: rawRounds = 2,
        focusAreas = ['logic_timeline', 'power_ledger', 'character_ooc', 'foreshadow_causal', 'pacing_hooks'],
        upstreamFocusHints = [],
        externalReportText = '',
        customDirective = '',
        scope = 'outlines_and_bible',
        startChapter = 1,
        endChapter = 120,
        novel = {},
        volumes = [],
        chapters = [],
        worldBible = [],
        mountedSkills = [],
        priorRounds = [],
        resumeState = null,
        model,
        thinkingLevel,
        strictModel = true,
        chapterBatchSize,
        auditScopeLayer = 'upstream_only',
      } = req.body ?? {};
      isStrictModel = strictModel !== false;
      const effectiveScopeLayer: 'upstream_only' | 'downstream_chapters' | 'full_pipeline' =
        auditScopeLayer === 'downstream_chapters' || auditScopeLayer === 'full_pipeline'
          ? auditScopeLayer
          : 'upstream_only';
      const effectiveBatchSize = Math.min(
        12,
        Math.max(3, Math.round(Number(chapterBatchSize) || 6))
      );

      const auditSkillGuide = Array.isArray(mountedSkills)
        ? mountedSkills
            .filter((s: { name?: string; instruction?: string }) => s && s.instruction)
            .slice(0, 6)
            .map((s: { name?: string; instruction?: string }) => `【挂载 Skill：${String(s.name || '规则')}】\n${String(s.instruction || '').slice(0, 750)}`)
            .join('\n\n')
        : '';

      const resolvedModel = typeof model === 'string' && model.trim() ? model.trim() : 'gemini-helium';
      lastRequestedModel = resolvedModel;
      let lastActualModel = resolvedModel;
      roundCount =
        mode === 'external_report'
          ? 1
          : mode === 'upstream_cascade'
            ? Math.min(2, Math.max(1, Number(rawRounds) || 2))
            : Math.min(3, Math.max(1, Number(rawRounds) || 2));

      if (mode === 'external_report' && !String(externalReportText || '').trim()) {
        sendEvent({ type: 'error', error: '请先粘贴外部 AI 审查报告或修改意见原文。', code: 'EMPTY_REPORT' });
        clearInterval(heartbeat);
        res.end();
        return;
      }

      const sortedChapters = (Array.isArray(chapters) ? chapters : [])
        .filter((c: { chapterNumber?: unknown }) => Number.isFinite(Number(c?.chapterNumber)))
        .sort((a: { chapterNumber: number }, b: { chapterNumber: number }) => a.chapterNumber - b.chapterNumber);

      const filteredChapters =
        scope === 'chapter_range'
          ? sortedChapters.filter(
              (c: { chapterNumber: number }) =>
                c.chapterNumber >= Number(startChapter || 1) && c.chapterNumber <= Number(endChapter || 9999)
            )
          : sortedChapters;

      const selectedChapters = filteredChapters;

      const volumesBlock = (Array.isArray(volumes) ? volumes : [])
        .map(
          (v: { title?: string; arc?: string; chapterCount?: number }, idx: number) =>
            `第${idx + 1}卷《${String(v.title || '')}》（${v.chapterCount || 0}章）：${String(v.arc || '未写卷纲').slice(0, 320)}`
        )
        .join('\n')
        .slice(0, 4200);

      const formatChaptersBlock = (list: typeof selectedChapters, includeExcerpt: boolean) =>
        list
          .map(
            (c: { chapterNumber: number; title?: string; outline?: string; summary?: string; excerpt?: string }) => {
              const parts = [`第${c.chapterNumber}章《${String(c.title || '').slice(0, 50)}》`];
              if (c.outline) parts.push(`细纲：${String(c.outline).slice(0, 320)}`);
              if (c.summary) parts.push(`摘要：${String(c.summary).slice(0, 180)}`);
              if (includeExcerpt && c.excerpt) parts.push(`正文节选：${String(c.excerpt).slice(0, 260)}`);
              return parts.join('\n');
            }
          )
          .join('\n---\n');

      let digestCandidates = selectedChapters;
      let digestStratified = false;
      if (selectedChapters.length > 100) {
        digestStratified = true;
        const head = selectedChapters.slice(0, 20);
        const tail = selectedChapters.slice(-20);
        const midPool = selectedChapters.slice(20, -20);
        const midCount = Math.min(60, midPool.length);
        const stride = midPool.length / midCount;
        const mid: typeof selectedChapters = [];
        for (let i = 0; i < midCount; i++) {
          mid.push(midPool[Math.floor(i * stride)]);
        }
        digestCandidates = [...head, ...mid, ...tail];
      }

      const perLineSummaryBudget = digestCandidates.length > 75 ? 110 : 200;
      const chaptersDigestBlock = digestCandidates
        .map(
          (c: { chapterNumber: number; title?: string; outline?: string; summary?: string }) =>
            `第${c.chapterNumber}章《${String(c.title || '').slice(0, 36)}》：${String(
              c.outline || c.summary || '暂无细纲'
            ).slice(0, perLineSummaryBudget)}`
        )
        .join('\n')
        .slice(0, 24000);

      const omittedByScopeCount = Math.max(0, sortedChapters.length - selectedChapters.length);
      const auditCoverage = {
        totalChapters: sortedChapters.length,
        coveredChapters: selectedChapters.length,
        ...(omittedByScopeCount > 0
          ? {
              omittedChapters: sortedChapters
                .filter((c) => !selectedChapters.some((s) => s.chapterNumber === c.chapterNumber))
                .map((c) => c.chapterNumber)
                .slice(0, 40),
            }
          : {}),
        truncatedNote:
          scope === 'chapter_range'
            ? `分批精审已覆盖区间全部 ${selectedChapters.length} 章（全书共 ${sortedChapters.length} 章）`
            : digestStratified
              ? `L5 分批补丁已逐批扫描全书全部 ${selectedChapters.length} 章；全局总览轮按头/中/尾分层抽样 ${digestCandidates.length} 章以适配单轮上下文`
              : `已覆盖全书全部 ${selectedChapters.length} 章`,
      };

      const bibleBlock = (Array.isArray(worldBible) ? worldBible : [])
        .slice(0, 75)
        .map(
          (b: {
            category?: string;
            name?: string;
            description?: string;
            status?: string;
            firstChapter?: number;
            targetPayoff?: string;
            resolved?: boolean;
          }) =>
            `- [${b.category || 'note'}] ${String(b.name || '')}${
              b.category === 'foreshadow' ? (b.resolved ? '[已收]' : '[待收]') : ''
            }${b.firstChapter ? ` 始第${b.firstChapter}章` : ''}${
              b.targetPayoff ? ` 预期:${b.targetPayoff}` : ''
            }：${String(b.description || '').slice(0, 160)}`
        )
        .join('\n')
        .slice(0, 8000);

      const upstreamHintsText = Array.isArray(upstreamFocusHints)
        ? upstreamFocusHints
            .map((x) => String(x || '').trim())
            .filter(Boolean)
            .slice(0, 8)
            .join('、')
        : '';

      const rawMasterOutline = String(novel?.masterOutline || '');
      const masterOutlineHeadings = (rawMasterOutline.match(/^#{1,3}\s+.+$/gm) || [])
        .map((h) => h.replace(/^#+\s*/, '').trim())
        .filter(Boolean)
        .slice(0, 40);
      const existingVolumeSummary = (Array.isArray(volumes) ? volumes : [])
        .map(
          (v: { title?: string; chapterCount?: number }, idx: number) =>
            `第${idx + 1}卷《${String(v.title || '')}》（现有 ${v.chapterCount || 0} 章）`
        )
        .join('、');

      const bookCoreAndUpstream = `【L1 作品核心档案（最高上游基准）】
书名：《${String(novel?.title || '未命名')}》（${String(novel?.categoryLine || '')} · ${String(novel?.platform || '通用网文')}）
核心卖点/一句话：${String(novel?.tagline || '').slice(0, 240)}
简介：${String(novel?.synopsis || '').slice(0, 480)}
金手指：${String(novel?.goldenFinger || '').slice(0, 400)}
核心冲突：${String(novel?.coreConflict || '').slice(0, 400)}
世界观规则：${String(novel?.worldRules || '').slice(0, 750)}
力量/等级体系：${String(novel?.powerHierarchy || '').slice(0, 750)}
主角人设与升级线：${String(novel?.protagonistIdentity || '').slice(0, 380)} ｜ 路线：${String(novel?.upgradePath || '').slice(0, 380)}

【L2 六维设定库与伏笔台账】
${bibleBlock || '暂无设定条目'}

【L3 全书总大纲现有小节目录（共 ${masterOutlineHeadings.length} 节；修改总纲必须用 section_replace 精确填下列标题）】
${masterOutlineHeadings.length > 0 ? masterOutlineHeadings.map((h) => `- ${h}`).join('\n') : '（当前尚无 Markdown 分节标题）'}

【L3 全书总大纲正文】
${rawMasterOutline.slice(0, 12000) || '暂无总纲'}

【L4 当前真实分卷目录（共 ${Array.isArray(volumes) ? volumes.length : 0} 卷，严禁凭空 add 占位空卷）】
${existingVolumeSummary || '暂无分卷'}
${volumesBlock || '暂无分卷'}`;

      const fullContextBlock = `${bookCoreAndUpstream}${
        effectiveScopeLayer === 'upstream_only'
          ? `\n\n【L5 章节概览（仅作冲突对照，本步严禁输出 chapter 补丁，也严禁改动章节细纲）】\n${chaptersDigestBlock || '暂无章节'}`
          : `\n\n【L5 章节细纲与摘要（共 ${selectedChapters.length} 章，按章序排列）】\n${chaptersDigestBlock || '暂无章节'}`
      }
${auditSkillGuide ? `\n【大纲与审校挂载 Skill 标准】\n${auditSkillGuide}\n` : ''}${
        upstreamHintsText ? `\n【作者标注近期重点调整的上游维度】${upstreamHintsText}\n` : ''
      }${customDirective ? `\n【作者补充指示】\n${String(customDirective).slice(0, 900)}` : ''}`;

      const focusLabelMap: Record<string, string> = {
        logic_timeline: '时间线/空间动线与硬伤BUG',
        power_ledger: '战力数值与代价分账防崩盘',
        character_ooc: '人物OOC/职能重叠/退场止点越界',
        foreshadow_causal: '因果链断裂与伏笔埋复收时序',
        pacing_hooks: '主钩三连/中段注水与爽点空窗',
      };
      const focusText = (Array.isArray(focusAreas) ? focusAreas : [])
        .map((k) => focusLabelMap[String(k)] || String(k))
        .join('、');

      const usageList: Array<TokenUsagePayload | undefined> = [];

      const TOP_DOWN_RULE = `【自上而下严格分级审查与目录框架保护铁律】
必须严格遵循「上游定基准 → 下游顺次适配」的依赖顺序排查：
- L1 作品核心档案（世界观规则/力量体系/金手指/核心矛盾/主角升级线）
- L2 六维设定库与伏笔台账（人物退场止点/规则边界/物品伏笔）
- L3 全书总大纲（阶段节点/体量分配）
- L4 分卷卷纲（仅限已创建的真实分卷）
- L5 章节细纲与已写正文
【目录结构绝对禁止破坏】：
1. 修改 L3 全书总大纲时，严禁使用 action: "update" 整篇覆盖！必须使用 action: "section_replace" 并把 sectionHeading 精确填为上方【现有小节目录】中的标题（输出该小节完整内容）；如需新增规则或补充章节规划，请使用 action: "add" 追加。若作品总体内容相比初始设定已调整体量，L3 总纲中的规划总卷数不要死板锁死在最初数值（如旧版6卷），应以当前最新剧情/体量规划为准，同步对齐标题、分卷索引与各卷子节。
2. 修改 L4 分卷卷纲时，严禁凭空使用 action: "add" 创建 0 章占位空卷！后续规划卷只需写进 L3 总纲「分卷大纲规划」小节，volume 补丁仅限对已有真实分卷执行 action: "update" 修改卷纲 arc。`;

      const CHAPTER_BATCH_SIZE = effectiveBatchSize;
      const chapterBatches: Array<typeof selectedChapters> = [];
      if (effectiveScopeLayer !== 'upstream_only') {
        for (let i = 0; i < selectedChapters.length; i += CHAPTER_BATCH_SIZE) {
          chapterBatches.push(selectedChapters.slice(i, i + CHAPTER_BATCH_SIZE));
        }
      }

      const findingsSchema = {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            severity: { type: 'string', enum: ['high', 'medium', 'low'] },
            category: {
              type: 'string',
              enum: ['timeline', 'character', 'world_rule', 'foreshadow', 'continuity', 'power_ledger', 'pacing'],
            },
            dependencyLevel: { type: 'integer' },
            upstreamTrigger: { type: 'string' },
            downstreamImpacts: { type: 'array', items: { type: 'string' } },
            title: { type: 'string' },
            evidence: { type: 'string' },
            impactScope: { type: 'string' },
            affectedChapters: { type: 'array', items: { type: 'integer' } },
            suggestion: { type: 'string' },
          },
          required: ['severity', 'category', 'title', 'evidence', 'impactScope', 'affectedChapters', 'suggestion'],
        },
      };

      const upstreamChangeSchema = {
        type: 'array',
        items: {
          ...SYNCED_CHANGE_JSON_SCHEMA.items,
          properties: {
            ...SYNCED_CHANGE_JSON_SCHEMA.items.properties,
            target: {
              type: 'string',
              enum: ['novel_field', 'world_bible', 'master_outline', 'volume'],
            },
          },
        },
      };

      const chapterChangeSchema = {
        type: 'array',
        items: {
          ...SYNCED_CHANGE_JSON_SCHEMA.items,
          properties: {
            ...SYNCED_CHANGE_JSON_SCHEMA.items.properties,
            target: { type: 'string', enum: ['chapter'] },
          },
        },
      };

      const multiRoundChapterByNum = new Map<
        number,
        { chapterNumber: number; title?: string; outline?: string; summary?: string; excerpt?: string }
      >();
      for (const c of selectedChapters as Array<{
        chapterNumber: number;
        title?: string;
        outline?: string;
        summary?: string;
        excerpt?: string;
      }>) {
        multiRoundChapterByNum.set(Math.round(c.chapterNumber), c);
      }

      const normalizeFindings = (rawFindings: unknown) =>
        (Array.isArray(rawFindings) ? rawFindings : [])
          .slice(0, 22)
          .map((f: Record<string, unknown>, i: number) => {
            const affected = (Array.isArray(f.affectedChapters) ? f.affectedChapters : [])
              .map((n) => Number(n))
              .filter((n) => Number.isFinite(n));
            const ev = resolveFindingEvidence(affected, multiRoundChapterByNum);
            return {
              id: `mrf-${Date.now().toString(36)}-${i}`,
              severity: f.severity === 'high' || f.severity === 'low' ? f.severity : 'medium',
              category: String(f.category || 'continuity'),
              dependencyLevel:
                Number(f.dependencyLevel) >= 1 && Number(f.dependencyLevel) <= 5
                  ? (Math.round(Number(f.dependencyLevel)) as 1 | 2 | 3 | 4 | 5)
                  : undefined,
              upstreamTrigger: f.upstreamTrigger ? String(f.upstreamTrigger).trim().slice(0, 140) : undefined,
              downstreamImpacts: Array.isArray(f.downstreamImpacts)
                ? f.downstreamImpacts.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10)
                : undefined,
              title: String(f.title || '审校发现'),
              evidence: String(f.evidence || ''),
              impactScope: String(f.impactScope || ''),
              affectedChapters: affected,
              suggestion: String(f.suggestion || ''),
              evidenceLevel: ev.evidenceLevel,
              evidenceRefs: ev.evidenceRefs,
            };
          })
          .sort((a, b) => (a.dependencyLevel ?? 9) - (b.dependencyLevel ?? 9));

      const sanitizedPrior = Array.isArray(priorRounds)
        ? priorRounds
            .filter((p: Record<string, unknown>) => p && typeof p.summary === 'string')
            .map((p: Record<string, unknown>, idx: number) => {
              const rNum = Number(p.round) || idx + 1;
              return {
                round: rNum,
                focus: String(p.focus || `第 ${rNum} 轮审校`).trim(),
                summary: String(p.summary || '').trim(),
                criticalIssues: (Array.isArray(p.criticalIssues) ? p.criticalIssues : [])
                  .map((x) => String(x || '').trim())
                  .filter(Boolean)
                  .slice(0, 14),
                modelUsed: String(p.modelUsed || resolvedModel),
                durationMs: Number(p.durationMs) || 0,
                ...(p.usage && typeof p.usage === 'object' ? { usage: p.usage } : {}),
              };
            })
        : [];

      for (const pr of sanitizedPrior) {
        roundResults.push(pr);
        if (pr.usage) usageList.push(pr.usage as TokenUsagePayload);
      }

      let priorAuditDigest = sanitizedPrior
        .map(
          (pr) =>
            `【第${pr.round}轮纪要】${pr.summary}\n${pr.criticalIssues
              .map((x, idx) => `${idx + 1}. ${x}`)
              .join('\n')}`
        )
        .join('\n\n');

      if (mode !== 'external_report' && effectiveScopeLayer !== 'downstream_chapters') {
        const startRound = sanitizedPrior.length + 1;
        for (let r = startRound; r < roundCount; r++) {
          if (clientClosed || abortCtrl.signal.aborted) break;
          const focusTitle =
            mode === 'upstream_cascade'
              ? '上游变更锚定与下游牵连清单排查'
              : r === 1
                ? 'L1→L5 自顶向下全书扫雷'
                : '交叉核验与上下游波及链追踪';

          sendEvent({
            type: 'round_start',
            round: r,
            totalRounds: roundCount,
            focus: focusTitle,
          });

          const rStart = Date.now();
          const intermediatePrompt =
            mode === 'upstream_cascade'
              ? `${TOP_DOWN_RULE}

请执行【上游设定/总纲变更后的自上而下波及扫描】：
以作者当前的 L1 档案、L2 设定库、L3 全书总纲作为**最新有效真值**，逐层核查 L4 分卷卷纲与 L5 各章细纲（及已写正文）中哪些地方还停留在旧设定、产生数值/时间线/人设/规则冲突！
每一条问题必须写清：【源头上游改动点】→【波及的下游设定/卷纲/章号链路】。\n\n${fullContextBlock}`
              : r === 1
                ? `${TOP_DOWN_RULE}

请执行【第 1 轮 L1→L5 自顶向下深度自审扫雷】（重点：${focusText || '全维度'}）：
1. 按 L1→L2→L3→L4→L5 顺序依次排查真实矛盾点、战力代价倒挂、人物 OOC/止点越界、同类主钩三连与因果断链；
2. 每条问题必须标明所属层级（L1–L5）、源头根因与下游牵连范围。\n\n${fullContextBlock}`
                : `${TOP_DOWN_RULE}

请基于【第 1 轮初审发现】做【第 2 轮交叉核验与因果波及链锁定】：
1. 剔除前文已有合理解释的误报；
2. 按从上游到下游顺序梳理每一条确凿 BUG 的完整联动波及链。\n\n【前期初审记录】\n${priorAuditDigest}\n\n${fullContextBlock}`;

          const { text: out, usage, actualModel: roundActualModel } = await runTextCompletionWithMeta({
            model: resolvedModel,
            defaultModel: 'gemini-helium',
            thinkingLevel,
            autoThinking: 'low',
            disableFailover: isStrictModel,
            allowWeakFallback: false,
            abortSignal: abortCtrl.signal,
            timeoutMs: isStrictModel ? 130000 : 180000,
            onProgress: (p) =>
              sendEvent({
                type: 'progress',
                stage: 'round',
                round: r,
                phase: p.phase,
                chars: p.chars,
                ...(p.preview ? { preview: p.preview } : {}),
              }),
            onFallback: (info) => sendEvent({ type: 'fallback', ...info }),
            input: intermediatePrompt,
            systemInstruction:
              '你是苛刻的长篇小说总审校官，严格按 L1→L5 自上而下顺序输出 JSON：summary（简明总述）与 criticalIssues（数组，每条标明 [L1..L5] 层级、源头与下游波及范围）。',
            jsonSchema: {
              schema: {
                type: 'object',
                properties: {
                  summary: { type: 'string' },
                  criticalIssues: { type: 'array', items: { type: 'string' } },
                },
                required: ['summary', 'criticalIssues'],
              },
            },
          });
          if (roundActualModel) lastActualModel = roundActualModel;
          usageList.push(usage);
          const parsed = safeJsonParse<{ summary?: string; criticalIssues?: string[] }>(out, {});
          const rEntry = {
            round: r,
            focus: focusTitle,
            summary: String(parsed.summary || '已完成本轮自上而下扫描').trim(),
            criticalIssues: (Array.isArray(parsed.criticalIssues) ? parsed.criticalIssues : [])
              .map((x) => String(x || '').trim())
              .filter(Boolean)
              .slice(0, 14),
            modelUsed: roundActualModel || resolvedModel,
            durationMs: Date.now() - rStart,
            ...(usage ? { usage } : {}),
          };
          roundResults.push(rEntry);
          priorAuditDigest = `【第${r}轮纪要】${rEntry.summary}\n${rEntry.criticalIssues.map((x, idx) => `${idx + 1}. ${x}`).join('\n')}`;
          sendEvent({ type: 'round_done', round: rEntry });
        }
      }

      let overviewText = String(resumeState?.partialOverview || '').trim();
      let findings = Array.isArray(resumeState?.partialFindings) ? resumeState.partialFindings : [];
      let upstreamChanges = Array.isArray(resumeState?.upstreamChanges) ? resumeState.upstreamChanges : [];
      const upstreamAlreadyDone =
        effectiveScopeLayer === 'downstream_chapters' ||
        (Boolean(resumeState?.upstreamChangesDone) && roundResults.length >= roundCount);

      if (!upstreamAlreadyDone && !clientClosed && !abortCtrl.signal.aborted) {
        const upstreamStageFocus =
          mode === 'external_report'
            ? '外部报告对齐与 L1→L4 上游定案'
            : mode === 'upstream_cascade'
              ? '锁定上游真值并生成 L1→L4 定案补丁'
              : '复核收敛并优先定案 L1→L4 上游补丁';

        sendEvent({
          type: 'round_start',
          round: roundCount,
          totalRounds: roundCount,
          focus: upstreamStageFocus,
        });
        const rStart = Date.now();

        const stage2APrompt =
          mode === 'external_report'
            ? `${TOP_DOWN_RULE}

请将下方【外部 AI 审查报告 / 责编意见】与全书真实设定对齐：
1. 在 \`findings\` 中按 \`dependencyLevel\`（1→5）自上而下列出成立的 BUG，写清 \`upstreamTrigger\`（源头依据）与 \`downstreamImpacts\`（波及清单）；
2. 在 \`changes\` 中**先只输出 L1–L4 上游定案补丁**（即 \`novel_field\` / \`world_bible\` / \`master_outline\` / \`volume\`），确保全书源头规则与总纲先统一（下一阶段将按此定案逐批修订 L5 章节细纲）。

【外部审查报告原文】
${String(externalReportText).slice(0, 18000)}

${fullContextBlock}`
            : `${TOP_DOWN_RULE}

请完成【上游定案与问题总表生成】（审查维度：${focusText || '全维度'}）：
${priorAuditDigest ? `【前期扫描纪要】\n${priorAuditDigest}\n\n` : ''}要求：
1. 在 \`findings\` 中按 \`dependencyLevel\`（1→5）**严格从 L1 上游到 L5 下游排序**列出全部核实问题，每条标明 \`upstreamTrigger\` 与 \`downstreamImpacts\`；
2. 在 \`changes\` 中**本步先只输出 L1–L4 上游定案补丁**（仅限 \`novel_field\` / \`world_bible\` / \`master_outline\` / \`volume\`），先修稳设定、伏笔台账、总纲与分卷纲（若上游设定本身是作者最新修订后的基准无需修改，则重点补全连带总纲/设定条目/卷纲同步项；后续阶段将严格依据这批上游定案逐批下发 L5 章节细纲补丁）。

${fullContextBlock}`;

        const { text: out2A, usage: u2A, actualModel: stage2AActualModel } = await runTextCompletionWithMeta({
          model: resolvedModel,
          defaultModel: 'gemini-helium',
          thinkingLevel,
          autoThinking: 'low',
          disableFailover: isStrictModel,
          allowWeakFallback: false,
          abortSignal: abortCtrl.signal,
          timeoutMs: isStrictModel ? 140000 : 185000,
          onProgress: (p) =>
            sendEvent({
              type: 'progress',
              stage: 'upstream_patches',
              round: roundCount,
              phase: p.phase,
              chars: p.chars,
              ...(p.preview ? { preview: p.preview } : {}),
            }),
          onFallback: (info) => sendEvent({ type: 'fallback', ...info }),
          input: stage2APrompt,
          systemInstruction:
            '你是墨枢工坊首席长篇架构修复总监。严格遵循 L1→L4 上游优先定案原则输出结构化 JSON（overview, summary, criticalIssues, findings, changes）。本步 changes 仅包含 L1-L4（novel_field, world_bible, master_outline, volume），chapter 级细纲将在下一步按此基准分批生成。',
          jsonSchema: {
            schema: {
              type: 'object',
              properties: {
                overview: { type: 'string' },
                summary: { type: 'string' },
                criticalIssues: { type: 'array', items: { type: 'string' } },
                findings: findingsSchema,
                changes: upstreamChangeSchema,
              },
              required: ['overview', 'summary', 'criticalIssues', 'findings', 'changes'],
            },
          },
        });
        if (stage2AActualModel) lastActualModel = stage2AActualModel;

        usageList.push(u2A);
        const parsed2A = safeJsonParse<Record<string, unknown>>(out2A, {});
        overviewText = String(parsed2A.overview || parsed2A.summary || '已完成全书诊断与上游定案。').trim();
        findings = normalizeFindings(parsed2A.findings);
        upstreamChanges = normalizeSyncedChanges(
          parsed2A.changes,
          {
            novel,
            volumes,
            chapters: selectedChapters,
            worldBible,
          },
          `chg-up-${Date.now().toString(36)}`
        ).filter((c) => {
          // Guard 1: never emit phantom volume 'add' patches in upstream audit
          if (c.target === 'volume' && c.action === 'add') return false;
          // Guard 2: never emit destructive master_outline full-document 'update' over a structured outline
          if (
            c.target === 'master_outline' &&
            c.action === 'update' &&
            masterOutlineHeadings.length >= 2 &&
            c.afterValue.length < rawMasterOutline.length * 0.55
          ) {
            return false;
          }
          return true;
        });

        const finalRoundEntry = {
          round: roundCount,
          focus: upstreamStageFocus,
          summary: String(parsed2A.summary || overviewText).trim(),
          criticalIssues: (Array.isArray(parsed2A.criticalIssues) ? parsed2A.criticalIssues : [])
            .map((x) => String(x || '').trim())
            .filter(Boolean)
            .slice(0, 12),
          modelUsed: stage2AActualModel || resolvedModel,
          durationMs: Date.now() - rStart,
          ...(u2A ? { usage: u2A } : {}),
        };
        const existingIdx = roundResults.findIndex((x) => x.round === roundCount);
        if (existingIdx >= 0) roundResults[existingIdx] = finalRoundEntry;
        else roundResults.push(finalRoundEntry);

        sendEvent({ type: 'round_done', round: finalRoundEntry });
        sendEvent({
          type: 'stage_patch_done',
          stage: 'upstream_patches',
          overview: overviewText,
          findings,
          changes: upstreamChanges,
          totalChapterBatches: chapterBatches.length,
        });
      }

      const startBatchIdx = Math.max(0, Number(resumeState?.completedChapterBatches) || 0);
      const allChapterChanges = Array.isArray(resumeState?.chapterChanges)
        ? [...resumeState.chapterChanges]
        : [];

      const upstreamAnchorDigest = [
        ...findings
          .slice(0, 14)
          .map(
            (f: { severity?: string; title?: string; affectedChapters?: number[]; suggestion?: string }) =>
              `- [${f.severity || 'medium'}] ${f.title || ''}（涉章：${(f.affectedChapters || []).join(',') || '全局'}）-> ${String(f.suggestion || '').slice(0, 160)}`
          ),
        ...upstreamChanges.slice(0, 16).map(
          (c: { target?: string; title?: string; afterValue?: string }) =>
            `- [已定案上游:${c.target}] ${c.title || ''}：${String(c.afterValue || '').slice(0, 200)}`
        ),
      ]
        .join('\n')
        .slice(0, 9000);

      const batchLedger: AuditBatchLedgerItem[] = chapterBatches.map((batchChs, idx) => ({
        batchIndex: idx + 1,
        chapterNumbers: batchChs.map((c: { chapterNumber: number }) => Math.round(c.chapterNumber)),
        status: idx < startBatchIdx ? 'completed' : 'queued',
      }));

      for (let bIdx = startBatchIdx; bIdx < chapterBatches.length; bIdx++) {
        if (clientClosed || abortCtrl.signal.aborted) {
          batchLedger[bIdx].status = 'skipped';
          continue;
        }
        batchLedger[bIdx].status = 'running';
        const batchStartAt = Date.now();
        const batchChs = chapterBatches[bIdx];
        const firstNum = batchChs[0]?.chapterNumber ?? 1;
        const lastNum = batchChs[batchChs.length - 1]?.chapterNumber ?? firstNum;

        sendEvent({
          type: 'round_start',
          round: roundCount,
          totalRounds: roundCount,
          focus: `下游章节细纲分批同步（第 ${firstNum}–${lastNum} 章 · ${bIdx + 1}/${chapterBatches.length} 批）`,
        });

        const includeExcerpt = scope === 'full_book';
        const batchChaptersText = formatChaptersBlock(batchChs, includeExcerpt).slice(0, 16000);

        const batchPrompt = `请根据下方【L1–L4 上游已定案基准与诊断清单】，自前向后审查并生成【第 ${firstNum}–${lastNum} 章】的精确联动修改补丁（仅针对确实受上游定案或本区间内 BUG 波及的章节输出改动；无冲突章节不要硬凑！）。
要求：
1. 本批严格只输出 \`target: "chapter"\` 补丁，并**按 \`chapterNumber\` 从小到大排序**；
2. 每条必须标明 \`upstreamTrigger\`（受哪项上游定案或前章事件牵连）与 \`downstreamImpacts\`（影响后续哪几章）；
3. 若该章已有正文内容且细纲已变导致正文冲突，可设 \`action: "flag_review"\` 并在 \`extraMeta.proseInstruction\` 写明正文待修指导；否则用 \`action: "update"\` 输出完整新版细纲 \`afterValue\`。
${mode === 'external_report' && externalReportText ? `\n【外部报告补充要点】\n${String(externalReportText).slice(0, 4500)}\n` : ''}
【L1–L4 上游已定案基准与全书诊断摘要】
${upstreamAnchorDigest || '以作品现有档案、设定库和总纲为准'}

【作品核心规则快照】
世界观规则：${String(novel?.worldRules || '').slice(0, 500)}
力量层级：${String(novel?.powerHierarchy || '').slice(0, 500)}
总纲参考：${String(novel?.masterOutline || '').slice(0, 3000)}
${customDirective ? `\n【作者补充指示】\n${String(customDirective).slice(0, 500)}\n` : ''}
【本批次待审第 ${firstNum}–${lastNum} 章详细材料】
${batchChaptersText}`;

        try {
          const { text: outBatch, usage: uBatch, actualModel: batchActualModel } = await runTextCompletionWithMeta({
            model: resolvedModel,
            defaultModel: 'gemini-helium',
            thinkingLevel,
            autoThinking: 'low',
            disableFailover: isStrictModel,
            allowWeakFallback: false,
            abortSignal: abortCtrl.signal,
            timeoutMs: isStrictModel ? 120000 : 150000,
            onProgress: (p) =>
              sendEvent({
                type: 'progress',
                stage: 'chapter_patches',
                batchIndex: bIdx + 1,
                totalBatches: chapterBatches.length,
                batchRange: [firstNum, lastNum],
                phase: p.phase,
                chars: p.chars,
                ...(p.preview ? { preview: p.preview } : {}),
              }),
            onFallback: (info) => sendEvent({ type: 'fallback', ...info }),
            input: batchPrompt,
            systemInstruction:
              '你是长篇小说下游章节联动对齐专家。严格依据上游已定案规则，从前向后仅修订本批次内真正需要对齐的章节细纲或标修正文提示。严格输出 JSON `{ changes: [...] }`，每条 afterValue 完整可用。',
            jsonSchema: {
              schema: {
                type: 'object',
                properties: {
                  changes: chapterChangeSchema,
                },
                required: ['changes'],
              },
            },
          });
          if (batchActualModel) lastActualModel = batchActualModel;

          usageList.push(uBatch);
          const parsedBatch = safeJsonParse<{ changes?: unknown[] }>(outBatch, { changes: [] });
          const normalizedBatch = normalizeSyncedChanges(
            parsedBatch.changes,
            {
              novel,
              volumes,
              chapters: batchChs,
              worldBible,
            },
            `chg-b${bIdx + 1}-${Date.now().toString(36)}`
          ).filter((c) => c.target === 'chapter');

          allChapterChanges.push(...normalizedBatch);
          batchLedger[bIdx].status = 'completed';
          batchLedger[bIdx].durationMs = Date.now() - batchStartAt;

          sendEvent({
            type: 'stage_patch_done',
            stage: 'chapter_patches',
            batchIndex: bIdx + 1,
            totalBatches: chapterBatches.length,
            batchRange: [firstNum, lastNum],
            changes: normalizedBatch,
          });
        } catch (batchErr) {
          batchLedger[bIdx].durationMs = Date.now() - batchStartAt;
          if (abortCtrl.signal.aborted || clientClosed || (batchErr instanceof Error && batchErr.name === 'AbortError')) {
            batchLedger[bIdx].status = 'skipped';
            batchLedger[bIdx].error = '已中止';
            for (let rem = bIdx + 1; rem < batchLedger.length; rem++) batchLedger[rem].status = 'skipped';
            throw batchErr;
          }
          batchLedger[bIdx].status = 'failed';
          batchLedger[bIdx].error = batchErr instanceof Error ? batchErr.message : '批次执行失败';
        }
      }

      const finalCoverage = buildAuditCoverageMeta({
        allChapterNumbers: sortedChapters.map((c: { chapterNumber: number }) => Math.round(c.chapterNumber)),
        batchLedger,
        aborted: clientClosed || abortCtrl.signal.aborted,
        scopeNote: auditCoverage.truncatedNote,
      });

      const mergedChanges = sortChangesTopDown([...upstreamChanges, ...allChapterChanges]);
      const totalUsage = mergeUsagePayloads(usageList);
      if (totalUsage) sendEvent({ type: 'usage', usage: totalUsage });
      const resolvedOverview =
        finalCoverage.runStatus === 'partial'
          ? `[局部完成 ${finalCoverage.coveredChapters}/${finalCoverage.totalChapters} 章] ${overviewText || '部分批次未完成，已保留其余已完成阶段补丁。'}`
          : overviewText || '已完成自上而下全书联动审修。';
      sendEvent({
        type: 'result',
        result: {
          mode,
          overview: resolvedOverview,
          rounds: roundResults,
          findings,
          changes: mergedChanges,
          coverage: finalCoverage,
          modelUsed: lastActualModel,
          ...(totalUsage ? { totalUsage } : {}),
        },
      });
    } catch (err) {
      const formatted = formatApiError(err);
      const isAbortOrTimeout =
        (err instanceof Error && err.name === 'AbortError') ||
        /aborted|timeout|timed out/i.test(formatted.message || '');
      const completedCount = roundResults.length;
      const message = isAbortOrTimeout
        ? `第 ${Math.min(roundCount, completedCount + 1)}/${roundCount} 轮等待模型（${lastRequestedModel}）响应超时或连接中断${isStrictModel ? '（已按严格模式止损，未自动降级至低能力模型）' : ''}，已保留阶段断点，可直接切换「1 轮直出」或高能力强模型续跑。`
        : formatted.message;
      sendEvent({
        type: 'error',
        error: message,
        code: isAbortOrTimeout ? 'ROUND_TIMEOUT' : formatted.code,
        advice: isAbortOrTimeout
          ? '已保留已完成阶段与补丁批次，点击「从断点精确续跑」或一键切换 DeepSeek V4 Pro / Qwen4 Max 接续（不会静默降级至 Flash Lite）'
          : formatted.advice,
        httpStatus: formatted.status,
        provider: formatted.provider,
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // 18. Ten-Dimension Single-Book Deep Scorecard & P0/P1/P2 Fix Advisor
  router.post('/api/ai/ten-dim-audit', async (req, res) => {
    try {
      const {
        novel = {},
        volumes = [],
        chapters = [],
        worldBible = [],
        objectiveStats = {},
        previousReportSummary = null,
        mountedSkills = [],
        model,
        thinkingLevel,
      } = req.body ?? {};

      const resolvedModel = resolveModel(typeof model === 'string' ? model : undefined, 'gemini-4-hydrogen');

      const skillBlock = Array.isArray(mountedSkills)
        ? mountedSkills
            .filter((s: { name?: string; instruction?: string }) => s && s.instruction)
            .slice(0, 6)
            .map((s: { name?: string; instruction?: string }) => `- ${String(s.name || '规则')}：${String(s.instruction || '').slice(0, 400)}`)
            .join('\n')
        : '';

      type TenDimChapterInput = {
        chapterNumber: number;
        title?: string;
        outline?: string;
        summary?: string;
        wordCount?: number;
        excerpt?: string;
      };
      const allSortedChapters = ((Array.isArray(chapters) ? chapters : []) as TenDimChapterInput[])
        .filter((c) => Number.isFinite(Number(c?.chapterNumber)))
        .sort((a, b) => a.chapterNumber - b.chapterNumber);

      const volumesBlock = (Array.isArray(volumes) ? volumes : [])
        .map(
          (v: { title?: string; arc?: string; chapterCount?: number }, idx: number) =>
            `第${idx + 1}卷《${String(v.title || '')}》（${v.chapterCount || 0}章）：${String(v.arc || '未填卷纲').slice(0, 260)}`
        )
        .join('\n')
        .slice(0, 3200);

      let outlineSampleChapters = allSortedChapters;
      if (allSortedChapters.length > 90) {
        const picked = new Set<number>();
        for (let i = 0; i < 20; i++) picked.add(i);
        for (let i = allSortedChapters.length - 20; i < allSortedChapters.length; i++) picked.add(i);
        const midPool = allSortedChapters.slice(20, -20);
        const midTarget = 50;
        const stride = midPool.length / midTarget;
        for (let k = 0; k < midTarget; k++) {
          picked.add(20 + Math.floor(k * stride));
        }
        outlineSampleChapters = Array.from(picked)
          .sort((a, b) => a - b)
          .map((idx) => allSortedChapters[idx]);
      }

      const perOutlineBudget = outlineSampleChapters.length > 60 ? 120 : 220;
      const chapterLines: string[] = [];
      const coveredOutlineChaps = new Set<number>();
      let chaptersBlockChars = 0;
      for (const c of outlineSampleChapters) {
        const line = `第${c.chapterNumber}章《${String(c.title || '').slice(0, 40)}》(${c.wordCount || 0}字)：${String(
          c.outline || c.summary || '暂无细纲'
        ).slice(0, perOutlineBudget)}`;
        if (chaptersBlockChars + line.length + 1 > 16000 && chapterLines.length > 0) break;
        chapterLines.push(line);
        coveredOutlineChaps.add(c.chapterNumber);
        chaptersBlockChars += line.length + 1;
      }
      const chaptersBlock = chapterLines.join('\n');

      const draftedCandidates = allSortedChapters.filter(
        (c) => typeof c.excerpt === 'string' && c.excerpt.trim().length > 0
      );
      const proseSamplePicked: TenDimChapterInput[] = [];
      if (draftedCandidates.length <= 5) {
        proseSamplePicked.push(...draftedCandidates);
      } else {
        const indices = new Set<number>([
          0,
          1,
          Math.floor(draftedCandidates.length / 2),
          draftedCandidates.length - 2,
          draftedCandidates.length - 1,
        ]);
        for (const idx of Array.from(indices).sort((a, b) => a - b)) {
          proseSamplePicked.push(draftedCandidates[idx]);
        }
      }
      const sampledProseChapters = proseSamplePicked.map((c) => c.chapterNumber);
      const proseSamplesBlock = proseSamplePicked
        .map(
          (c) =>
            `--- 第${c.chapterNumber}章《${String(c.title || '').slice(0, 40)}》正文节选 ---\n${String(c.excerpt || '').slice(0, 900)}`
        )
        .join('\n\n')
        .slice(0, 4800);

      const coveredTotalSet = new Set<number>([...coveredOutlineChaps, ...sampledProseChapters]);
      const omittedChapters = allSortedChapters
        .filter((c) => !coveredTotalSet.has(c.chapterNumber))
        .map((c) => c.chapterNumber);
      const tenDimCoverageRate =
        allSortedChapters.length > 0
          ? Math.round((coveredTotalSet.size / allSortedChapters.length) * 1000) / 10
          : 100;
      const tenDimCoverage = {
        totalChapters: allSortedChapters.length,
        coveredChapters: coveredTotalSet.size,
        sampledProseChapters,
        coverageRate: tenDimCoverageRate,
        sampledProseRatio:
          allSortedChapters.length > 0
            ? Math.round((sampledProseChapters.length / allSortedChapters.length) * 1000) / 10
            : 0,
        runStatus: (omittedChapters.length > 0 ? 'partial' : 'completed') as 'partial' | 'completed',
        ...(omittedChapters.length > 0 ? { omittedChapters: omittedChapters.slice(0, 40) } : {}),
        ...(omittedChapters.length > 0
          ? { truncatedNote: `已按头/中/尾分层抽样覆盖 ${coveredTotalSet.size}/${allSortedChapters.length} 章，并附 ${sampledProseChapters.length} 章真实正文抽检` }
          : sampledProseChapters.length > 0
            ? { truncatedNote: `已覆盖全部 ${allSortedChapters.length} 章，并附 ${sampledProseChapters.length} 章正文文风抽检` }
            : undefined),
      };

      const bibleBlock = (Array.isArray(worldBible) ? worldBible : [])
        .slice(0, 60)
        .map(
          (b: {
            category?: string;
            name?: string;
            description?: string;
            firstChapter?: number;
            targetPayoff?: string;
            resolved?: boolean;
          }) =>
            `- [${b.category || 'note'}] ${String(b.name || '')}${
              b.category === 'foreshadow' ? (b.resolved ? '[已收]' : '[待收]') : ''
            }${b.firstChapter ? ` 始第${b.firstChapter}章` : ''}${
              b.targetPayoff ? ` -> ${b.targetPayoff}` : ''
            }：${String(b.description || '').slice(0, 140)}`
        )
        .join('\n')
        .slice(0, 6000);

      const TEN_DIM_DEFS: Array<{ key: string; label: string }> = [
        { key: 'genre_positioning', label: '题材定位与卖点' },
        { key: 'character_arc', label: '人设弧光与职能' },
        { key: 'world_cost_consistency', label: '世界观与代价自洽' },
        { key: 'plot_logic', label: '情节因果与逻辑' },
        { key: 'pacing_rhythm', label: '节奏起伏与空窗控制' },
        { key: 'payoff_conflict', label: '爽点矩阵与冲突升级' },
        { key: 'suspense_hooks', label: '悬念设置与主钩轮换' },
        { key: 'emotion_stops', label: '情感线与止点控制' },
        { key: 'chapter_planning', label: '章节规划与细纲密实度' },
        { key: 'style_commercial_retention', label: '文风质感与商业留存' },
      ];

      const prompt = `请担任中文网文首席审稿主编，对下方单本作品执行一次客观、苛刻且极具可执行性的【十维单书深度自检评分】。
每维满分 10 分（允许 0.5 分步长），十维合计满分 100 分；必须先对照【客观机检统计】，再对每个维度给出事实依据与改进定位。

【客观机检统计（本地真实扫描输入）】
- 分卷数：${objectiveStats.volumeCount ?? 0} 卷 ｜ 总章数：${objectiveStats.chapterCount ?? 0} 章
- 细纲覆盖率：${objectiveStats.outlinedRatio ?? 0}% ｜ 正文动笔率：${objectiveStats.draftedRatio ?? 0}% ｜ 平均细纲长度：${objectiveStats.avgOutlineWords ?? 0} 字
- 同类主钩连续三连预警：${objectiveStats.hookStreakCount ?? 0} 处
- 最长无明显爽点空窗：${objectiveStats.maxPayoffGap ?? 0} 章
- 伏笔账本：已回收 ${objectiveStats.foreshadowClosedCount ?? 0} 条 ｜ 待回收 ${objectiveStats.foreshadowOpenCount ?? 0} 条 ｜ 埋收/时序异常 ${objectiveStats.foreshadowIssueCount ?? 0} 处
- 设定库条目总数：${objectiveStats.bibleCount ?? 0} 条
${
  previousReportSummary
    ? `\n【上轮自检历史基线】上次总分 ${previousReportSummary.totalScore}/100，本次请结合最新变动客观升降。\n`
    : ''
}
${skillBlock ? `\n【本作品挂载创作 Skill 准绳】\n${skillBlock}\n` : ''}

【作品核心档案】
书名：《${String(novel?.title || '未命名')}》（${String(novel?.channel || '通用')} · ${String(novel?.categoryLine || '')} · ${String(novel?.platform || '通用网文')} · 目标${novel?.targetWordCountWan || 100}万字）
卖点：${String(novel?.tagline || '未填').slice(0, 220)}
简介：${String(novel?.synopsis || '未填').slice(0, 450)}
金手指：${String(novel?.goldenFinger || '未填').slice(0, 350)}
核心冲突：${String(novel?.coreConflict || '未填').slice(0, 350)}
世界观规则：${String(novel?.worldRules || '未填').slice(0, 600)}
力量层级：${String(novel?.powerHierarchy || '未填').slice(0, 600)}
主角与升级线：${String(novel?.protagonistIdentity || '未填').slice(0, 350)} ｜ ${String(novel?.upgradePath || '未填').slice(0, 350)}

【全书总纲】
${String(novel?.masterOutline || '暂无总纲').slice(0, 6500)}

【分卷卷纲】
${volumesBlock || '暂无分卷'}

【六维设定库与伏笔】
${bibleBlock || '暂无设定'}

【章节细纲摘要（采样覆盖 ${coveredOutlineChaps.size}/${allSortedChapters.length} 章）】
${chaptersBlock || '暂无章节'}

【正文文风与节奏代表章抽样（共 ${sampledProseChapters.length} 章）】
${proseSamplesBlock || '暂无已动笔正文，请结合细纲密度与设定判断商业留存风险'}

评分硬规则：
1. 严格按以下十个维度键名输出全部 10 项：
   ${TEN_DIM_DEFS.map((d) => `${d.key}(${d.label})`).join('、')}
2. 分数必须诚实拉开差距：明显缺失或存在结构硬伤的维度务必给 < 7.0 分并标为「薄弱」或「高危」，绝不客套一律给 8 分以上；若本轮客观指标显示全书细纲/总纲尚处于初期极简阶段，应如实扣分并指明缺口所在。
3. 在 \`defects\` 中列出 P0（阻塞动笔/崩盘隐患）、P1（明显影响追读）、P2（精修拔高）缺陷，**每条缺陷必须给出 2 个或 3 个互有取舍的改法（fixOptions）**，以便作者点击后直接驱动 AI 联动修改。`;

      const { text: outputText, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
        model: resolvedModel,
        defaultModel: 'gemini-4-hydrogen',
        thinkingLevel,
        autoThinking: 'medium',
        input: prompt,
        systemInstruction:
          '你是墨枢工坊十维主审主编。严格输出合规 JSON：verdict（一句总评如“良 · 局部战力账本待封口，修完 P0/P1 后可批量动笔”）、dimensions（固定10项）、defects（含 severity P0/P1/P2，每条至少 2 个可选 fixOptions）。严禁虚构不存在的角色或情节。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              verdict: { type: 'string' },
              dimensions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    key: {
                      type: 'string',
                      enum: TEN_DIM_DEFS.map((d) => d.key),
                    },
                    label: { type: 'string' },
                    score: { type: 'number' },
                    status: { type: 'string', enum: ['优', '良', '薄弱', '高危'] },
                    basis: { type: 'string' },
                    weaknessHint: { type: 'string' },
                  },
                  required: ['key', 'label', 'score', 'status', 'basis', 'weaknessHint'],
                },
              },
              defects: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    severity: { type: 'string', enum: ['P0', 'P1', 'P2'] },
                    dimensionKey: {
                      type: 'string',
                      enum: TEN_DIM_DEFS.map((d) => d.key),
                    },
                    title: { type: 'string' },
                    locationHint: { type: 'string' },
                    description: { type: 'string' },
                    fixOptions: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          label: { type: 'string' },
                          strategy: { type: 'string' },
                          impactScope: { type: 'string' },
                        },
                        required: ['label', 'strategy', 'impactScope'],
                      },
                    },
                  },
                  required: ['severity', 'dimensionKey', 'title', 'locationHint', 'description', 'fixOptions'],
                },
              },
            },
            required: ['verdict', 'dimensions', 'defects'],
          },
        },
      });

      const parsed = safeJsonParse<{
        verdict?: string;
        dimensions?: Array<Record<string, unknown>>;
        defects?: Array<Record<string, unknown>>;
      }>(outputText, {});

      const rawDimMap = new Map<string, Record<string, unknown>>();
      for (const d of Array.isArray(parsed.dimensions) ? parsed.dimensions : []) {
        if (d && typeof d.key === 'string') {
          rawDimMap.set(d.key, d);
        }
      }

      const draftedRatioNum = Number(objectiveStats?.draftedRatio ?? 0);
      const tenDimChapterMap = new Map<number, TenDimChapterInput>();
      for (const ch of allSortedChapters) {
        tenDimChapterMap.set(Math.round(ch.chapterNumber), ch);
      }

      const prevDims = previousReportSummary?.dimensionScores || {};
      const dimensions = TEN_DIM_DEFS.map((def) => {
        const item = rawDimMap.get(def.key) || {};
        const rawScore = Number(item.score);
        const bounded = Number.isFinite(rawScore)
          ? Math.round(Math.max(0, Math.min(10, rawScore)) * 2) / 2
          : 6;
        const computedStatus: '优' | '良' | '薄弱' | '高危' =
          item.status === '优' || item.status === '良' || item.status === '薄弱' || item.status === '高危'
            ? item.status
            : bounded >= 8.5
              ? '优'
              : bounded >= 7
                ? '良'
                : bounded >= 5.5
                  ? '薄弱'
                  : '高危';
        const prevVal = typeof prevDims[def.key] === 'number' ? prevDims[def.key] : undefined;
        const evidenceLevel = classifyTenDimEvidenceLevel(
          def.key as TenDimKey,
          sampledProseChapters.length,
          draftedRatioNum
        );
        return {
          key: def.key,
          label: def.label,
          score: bounded,
          maxScore: 10 as const,
          status: computedStatus,
          basis: String(item.basis || '暂无充分设定依据，建议补充该维度核心约束。').trim(),
          weaknessHint: String(item.weaknessHint || '').trim(),
          evidenceLevel,
          sampledChapterCount:
            def.key === 'style_commercial_retention'
              ? sampledProseChapters.length
              : coveredOutlineChaps.size,
          ...(prevVal !== undefined ? { delta: Math.round((bounded - prevVal) * 2) / 2 } : {}),
        };
      });

      const totalScore =
        Math.round(dimensions.reduce((sum, d) => sum + d.score, 0) * 10) / 10;

      const validKeySet = new Set(TEN_DIM_DEFS.map((d) => d.key));
      const defects = (Array.isArray(parsed.defects) ? parsed.defects : [])
        .slice(0, 14)
        .map((d, idx) => {
          const rawSev = String(d.severity || 'P1').toUpperCase();
          const severity: 'P0' | 'P1' | 'P2' =
            rawSev === 'P0' || rawSev === 'P2' ? rawSev : 'P1';
          const dimKey =
            typeof d.dimensionKey === 'string' && validKeySet.has(d.dimensionKey)
              ? d.dimensionKey
              : 'plot_logic';
          const rawOptions = Array.isArray(d.fixOptions) ? d.fixOptions : [];
          const fixOptions = rawOptions
            .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
            .slice(0, 3)
            .map((o, oIdx) => ({
              label: String(o.label || `方案 ${String.fromCharCode(65 + oIdx)}`).trim(),
              strategy: String(o.strategy || '').trim(),
              impactScope: String(o.impactScope || '关联总纲与细纲').trim(),
            }))
            .filter((o) => o.strategy);
          if (fixOptions.length < 2) {
            fixOptions.push({
              label: fixOptions.length === 0 ? '方案 A：结构补充闭环' : '方案 B：精简降险微调',
              strategy: '将该缺陷涉及的设定规则与前后章细纲补全因果衔接，并同步核对人物档案与伏笔账本。',
              impactScope: '总纲 / 受影响章节细纲 / 设定台账',
            });
            if (fixOptions.length < 2) {
              fixOptions.push({
                label: '方案 B：局部前置铺垫',
                strategy: '在前一卷/前序章节插入一行铺垫信号，降低后续反转或规则触发的突兀感。',
                impactScope: '前序章节细纲 / 伏笔库',
              });
            }
          }
          const locationHint = String(d.locationHint || '全书架构').trim();
          const mentionedNums = Array.from(locationHint.matchAll(/第\s*(\d+)\s*章/g))
            .map((m) => Number(m[1]))
            .filter((n) => Number.isFinite(n) && n >= 1);
          const ev = resolveFindingEvidence(
            mentionedNums,
            tenDimChapterMap,
            classifyTenDimEvidenceLevel(dimKey as TenDimKey, sampledProseChapters.length, draftedRatioNum)
          );
          return {
            id: `tdef-${Date.now().toString(36)}-${idx}`,
            severity,
            dimensionKey: dimKey,
            title: String(d.title || '待修补结构点').trim(),
            locationHint,
            description: String(d.description || '').trim(),
            fixOptions,
            evidenceLevel: ev.evidenceLevel,
            ...(ev.evidenceRefs.length > 0 ? { evidenceRefs: ev.evidenceRefs } : {}),
          };
        });

      res.json({
        id: `td_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        novelId: String(novel?.id || ''),
        createdAt: Date.now(),
        modelUsed: actualModel || resolvedModel,
        ...(fallbackInfo ? { fallbackInfo } : {}),
        totalScore,
        verdict: String(parsed.verdict || `十维综合 ${totalScore}/100，建议优先处理薄弱项与 P0/P1 缺陷。`).trim(),
        objectiveStats,
        dimensions,
        defects,
        coverage: tenDimCoverage,
        ...(typeof previousReportSummary?.totalScore === 'number'
          ? { previousTotalScore: previousReportSummary.totalScore }
          : {}),
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        advice: formatted.advice,
        provider: formatted.provider,
      });
    }
  });

  return router;
}
