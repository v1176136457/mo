import { Router } from 'express';
import { runTextCompletionWithMeta } from '../providers/textRunner.ts';
import { formatApiError } from '../utils/errors.ts';
import { safeJsonParse } from '../utils/json.ts';
import { PLATFORM_STYLE_GUIDE } from '../utils/syncedChanges.ts';

export function createCreationRouter(): Router {
  const router = Router();

  // 1. Inspiration Sparks 3x3 Card Draw (Step 2: worldview / Step 3: protagonist / Step 4: goldenFinger)
  router.post('/api/ai/wizard-cards', async (req, res) => {
    try {
      const {
        step = 'worldview',
        model,
        thinkingLevel,
        channel = '男频',
        genre = '',
        subGenre = '',
        tags = [],
        selectedWorldview,
        selectedProtagonist,
        customHint = '',
        mountedSkills = [],
      } = req.body ?? {};

      const mountedSkillGuide = Array.isArray(mountedSkills)
        ? mountedSkills
            .filter((s: { name?: string; instruction?: string }) => s && s.instruction)
            .slice(0, 6)
            .map((s: { name?: string; instruction?: string }) => `【挂载 Skill：${String(s.name || '规则')}】\n${String(s.instruction || '').slice(0, 900)}`)
            .join('\n\n')
        : '';

      const stepDescMap: Record<string, string> = {
        worldview: '生成 9 张完全不同、脑洞炸裂、适合长篇连载的「世界观与底层规则」卡片。每张卡片必须给出具体的规则漏洞/博弈空间，让读者一眼看到爽点天花板。',
        protagonist: '基于已锁定的频道、赛道与世界观，生成 9 张性格迥异、极有辨识度、反差感强的「主角人设」卡片（包含前世/身份、处境痛点、行事嘴脸与核心弱点）。',
        goldenFinger: '基于已锁定的世界观与主角人设，生成 9 张自带“硬核限制/代价/反噬”而非无脑外挂的「金手指核心机制」卡片（写明能力机制、收益形态与触发限制）。',
      };

      const prompt = `你是一位爆款网文策划主编，正在指导作者通过九宫格抽卡完成立项。
当前步骤：${stepDescMap[step] || stepDescMap.worldview}

已锁定创作参数：
- 频道：${channel}
- 主赛道：${genre || '多题材融合'}${subGenre ? ` · 细分：${subGenre}` : ''}
- 标签偏好：${Array.isArray(tags) && tags.length ? tags.join('、') : '自由创新'}
${selectedWorldview ? `- 已选世界观：【${selectedWorldview.title}】${selectedWorldview.description}` : ''}
${selectedProtagonist ? `- 已选主角人设：【${selectedProtagonist.title}】${selectedProtagonist.description}` : ''}
${customHint ? `- 作者额外指定方向：${customHint}` : ''}
${mountedSkillGuide ? `\n【本轮立项挂载 Skill 约束（务必落地体现）】\n${mountedSkillGuide}\n` : ''}

要求：严格返回 9 张差异化卡片。每张卡片包含：
- title：6-14字吸睛标题
- description：70-130字具体设定描述（有画面感和冲突感）
- axis：核心机制轴（如“轴：因果金融化：把业力债务变成可转让工具”）
- tags：3-4 个简短标签`;

      const completionMeta = await runTextCompletionWithMeta({
        model,
        defaultModel: 'gemini-3.5-flash-lite',
        thinkingLevel,
        autoThinking: 'low',
        input: prompt,
        systemInstruction: '严格返回 JSON，cards 数组长度必须为 9，不要照搬现成网文专有名词。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              leadIn: { type: 'string' },
              cards: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    description: { type: 'string' },
                    axis: { type: 'string' },
                    tags: { type: 'array', items: { type: 'string' } },
                  },
                  required: ['title', 'description', 'axis', 'tags'],
                },
              },
            },
            required: ['leadIn', 'cards'],
          },
        },
      });

      const data = safeJsonParse<{ leadIn: string; cards: unknown[] }>(completionMeta.text, {
        leadIn: '',
        cards: [],
      });
      res.json({
        ...data,
        ...(completionMeta.fallbackInfo
          ? { fallbackInfo: completionMeta.fallbackInfo, modelUsed: completionMeta.actualModel }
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

  // 2. Unified Project Pitch Generator (supports wizard / imitation / import / furnace)
  router.post('/api/ai/pitch', async (req, res) => {
    try {
      const {
        mode = 'wizard',
        model,
        thinkingLevel,
        targetWordCountWan = 100,
        platform = '番茄爽文',
        preferenceNote = '',
        channel = '男频',
        genre = '',
        subGenre = '',
        tags = [],
        worldview,
        protagonist,
        goldenFinger,
        books = [],
        importTitle = '',
        importGenre = '',
        rawText = '',
        mountedSkills = [],
      } = req.body ?? {};

      const mountedSkillGuide = Array.isArray(mountedSkills)
        ? mountedSkills
            .filter((s: { name?: string; instruction?: string }) => s && s.instruction)
            .slice(0, 6)
            .map((s: { name?: string; instruction?: string }) => `【挂载 Skill：${String(s.name || '规则')}】\n${String(s.instruction || '').slice(0, 1000)}`)
            .join('\n\n')
        : '';

      let sourceBrief = '';
      if (mode === 'wizard') {
        sourceBrief = `【模式：灵感火花抽卡整合】
频道：${channel} | 赛道：${genre}${subGenre ? `·${subGenre}` : ''} | 标签：${(tags || []).join('、')}
世界观卡片：${worldview?.title || ''} — ${worldview?.description || ''}
主角人设卡片：${protagonist?.title || ''} — ${protagonist?.description || ''}
金手指机制卡片：${goldenFinger?.title || ''} — ${goldenFinger?.description || ''}`;
      } else if (mode === 'imitation') {
        const ref = Array.isArray(books) ? books[0] : null;
        sourceBrief = `【模式：爆款仿写（拆结构、换皮原创）】
参考作品：《${ref?.title || '未命名参考'}》（类型：${ref?.genre || '通用'}）
参考特点/摘录：${(ref?.traits || '') + '\n' + (ref?.excerpt || '').slice(0, 4000)}
注意：严禁照搬参考作品主角名、地名与具体桥段，只借鉴其开篇节奏、情绪钩子与结构公式。`;
      } else if (mode === 'import') {
        sourceBrief = `【模式：智能导入立项（整理并补全缺失项）】
给定书名（可选）：${importTitle || '待定'}
给定赛道（可选）：${importGenre || '由文本自动识别'}
作者原始零散资料：
${String(rawText || '').slice(0, 24000)}`;
      } else if (mode === 'furnace') {
        const totalWeight =
          (books || []).reduce((s: number, b: { weight?: number }) => s + Math.max(1, Number(b.weight || 1)), 0) || 1;
        const listStr = (books || [])
          .map((b: { title?: string; isPrimary?: boolean; weight?: number; traits?: string; excerpt?: string }, idx: number) => {
            const pct = Math.round((Math.max(1, Number(b.weight || 1)) / totalWeight) * 100);
            return `参考 ${idx + 1}（${b.isPrimary ? '主参考' : '辅助'} · 权重 ${pct}%）：《${b.title || '未命名'}》
亮点与拆解诉求：${b.traits || '未填写'}
样章片段：${(b.excerpt || '').slice(0, 2200) || '按公认流派技法融合'}`;
          })
          .join('\n\n');
        sourceBrief = `【模式：炼字熔炉（1~3部多书权重融合）】\n${listStr}`;
      }

      const prompt = `请担任中文商业网文顶级策划，基于以下输入生成一份可直接进入创作台的完整《小说立项书》。
预计总篇幅：${targetWordCountWan} 万字
目标发布平台：${platform}（${PLATFORM_STYLE_GUIDE[platform] || PLATFORM_STYLE_GUIDE['通用网文']}）
${preferenceNote ? `作者补充创作偏好：${preferenceNote}\n` : ''}
${mountedSkillGuide ? `\n【本轮立项挂载 Skill（必须在设定与开篇规则中切实贯彻）】\n${mountedSkillGuide}\n` : ''}
${sourceBrief}

请输出以下结构化立项内容：
1. titles：9 个风格略有差异、可直接使用的爆款候选书名；
2. categoryLine：赛道定位字符串（如“玄幻脑洞 · 修真商战”）；
3. tags：4-6 个核心卖点标签；
4. goldenSynopsis：200-300 字极具代入感与钩子的市场黄金简介（开首一句请符合“【具体主角身份】在【高压处境】中，凭借【独特优势】，不断解决【核心冲突】，走向【长期目标】”的一句话卖点公式）；
5. styleStandard：叙事视角与核心文风标准（narrative、sentenceStyle、dialogueRatio、twistDensity）；
6. protagonistAppearance：主角外貌与第一眼记忆点（少而准的外显视觉/物件符号，忌堆形容词）；
7. protagonistIdentity：主角身份、核心欲望（想要什么/怕失去什么/底线）、处境痛点与互相关联的优点/缺陷；
8. upgradePath：主角三阶段成长/升级路线（1.0 / 2.0 / 3.0，须附带递增代价与圈层跃迁）；
9. coreConflict：120-200 字贯穿全书的核心矛盾、反派合理压迫力与时间/代价压力；
10. worldRules：200-300 字世界观底层运行铁律；
11. powerHierarchy：等级体系/力量边界说明（含各阶名称与限制，总阶数精炼控制在 7-10 阶内）；
12. goldenFinger：精炼后的金手指名称、正反馈机制与硬性代价/冷却限制；
13. openingHook：第 1 章 5 秒开篇切入场景建议（优先即时冲突/强悬念/危机处境/反转开局四类钩子，立刻绑定主角，禁百科铺垫）；
14. initialBibleEntries：4-6 条首批核心设定条目（category 限 worldview/character/foreshadow/location/item/event）。`;

      const completionMeta = await runTextCompletionWithMeta({
        model,
        defaultModel: 'gemini-helium',
        thinkingLevel,
        autoThinking: 'medium',
        input: prompt,
        systemInstruction: '严格按照 JSON Schema 输出完整可执行的中文网文立项书，所有专有名词必须完全原创。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              titles: { type: 'array', items: { type: 'string' } },
              categoryLine: { type: 'string' },
              tags: { type: 'array', items: { type: 'string' } },
              goldenSynopsis: { type: 'string' },
              styleStandard: {
                type: 'object',
                properties: {
                  narrative: { type: 'string' },
                  sentenceStyle: { type: 'string' },
                  dialogueRatio: { type: 'string' },
                  twistDensity: { type: 'string' },
                },
                required: ['narrative', 'sentenceStyle', 'dialogueRatio', 'twistDensity'],
              },
              protagonistAppearance: { type: 'string' },
              protagonistIdentity: { type: 'string' },
              upgradePath: { type: 'string' },
              coreConflict: { type: 'string' },
              worldRules: { type: 'string' },
              powerHierarchy: { type: 'string' },
              goldenFinger: { type: 'string' },
              openingHook: { type: 'string' },
              initialBibleEntries: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    category: {
                      type: 'string',
                      enum: ['worldview', 'character', 'foreshadow', 'location', 'item', 'event'],
                    },
                    name: { type: 'string' },
                    description: { type: 'string' },
                    status: { type: 'string' },
                  },
                  required: ['category', 'name', 'description'],
                },
              },
            },
            required: [
              'titles',
              'categoryLine',
              'tags',
              'goldenSynopsis',
              'styleStandard',
              'protagonistAppearance',
              'protagonistIdentity',
              'upgradePath',
              'coreConflict',
              'worldRules',
              'powerHierarchy',
              'goldenFinger',
              'openingHook',
              'initialBibleEntries',
            ],
          },
        },
      });

      const data = safeJsonParse<Record<string, unknown>>(completionMeta.text, {});
      res.json({
        ...data,
        ...(completionMeta.fallbackInfo
          ? { fallbackInfo: completionMeta.fallbackInfo, modelUsed: completionMeta.actualModel }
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

  // 3. Multi-book Style Fusion Card generator
  router.post('/api/ai/fuse-style', async (req, res) => {
    try {
      const { name = '', books = [], extraNote = '', model, thinkingLevel } = req.body ?? {};
      if (!Array.isArray(books) || books.length === 0) {
        res.status(400).json({ error: '请至少添加一本参考书信息或样章。' });
        return;
      }

      const totalWeight =
        books.reduce((sum: number, b: { weight?: number }) => sum + Math.max(1, Number(b.weight || 1)), 0) || 1;
      const bookListText = books
        .map(
          (
            b: { title?: string; isPrimary?: boolean; traits?: string; excerpt?: string; weight?: number },
            idx: number
          ) => {
            const pct = Math.round((Math.max(1, Number(b.weight || 1)) / totalWeight) * 100);
            return `【参考书 ${idx + 1} · ${b.isPrimary ? '主参考' : '辅助'} · 权重 ${pct}%】《${b.title || '未命名参考'}》
关注要素：${b.traits || '未填写'}
样章/摘录：${(b.excerpt || '').slice(0, 2200) || '未提供正文样章，请基于作品公认写作技法拆解'}`;
          }
        )
        .join('\n\n');

      const prompt = `请担任中文网文文学分析师与风格架构师，将以下多本参考书的写作技法按给定权重进行“原创级融合”（只提取结构、节奏、句式与情绪技法，绝不复制具体人名、专有名词或剧情桥段）：

融合卡名称：${name || '未命名融合风格'}
${extraNote ? `额外融合要求：${extraNote}\n` : ''}
${bookListText}

请输出 6 维融合风格规则：叙事节奏（pacing）、句式特征（sentenceStyle）、情绪钩子（emotionalHook）、人物张力（characterTension）、冲突模板（conflictPattern）、禁用套话清单（bannedCliches，数组 6-10 条），以及一段融合总评（summary）和可直接注入写作 Prompt 的精炼执行指令（promptDirective）。`;

      const completionMeta = await runTextCompletionWithMeta({
        model,
        defaultModel: 'gemini-helium',
        thinkingLevel,
        autoThinking: 'medium',
        input: prompt,
        systemInstruction: '严格输出结构化 JSON，所有描述必须具体可执行，避免空洞形容词。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              pacing: { type: 'string' },
              sentenceStyle: { type: 'string' },
              emotionalHook: { type: 'string' },
              characterTension: { type: 'string' },
              conflictPattern: { type: 'string' },
              bannedCliches: { type: 'array', items: { type: 'string' } },
              promptDirective: { type: 'string' },
            },
            required: [
              'summary',
              'pacing',
              'sentenceStyle',
              'emotionalHook',
              'characterTension',
              'conflictPattern',
              'bannedCliches',
              'promptDirective',
            ],
          },
        },
      });

      const data = safeJsonParse<Record<string, unknown>>(completionMeta.text, {});
      res.json({
        ...data,
        ...(completionMeta.fallbackInfo
          ? { fallbackInfo: completionMeta.fallbackInfo, modelUsed: completionMeta.actualModel }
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

  // 9. AI Reference Card Generator (for expanding personal reference library)
  router.post('/api/ai/generate-ref-card', async (req, res) => {
    try {
      const { query = '', channel = '通用', genre = '', model, thinkingLevel } = req.body ?? {};
      const trimmedQuery = String(query || '').trim();
      if (!trimmedQuery) {
        res.status(400).json({ error: '请输入你想拆解或参考的题材、流派或风格关键词。' });
        return;
      }

      const prompt = `你是一位爆款网文与短剧结构策划主编。请基于作者提供的参考方向，原创提炼一张可直接用于“爆款仿写”与“炼字熔炉多书融合”的结构参考卡。
严禁照搬任何现有受版权保护的小说人名、书名或原句，只提炼可复用的商业节奏、冲突公式与叙事技法。

作者参考方向：${trimmedQuery.slice(0, 500)}
偏好频道：${channel}
主赛道参考：${genre || '自动识别最匹配的赛道'}`;

      const { text: outputText, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
        model,
        defaultModel: 'gemini-3.5-flash-lite',
        thinkingLevel,
        autoThinking: 'low',
        input: prompt,
        systemInstruction: '严格按 JSON Schema 返回单张结构化参考卡。title 简洁有力（8-22字）；traits 概括核心卖点与节奏（30-75字）；excerpt 写清可落地的叙事技法/开篇公式（70-180字）；structureTags 给出 3 个简短结构标签。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              channel: { type: 'string', enum: ['男频', '女频', '通用'] },
              genre: { type: 'string' },
              traits: { type: 'string' },
              excerpt: { type: 'string' },
              structureTags: { type: 'array', items: { type: 'string' } },
            },
            required: ['title', 'channel', 'genre', 'traits', 'excerpt', 'structureTags'],
          },
        },
      });

      const data = safeJsonParse(outputText, {
        title: trimmedQuery.slice(0, 22),
        channel: (channel === '男频' || channel === '女频' ? channel : '通用') as '男频' | '女频' | '通用',
        genre: genre || '都市脑洞',
        traits: '',
        excerpt: '',
        structureTags: [],
      });
      res.json({
        ...data,
        modelUsed: actualModel,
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

  // 14. Style Distillation (Extract Reusable Style Standard & Fusion Card)
  router.post('/api/ai/distill-style', async (req, res) => {
    try {
      const {
        novelTitle = '',
        sourceLabel = '',
        sampleText = '',
        model,
        thinkingLevel,
      } = req.body ?? {};

      const cleaned = String(sampleText || '').trim().slice(0, 12000);
      if (cleaned.length < 180) {
        res.status(400).json({ error: '样本字数不足，请至少提供 180 字以上的章节或样文片段后再蒸馏文风。' });
        return;
      }

      const prompt = `请担任文学风格分析师，从以下样文中提炼出高度可复用的「网文写作风格指纹」（只抽象句法、节奏、叙事机制与情绪结构，绝不抄录原文句子或剧情）。

关联作品：《${String(novelTitle || '当前作品').slice(0, 60)}》
样本来源：${String(sourceLabel || '章节/样文').slice(0, 80)}

【待蒸馏样文】
${cleaned}`;

      const resolvedModel = typeof model === 'string' && model.trim() ? model.trim() : 'gemini-helium';

      const { text: outputText, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
        model: resolvedModel,
        defaultModel: 'gemini-helium',
        thinkingLevel,
        autoThinking: 'low',
        input: prompt,
        systemInstruction:
          '严格按 JSON Schema 输出结构化文风蒸馏结果。cardName 用 4-10 字概括风格（如“冷峻短句市井流”）；narrative/sentenceStyle/dialogueRatio/twistDensity 直接适配作品文风标准字段；bannedCliches 列出 4-8 个最容易破坏该文风的陈词滥调；promptDirective 写成一段可直接粘贴给写作模型执行的精炼控制指令（120-260 字）。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              cardName: { type: 'string' },
              summary: { type: 'string' },
              narrative: { type: 'string' },
              sentenceStyle: { type: 'string' },
              dialogueRatio: { type: 'string' },
              twistDensity: { type: 'string' },
              pacing: { type: 'string' },
              emotionalHook: { type: 'string' },
              characterTension: { type: 'string' },
              conflictPattern: { type: 'string' },
              bannedCliches: { type: 'array', items: { type: 'string' } },
              promptDirective: { type: 'string' },
            },
            required: [
              'cardName',
              'summary',
              'narrative',
              'sentenceStyle',
              'dialogueRatio',
              'twistDensity',
              'pacing',
              'emotionalHook',
              'characterTension',
              'conflictPattern',
              'bannedCliches',
              'promptDirective',
            ],
          },
        },
      });

      const parsed = safeJsonParse<Record<string, unknown>>(outputText, {});

      res.json({
        cardName: String(parsed.cardName || '蒸馏定制文风').trim().slice(0, 28),
        summary: String(parsed.summary || '').trim().slice(0, 260),
        narrative: String(parsed.narrative || '第三人称限知贴近视角').trim().slice(0, 120),
        sentenceStyle: String(parsed.sentenceStyle || '短中句交替，动词驱动').trim().slice(0, 160),
        dialogueRatio: String(parsed.dialogueRatio || '约 35% - 45%').trim().slice(0, 80),
        twistDensity: String(parsed.twistDensity || '每章 1 个小反转或信息钩子').trim().slice(0, 100),
        pacing: String(parsed.pacing || '').trim().slice(0, 200),
        emotionalHook: String(parsed.emotionalHook || '').trim().slice(0, 200),
        characterTension: String(parsed.characterTension || '').trim().slice(0, 200),
        conflictPattern: String(parsed.conflictPattern || '').trim().slice(0, 200),
        bannedCliches: (Array.isArray(parsed.bannedCliches) ? parsed.bannedCliches : [])
          .map((x) => String(x || '').trim())
          .filter(Boolean)
          .slice(0, 10),
        promptDirective: String(parsed.promptDirective || '').trim().slice(0, 600),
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

  return router;
}
