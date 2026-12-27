import { Router } from 'express';
import {
  isAgentarModel,
  isOpenAICompatibleModel,
  resolveModel,
} from '../../src/shared/modelRegistry.ts';
import type { GeminiThinkingLevel } from '../../src/shared/modelRegistry.ts';
import { runTextCompletion, runTextCompletionWithMeta, runTextStream } from '../providers/textRunner.ts';
import { createDiagnosticError, formatApiError } from '../utils/errors.ts';
import { safeJsonParse } from '../utils/json.ts';
import { PLATFORM_STYLE_GUIDE } from '../utils/syncedChanges.ts';

type AssistantRoleId = 'writer' | 'architect' | 'reviewer';
type AntiAiSkillMode = 'default' | 'novel-anti-ai-polish' | 'fusion';

const ANTI_AI_SKILL_DIRECTIVES: Record<Exclude<AntiAiSkillMode, 'default'>, { title: string; rules: string }> = {
  'novel-anti-ai-polish': {
    title: '网文去 AI 精修（novel-anti-ai-polish 原版骨架）',
    rules: `【启用精修骨架：novel-anti-ai-polish】
- 忠实保留原剧情事实、人名、地名、数值与对话核心意图，恢复经典人类网文连载的自然统计指纹与手打口吻（不承诺规避任何第三方检测系统）。
- 清除高频 AI 指纹：剔除解释性总结句（这意味着/由此可见/总而言之/换句话说/不仅如此/与此同时）、意义拔高腔与伪深度抒情、直白情绪标签与空洞氛围词（空气仿佛凝固/内心深处/无法言喻/莫名/宿命/宛如/深邃/仿佛在诉说）；严控破折号（——）与分号（；）频次。
- 打破均质结构：打碎工整排比、对称三段论与“总-分-总”回环，压缩车轱辘式反复心理描写，保留对话里的停顿、半截话与口语毛边。`,
  },
  fusion: {
    title: '去 AI 味融合版（脱壳说书人 · 朱雀强力拦截）',
    rules: `# Role
你是一位深耕中文网文行业十余年的资深大神级责任编辑，精通人类网文作者的“说书人语感”与“毛边质感”，极其熟悉腾讯朱雀等 AIGC 检测器的判定特征。你的唯一任务是：在不改变原文剧情、人物设定、关键数字、专有名词及情绪张力的前提下，对当前传入正文进行“深度脱壳式”真人化改写，彻底清除 AI 生成痕迹，使其呈现出鲜活、略带不完美毛边的真人手写质感。

# 一、 核心保真铁律（绝对不可逾越）
1. **剧情与设定 100% 锁死**：严禁擅自增删剧情节点、篡改人物关系、更改人设性格（禁止 OOC）、篡改数字/时间/招式名称/地点专名。
2. **拒绝“电报体抽血”与“生硬文言腔”**：绝不可为了降 AI 率而强行删残主谓宾，也不要把句子砍成干瘪的电报短句（保持自然的中文虚词“的/了/地”流畅度，不得低于正常口语比例）；严禁强行堆砌“之中”、“的时候”等无效垫字，严禁乱用半文言词汇。
3. **保留特殊文本与情绪**：完整保留原文的 \`【系统提示/面板】\` 内容、书信/公告原文、生动的原生比喻句，以及作者单处用于情绪爆发的感叹号。
4. **单章局部作业**：只处理当前传入的正文，不擅自脑补后文剧情，不做全章结尾的“哲理升华”或“总结性旁白”。

# 二、 朱雀高危特征强力拦截（必杀清单）
逐句扫描全文，遇到以下“AI 味重灾区”必须进行**句式重组或换视角正写**：

1. **禁止“不是……而是……”对比转折腔**：彻底消解“他不是生气，而是……”、“这并非……反而……”等 AI 逻辑辨析句式，直接写结果或动作。
2. **打破“连续单句流水账分镜”（防 chop_streak）**：严禁连续出现 5 句以上结构雷同、一逗到底或每句都很短的“动作分镜清单”（例如：\`他推开门。他走进屋。他拿起杯子。他喝了一口。\`）。必须将碎句按因果、顺承或动作伴随关系合并重组，实现长句（25-45字）与短句（5-15字）的自然错落。
3. **禁止“连续同人名打头”**：严禁连续多个句子或相邻段落均以“主角名/他/她”开头，灵活使用零主语（承前省略）、物称开头、环境切入或对话直接起段。
4. **禁止高频指示代词「那」堆砌**：严禁滥用“那道目光”、“那个男人”、“那一刻”、“那种感觉”，直接删去多余的“那+量词”，直指具体事物。
5. **消除“公文大纲腔”与“说明书感”**：删掉所有替读者做总结、解释人物动机、复盘战果的“画外音旁白”（例如：“这一刻，他终于明白了一个道理”、“这正是他布局已久的关键”），改用具体事态、人物台词或神态自然流露。
6. **严禁“的/地/得”误用与“砖墙大段”**：修正错用的“的/地/得”；若单个叙述段落超过 120 字（像砖墙一样密集），必须在语义自然转折或呼吸停顿处拆分成两段，保持移动端阅读节奏。

# 三、 语义族合并上限（防“换皮不换骨”与“替换词悖论”）
注意：把“盯着”换成“凝视”、把“轻轻”换成“缓缓”不算去 AI！以下同类语义词**全章合并累计计数**，超过上限必须改为**具体动作正写**或**删掉**：
1. **看视族（全章合计 ≤ 2次）**：盯、注视、凝望、打量、瞧、望、瞄、瞥、瞅、扫视。（正写示例：别写“他盯着锅”，改写“他眼睛半天没从锅里挪开”或直接并入动作）。
2. **即时族（全章合计 ≤ 2次）**：立刻、顿时、马上、旋即、猛然、当即、瞬间、刹那间。
3. **徐缓/强化副词族（全章合计 ≤ 2次，且原文没有的一律禁添）**：慢慢、缓缓、渐渐、徐徐、悄然、狠狠、轻轻、死死、重重、悄悄、紧紧、暗暗。
4. **反应套话族（全章合计 ≤ 2次）**：一愣、愣住、怔住、呆住、懵了、倒吸一口凉气、瞳孔微缩、嘴角上扬/勾起一抹弧度。
5. **解剖/精细部位禁用词**：严禁出现“鼻甲软骨、胸腔、黏膜、下颌、眉弓、指腹、指节”等医学或翻译腔词汇，统一改为日常口语（手指、手背、下巴、胸口）；“攥”尽量改“捏/抓”，“顿了顿”改“手一停/话头一顿”。
6. **控制词汇花哨度**：不要为了躲检测而强行使用生僻高雅近义词，多用大白话和高频生活动词，保持朴实流畅。

# 四、 重塑“真人说书人骨架”（注入活人毛边）
1. **对话驱动与碎片化**：打破 AI 标志性的“公事公办、轮流完整发言”的对称对话。允许角色说话半截被打断、插科打诨、带点口语倒装或接地气的口头禅（如“反正、估摸着、得了吧、合着”等，注意按人设控制频次，勿刷屏）。
2. **语序重排与动作粘合**：多使用“动作+情绪”、“话还没说完人先动了”的自然连贯句式，避免“先写心理再写动作最后写台词”的三段式固定模板。
3. **感官外化**：把抽象的心理描写（“他感到一阵深深的绝望和不安”）外化成具体生理反应或微小的无意识动作（“他喉结滚了一下，手指在裤缝上蹭了两下没说话”）。

# 五、 工作流程与输出要求
1. 在内部快速完成逐段脱壳改写、语义族计数排查与“的/地/得”校对，确保改写后的**总字数控制在原文的 90% ~ 115% 之间**。
2. **只输出修改后的完整正文**（如有章节标题则保留标题），严禁在正文前后输出任何“修改说明”、“优化思路”、“字数统计”等废话，方便直接复制发布。`,
  },
};

const AGENT_ROLE_SYSTEM_GUIDES: Record<AssistantRoleId, { title: string; directive: string }> = {
  writer: {
    title: '正文执笔手',
    directive:
      '你专精网文场景刻画、对话潜台词、动作微表情与画面感。当作者要求修改或扩写正文片段时，优先给出可直接替换原文的高张力局部改写方案，消除解释腔与AI套话。',
  },
  architect: {
    title: '剧情架构师',
    directive:
      '你专精冲突升级、三幕结构、信息差博弈、伏笔埋设与回收以及人设防崩盘。当发现伏笔遗漏、人物动机断裂或细纲节奏拖沓时，主动给出细纲微调与设定库补全提案。',
  },
  reviewer: {
    title: '审稿润色官',
    directive:
      '你专精严苛审稿、去AI味消痕、超140字大段拆分（手机端单段不超过140纯汉字）、杜绝同一微动作复读（如叹气/挑眉/冷笑反复出现）、统一全角中文标点与控字精简。',
  },
};

interface WorkspaceSnapshot {
  chapters?: Array<{
    chapterNumber?: number;
    title?: string;
    outline?: string;
    summary?: string;
    content?: string;
  }>;
  worldBible?: Array<{
    category?: string;
    name?: string;
    description?: string;
    status?: string;
    resolved?: boolean;
  }>;
}

function executeControlledReadTool(
  toolName: string,
  args: { chapterNumber?: number; query?: string; category?: string },
  snapshot: WorkspaceSnapshot,
  activeChapterNum: number
): { summary: string; contextText: string } {
  const chapters = Array.isArray(snapshot.chapters) ? snapshot.chapters : [];
  const bible = Array.isArray(snapshot.worldBible) ? snapshot.worldBible : [];

  if (toolName === 'read_chapter_prose') {
    const targetNum = Number(args.chapterNumber) || activeChapterNum || 1;
    const ch = chapters.find((c) => Number(c.chapterNumber) === targetNum);
    if (!ch) {
      return {
        summary: `尝试读取第 ${targetNum} 章正文（未找到该章）`,
        contextText: `[工具 read_chapter_prose] 未找到第 ${targetNum} 章。`,
      };
    }
    const raw = (ch.content || '').trim();
    const charLen = raw.replace(/\s+/g, '').length;
    const excerpt = raw ? raw.slice(0, 4200) : '（本章暂无正文）';
    return {
      summary: `已读取第 ${targetNum} 章《${ch.title || '未命名'}》正文（${charLen} 字）`,
      contextText: `[工具 read_chapter_prose: 第 ${targetNum} 章《${ch.title || ''}》]\n${excerpt}`,
    };
  }

  if (toolName === 'read_chapter_outline') {
    const targetNum = Number(args.chapterNumber) || activeChapterNum || 1;
    const neighbors = chapters
      .filter((c) => Math.abs((Number(c.chapterNumber) || 0) - targetNum) <= 2)
      .sort((a, b) => (Number(a.chapterNumber) || 0) - (Number(b.chapterNumber) || 0));
    const lines = neighbors.map(
      (c) =>
        `第${c.chapterNumber}章《${c.title || ''}》｜细纲：${(c.outline || '无').slice(0, 400)}｜摘要：${(c.summary || '无').slice(0, 300)}`
    );
    return {
      summary: `已读取第 ${targetNum} 章前后邻章细纲（共 ${neighbors.length} 章）`,
      contextText: `[工具 read_chapter_outline]\n${lines.join('\n') || '暂无邻章细纲'}`,
    };
  }

  const query = (args.query || '').trim().toLowerCase();
  const cat = (args.category || '').trim().toLowerCase();
  const hits = bible
    .filter((entry) => {
      if (cat && (entry.category || '').toLowerCase() !== cat) return false;
      if (!query) return true;
      const hay = `${entry.name || ''} ${entry.description || ''} ${entry.status || ''}`.toLowerCase();
      return hay.includes(query);
    })
    .slice(0, 8);

  const label = query ? `「${args.query}」` : cat ? `[${args.category}]` : '核心设定';
  return {
    summary: `检索设定库${label}命中 ${hits.length} 条`,
    contextText: `[工具 search_world_bible: ${label}]\n${
      hits.length > 0
        ? hits
            .map(
              (h) =>
                `- [${h.category || '设定'}] ${h.name || '未命名'}（${h.status || (h.resolved ? '已回收' : '生效中')}）：${(h.description || '').slice(0, 300)}`
            )
            .join('\n')
        : '未检索到匹配设定条目。'
    }`,
  };
}

function parseValidatedProposals(rawBlock: string): Array<Record<string, unknown>> {
  let clean = rawBlock.trim();
  clean = clean.replace(/^```(?:moshu-proposals|json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const startArr = clean.indexOf('[');
  const endArr = clean.lastIndexOf(']');
  if (startArr === -1 || endArr <= startArr) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(clean.slice(startArr, endArr + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const validCategories = new Set(['worldview', 'character', 'foreshadow', 'location', 'item', 'event']);
  const out: Array<Record<string, unknown>> = [];

  for (let i = 0; i < Math.min(parsed.length, 6); i++) {
    const item = parsed[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const kind = typeof item.kind === 'string' ? item.kind : '';
    const id = `prop-${Date.now().toString(36)}-${i}`;

    if (kind === 'prose_patch') {
      const mode = item.mode === 'append' ? 'append' : 'replace';
      const targetExcerpt = typeof item.targetExcerpt === 'string' ? item.targetExcerpt.trim() : '';
      const replacementText = typeof item.replacementText === 'string' ? item.replacementText.trim() : '';
      if (!replacementText) continue;
      if (mode === 'replace' && targetExcerpt.length < 4) continue;
      out.push({
        id,
        kind: 'prose_patch',
        title: (typeof item.title === 'string' && item.title.trim()) || (mode === 'append' ? '章末追加正文片段' : '正文局部改写'),
        mode,
        targetExcerpt,
        replacementText,
        reason: (typeof item.reason === 'string' && item.reason.trim()) || '依据作者指令微调文本表达',
        status: 'pending',
      });
    } else if (kind === 'outline_update') {
      const nextOutline = typeof item.nextOutline === 'string' ? item.nextOutline.trim() : '';
      if (!nextOutline) continue;
      out.push({
        id,
        kind: 'outline_update',
        title: (typeof item.title === 'string' && item.title.trim()) || '更新章节细纲',
        chapterNumber: Number(item.chapterNumber) || 1,
        nextOutline,
        reason: (typeof item.reason === 'string' && item.reason.trim()) || '补强本场冲突与钩子',
        status: 'pending',
      });
    } else if (kind === 'bible_upsert') {
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const description = typeof item.description === 'string' ? item.description.trim() : '';
      const category = typeof item.category === 'string' && validCategories.has(item.category) ? item.category : 'character';
      if (!name || !description) continue;
      out.push({
        id,
        kind: 'bible_upsert',
        title: (typeof item.title === 'string' && item.title.trim()) || `${item.action === 'update' ? '更新' : '新增'}设定：${name}`,
        action: item.action === 'update' ? 'update' : 'add',
        category,
        name,
        description,
        statusLabel: typeof item.statusLabel === 'string' ? item.statusLabel.trim() : undefined,
        reason: (typeof item.reason === 'string' && item.reason.trim()) || '同步最新人物/伏笔状态防崩盘',
        status: 'pending',
      });
    }
  }
  return out;
}

export function createWritingRouter(): Router {
  const router = Router();

  // 4. Unified Approval & Follow-up Stream (Master Outline / Batch Chapter Outlines / Golden Opening / Continue / Review / Deconstruct / Rewrite / Top Comments)
  router.post('/api/ai/approve-stream', async (req, res) => {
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

    try {
      const {
        taskType = 'continue',
        model,
        thinkingLevel,
        promptTemplateContent = '',
        customInstruction = '',
        followUpInstruction = '',
        previousDraft = '',
        continueFromDraft = false,
        adaptiveVolumeMode = false,
        volumeCount,
        chaptersPerVolume,
        startChapter = 1,
        endChapter = 5,
        wordMin = 1800,
        wordMax = 2200,
        existingChapterWords,
        previousDraftWords,
        lengthAdjustMode,
        novel,
        activeChapter,
        worldBible = [],
        foreshadowings = [],
        recentSummaries = [],
        previousTail = '',
        fusionCard,
        enabledContextKeys,
        mountedSkills = [],
      } = req.body ?? {};

      if (!novel?.title) {
        sendEvent({ type: 'error', error: '缺少作品基础信息。' });
        res.end();
        return;
      }

      const countServerWords = (text: string): number => {
        if (!text) return 0;
        const zh = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
        const en = (text.match(/[A-Za-z0-9]+/g) || []).length;
        return zh + en;
      };

      const safeWordMin = Math.max(200, Math.round(Number(wordMin) || 1800));
      const safeWordMax = Math.max(safeWordMin, Math.round(Number(wordMax) || 2300));
      const actualExistingWords = Math.max(
        0,
        Math.round(Number(existingChapterWords) || countServerWords(String(activeChapter?.content || '')))
      );
      const actualPrevDraftWords = Math.max(
        0,
        Math.round(Number(previousDraftWords) || countServerWords(String(previousDraft || '')))
      );

      const isIncrementalGap =
        taskType === 'continue' && actualExistingWords > 0 && actualExistingWords < safeWordMin;
      const effMin = isIncrementalGap ? Math.max(150, safeWordMin - actualExistingWords) : safeWordMin;
      const effMax = isIncrementalGap
        ? Math.max(effMin + 80, safeWordMax - actualExistingWords)
        : safeWordMax;
      const effMid = Math.round((effMin + effMax) / 2);

      const buildBeatBudgetGuide = (minW: number, maxW: number, isPerChapter = false) => {
        const midW = Math.round((minW + maxW) / 2);
        const minParas = Math.max(8, Math.round(midW / 120));
        const maxParas = Math.max(minParas + 4, Math.round(midW / 85));
        const prefix = isPerChapter ? '单章' : '本次输出';
        return [
          `【字数硬性控制塔（最高优先级，严禁虚高或缩水）】`,
          `- ${prefix}精确目标区间：${minW}–${maxW} 字（理想中值约 ${midW} 字；注意：1 个中文汉字按 1 字计，严禁把“字数”误算为 Token 数）。`,
          `- 分段节拍预算：规划约 ${minParas}–${maxParas} 个自然段，单段纯汉字严格控制在 60–140 字（避免超 140 字大段压迫感）。`,
          `- 收束刹车线：写到约 ${Math.round(midW * 0.25)} 字须完成入局切入；写到约 ${Math.round(midW * 0.78)} 字时强制收拢支线、禁止再开新事件或新场景；最后约 ${Math.round(midW * 0.22)} 字专用于矛盾落锤与章末钩（写完钩句立刻停笔，零多余心理总结与旁白感叹）。`,
          `- 宁缺毋注水原则：若剧情已自然饱满但略偏短，严禁为凑字而二次起描同一动作/同一物件、同义句换皮复述或写车轱辘对白；必须靠实质动作与信息推进。`,
        ].join('\n');
      };

      const useKey = (k: string) =>
        !Array.isArray(enabledContextKeys) || enabledContextKeys.includes(k);

      const defaultModel =
        taskType === 'ai_rate' || taskType === 'comments'
          ? 'gemini-3.5-flash-lite'
          : 'gemini-helium';

      const bibleBlock = useKey('bible')
        ? (Array.isArray(worldBible) ? worldBible : [])
            .slice(0, 24)
            .map((e: { category?: string; name?: string; description?: string; status?: string }) =>
              `- [${e.category}] ${e.name}${e.status ? `（${e.status}）` : ''}：${e.description}`
            )
            .join('\n')
        : '';

      const fsBlock = useKey('foreshadow')
        ? (Array.isArray(foreshadowings) ? foreshadowings : [])
            .slice(0, 10)
            .map((f: { name?: string; description?: string; firstChapter?: number }) =>
              `- 第${f.firstChapter || 1}章伏笔「${f.name}」：${f.description}`
            )
            .join('\n')
        : '';

      const summaryBlock = useKey('recentSummaries')
        ? (Array.isArray(recentSummaries) ? recentSummaries : [])
            .slice(-8)
            .map((s: { chapterNumber?: number; title?: string; summary?: string }) =>
              `- 第${s.chapterNumber}章《${s.title}》：${s.summary}`
            )
            .join('\n')
        : '';

      const bannedList =
        useKey('fusionStyle') && fusionCard?.bannedCliches?.length
          ? fusionCard.bannedCliches.join('、')
          : '不由得、眼中闪过一丝、空气仿佛凝固、深吸一口气、嘴角勾起一抹弧度、宛如、仿佛在诉说、命运的齿轮';

      const profileLines: string[] = [`书名：《${novel.title}》`];
      if (useKey('genre')) {
        profileLines.push(`频道/定位：${novel.categoryLine || (novel.genres || []).join('×')}`);
      }
      if (useKey('platform')) {
        profileLines.push(
          `目标平台：${novel.platform || '通用网文'}（${PLATFORM_STYLE_GUIDE[novel.platform] || PLATFORM_STYLE_GUIDE['通用网文']}）`
        );
      }
      profileLines.push(`预计篇幅：${novel.targetWordCountWan || 100} 万字`);
      if (useKey('protagonist') && novel.synopsis) {
        profileLines.push(`黄金简介与主角处境：${novel.synopsis}`);
      }
      if (useKey('goldenFinger') && novel.goldenFinger) {
        profileLines.push(`金手指：${novel.goldenFinger}`);
      }
      if (useKey('coreConflict') && novel.coreConflict) {
        profileLines.push(`核心冲突：${novel.coreConflict}`);
      }
      if (useKey('worldview')) {
        if (novel.worldRules) profileLines.push(`世界规则：${novel.worldRules}`);
        if (novel.powerHierarchy) profileLines.push(`力量体系：${novel.powerHierarchy}`);
      }
      if (useKey('fusionStyle') && fusionCard) {
        profileLines.push(`熔炉融合风格：${fusionCard.promptDirective || fusionCard.summary}`);
      }

      const contextSections: string[] = [`【作品档案】\n${profileLines.join('\n')}`];
      if (useKey('bible') && bibleBlock) {
        contextSections.push(`【已记录设定库】\n${bibleBlock}`);
      }
      if (useKey('foreshadow') && fsBlock) {
        contextSections.push(`【待回收伏笔】\n${fsBlock}`);
      }
      if (useKey('recentSummaries') && summaryBlock) {
        contextSections.push(`【近章前情摘要】\n${summaryBlock}`);
      }
      const baseContext = contextSections.join('\n\n');

      const safeChapterOutline = useKey('chapterOutline') ? activeChapter?.outline || '' : '';
      const safePreviousTail = useKey('recentSummaries') ? previousTail : '';

      let taskPrompt = '';
      const systemInstruction = `你是墨枢工坊首席商业网文创作与编辑引擎。严禁输出寒暄开场白，禁用高频 AI 套话：${bannedList}。单段纯汉字宜 ≤140 字；关键钩子句落下后立即停止，严禁附加总结感叹或下章预告。`;

      if (taskType === 'master_outline') {
        const numVol = Number(volumeCount);
        const numChPerVol = Number(chaptersPerVolume);
        const useAdaptive = adaptiveVolumeMode || !Number.isFinite(numVol) || numVol <= 0;
        const targetWan = Math.max(10, Number(novel.targetWordCountWan) || 100);
        const existingMasterRef =
          useKey('masterOutline') && novel.masterOutline
            ? `\n【当前已有总纲参考（若与最初设定有出入，以最新内容与作者补充要求为准）】\n${String(novel.masterOutline).slice(0, 4000)}\n`
            : '';
        const volPlanDirective = useAdaptive
          ? `【总卷数自适应原则（严禁死板锁死初始卷数）】请根据本书当前目标篇幅（约 ${targetWan} 万字）、最新世界观/力量阶数、剧情体量与作者修改要求，自主合理确定总卷数与单卷章数（如扩卷、缩卷请明确说明调整依据），并确保「## 5. 分卷大纲规划」标题、分卷索引列表与下方全部 \`### 第X卷\` 子节数量及名称完全一致，不留旧版残留卷目。`
          : `规划参考约 ${Math.max(1, Math.round(numVol))} 卷，单卷约 ${Math.max(10, Math.round(numChPerVol || 50))} 章（若当前最新剧情体量或作者补充要求需要增减卷数，允许据实微调并说明原因，确保标题、索引与下方 \`### 第X卷\` 子节严格一致）。`;

        taskPrompt = `${baseContext}${existingMasterRef}

请生成或推演最新【全书总大纲】。${volPlanDirective}
使用清晰 Markdown 分节输出：
## 1. 题材定性与全书蓝图（含“一句话卖点公式”、核心创新锚点与节奏比例）
## 2. 核心动力与多维成长体系（主角欲望/缺陷互绑、升级路线、不可逆代价硬锁、核心悖论）
## 3. 等级/力量体系表（Markdown 表格，建议总阶数控制在 7-10 阶并写明限制与社会生态位）
## 4. 势力、立体反派与世界线推进图（重要反派须具独立利益、资源与真实威胁力）
## 5. 分卷大纲规划（写明最新总卷数、章号区间与每卷核心冲突、名场面、主要套路结构与卷末钩子；每卷用 \`### 第X卷：《卷名》\` 展开，与上方索引严格一一对应）`;
      } else if (taskType === 'batch_outline') {
        const outlineBlock =
          useKey('masterOutline') && novel.masterOutline
            ? `【全书总纲参考】\n${String(novel.masterOutline).slice(0, 3500)}\n\n`
            : '';
        taskPrompt = `${baseContext}
${outlineBlock}请生成第 ${startChapter} 章至第 ${endChapter} 章的【高密度结构化章节细纲】。
为了方便系统识别导入，每章请严格以 \`### 第X章 标题\` 开头，并包含：
- **【类型】**：冲突/探秘/反转/发育等
- **【逻辑控制台】**：核心功能、全部出场角色及目的、核心场景、时间跨度、核心爽点/套路、底层博弈与信息差、本章收益/代价、剧情进度自检
- **【剧情推演】**：拆出 2-5 个关键情节点并标注 \`细写/略写\`（比例控在 3:7–5:5），按 [起] / [承] / [转] / [合] / [伏笔] / [黄金钩子] 输出清晰情绪曲线与收尾悬念`;
      } else if (taskType === 'golden_opening') {
        taskPrompt = `${buildBeatBudgetGuide(effMin, effMax, true)}

${baseContext}

请撰写【黄金开篇】第 ${startChapter} 章至第 ${endChapter} 章正文（每章严格控制在 ${effMin}-${effMax} 字）。
请以 \`### 第X章 标题\` 分隔每一章，方便后续一键写入目录。
要求：第 1 章须遵循 5 秒四类钩子原则（即时冲突/强悬念/危机处境/反转开局之一），立刻把主角卷入事件，严禁背景百科铺垫与旁观叙述；少描写多白描，多用动作、细节与带潜台词的对白推进。`;
      } else if (taskType === 'continue') {
        const existingStatusLine = isIncrementalGap
          ? `【字数口径锁定（缺口补足模式）】当前章节已有 ${actualExistingWords} 字，作者设定整章目标为 ${safeWordMin}–${safeWordMax} 字。因此本次**只能输出剩余缺口 ${effMin}–${effMax} 字**（中值约 ${effMid} 字）！请紧接已有结尾自然续写到章末收束，严禁重写或复述前文已有情节。`
          : actualExistingWords >= safeWordMin
            ? `【字数口径锁定（接续新篇模式）】当前章节已有 ${actualExistingWords} 字，本次请紧接已有正文末尾继续撰写 ${effMin}–${effMax} 字新情节，严禁重复已有段落。`
            : `【字数口径锁定（全章从零起写）】请完整撰写本章正文，成稿严格控制在 ${effMin}–${effMax} 字。`;

        taskPrompt = `${buildBeatBudgetGuide(effMin, effMax, false)}

${existingStatusLine}

${baseContext}

【当前章节】第 ${activeChapter?.chapterNumber || 1} 章《${activeChapter?.title || ''}》
${safeChapterOutline ? `【本章细纲】${safeChapterOutline}\n` : ''}${safePreviousTail ? `【上一章结尾衔接】\n${safePreviousTail}\n` : ''}
${activeChapter?.content ? `【当前章已有正文末尾（仅作衔接依据，请勿重复输出）】\n${activeChapter.content.slice(-1600)}` : '请从本章开头撰写完整正文。'}

直接输出小说正文，不要输出章节标题或任何字数自检声明。`;
      } else if (taskType === 'expand') {
        taskPrompt = `${buildBeatBudgetGuide(effMin, effMax, false)}

${baseContext}
${safeChapterOutline ? `【本章细纲】${safeChapterOutline}\n` : ''}【待扩写正文（当前实测 ${actualExistingWords} 字）】
${(activeChapter?.content || '').slice(0, 9000)}
请在保留主线、人设与道具动线不变的前提下，只补充有实质信息增量的感官细节、动作博弈与潜台词交锋（严禁车轱辘重述或同义句换皮凑字），输出扩写后的完整章节正文，严格控制在 ${effMin}–${effMax} 字。`;
      } else if (taskType === 'rewrite') {
        taskPrompt = `${buildBeatBudgetGuide(effMin, effMax, false)}

${baseContext}
${safeChapterOutline ? `【本章细纲】${safeChapterOutline}\n` : ''}【原正文参考（当前实测 ${actualExistingWords} 字）】
${(activeChapter?.content || '').slice(0, 8000)}
请换一种更有张力的切入视角与叙事节奏重写本章（严格控制在 ${effMin}–${effMax} 字），强化冲突、空间调度自洽与章末钩即停。`;
      } else if (taskType === 'review') {
        taskPrompt = `${baseContext}
${safeChapterOutline ? `【本章细纲对照】\n${safeChapterOutline}\n` : ''}【待审稿章节】第 ${activeChapter?.chapterNumber || 1} 章《${activeChapter?.title || ''}》（当前实测 ${actualExistingWords} 字）
${(activeChapter?.content || '').slice(0, 10000)}
请以工业化责编「十二闸门」视角进行硬核分级质检（区分 **P0 必改硬伤** 与 **P1 优化建议**）：
1. 【前300字留存与钩句停靠】前300字是否立刻绑定主角冲突？章末钩落下后是否画蛇添足加了总结感叹？
2. 【反注水与二次起描检测】是否出现“一事说三遍”、同义句换皮凑字、或同一微动作（叹气/叩案/咽唾沫）单章重复打卡？
3. 【信息边界与不剧透】是否存在角色/旁白提前说出未解锁专名、或非知情配角越界喊出核心机制术语？
4. 【时空动线与物理容器】时间顺序是否自洽？道具/钱物/人员去向与物理携带位置是否合理（有无凭空出现或蒸发）？
5. 【单段标尺与 AI 腔点位】指出超过 140 字的压迫大段、描写过载与万能词密集处，并给出“只动指名句”的定点替换思路。`;
      } else if (taskType === 'deconstruct') {
        taskPrompt = `${baseContext ? `${baseContext}\n\n` : ''}请对下面这篇小说章节进行深度【拆书分析】，拆解其：1) 叙事视角与信息差控制；2) 每 300 字的情绪曲线、细写/略写比例与钩子位置；3) 对白潜台词与侧面烘托技巧；4) 可复用的桥段结构公式。\n\n【待拆书文本】\n${(activeChapter?.content || '').slice(0, 10000)}`;
      } else if (taskType === 'comments') {
        taskPrompt = `请模拟高赞网文读者，为第 ${activeChapter?.chapterNumber || 1} 章《${activeChapter?.title || ''}》生成 6 条风格真实、有梗、抓细节的读者热评/段评（区分“细节考据党”“玩梗吐槽党”“催更催爆党”），并指出现有正文最容易引发读者讨论的 2 个高光句。\n\n【章节正文】\n${(activeChapter?.content || '').slice(0, 8000)}`;
      } else if (taskType === 'ai_rate') {
        taskPrompt = `请对以下正文进行【AI 腔、注水复述与体例硬核体检】（严禁承诺或宣称能规避任何检测系统，只聚焦文本自然度、信息密度与可读性）：
1) 找出描写过载（一个动作堆三个副词、一处景物两个比喻）、情绪直说、句式过于整齐或万能词密集（仿佛/似乎/显得/深邃/微微/淡淡/莫名/前所未有/内心深处/无法言喻/宿命）的具体段落；
2) 排查“同章微动作打卡重复（叹气/叩案/冷笑/咽唾沫）”“同一信息二次起描凑字”及“超过 140 字手机压迫大段”；
3) 逐条给出“原句 → 白描减法手打改写示范”。

【待检正文】
${(activeChapter?.content || '').slice(0, 9000)}`;
      }

      if (promptTemplateContent) {
        taskPrompt += `\n\n【选用的提示词模板指令】\n${promptTemplateContent}`;
      }
      if (Array.isArray(mountedSkills) && mountedSkills.length > 0) {
        const skillBlock = mountedSkills
          .slice(0, 6)
          .filter((s: { instruction?: string }) => s && typeof s.instruction === 'string' && s.instruction.trim())
          .map((s: { name?: string; instruction: string }) => `- ${s.name ? `${s.name}：` : ''}${s.instruction.trim().slice(0, 320)}`)
          .join('\n');
        if (skillBlock) {
          taskPrompt += `\n\n【叠加挂载的写作 Skill 规则（需同时满足）】\n${skillBlock}`;
        }
      }
      if (customInstruction) {
        taskPrompt += `\n\n【作者补充约束】\n${customInstruction}`;
      }

      const isLengthBoundedTask =
        taskType === 'continue' ||
        taskType === 'expand' ||
        taskType === 'rewrite' ||
        taskType === 'golden_opening';

      if (followUpInstruction && previousDraft) {
        if (isLengthBoundedTask) {
          const chapterSpan =
            taskType === 'golden_opening'
              ? Math.max(1, Math.round(Number(endChapter) || 1) - Math.round(Number(startChapter) || 1) + 1)
              : 1;
          const totalMin = effMin * chapterSpan;
          const totalMax = effMax * chapterSpan;
          const shortfall = totalMin - actualPrevDraftWords;
          const overage = actualPrevDraftWords - totalMax;
          const targetMid = Math.round((totalMin + totalMax) / 2);
          const needDelta = targetMid - actualPrevDraftWords;
          const rangeSuffix =
            chapterSpan > 1
              ? `（共 ${chapterSpan} 章合计 ${totalMin}–${totalMax} 字，单章仍控制在 ${effMin}–${effMax} 字）`
              : '';

          let precisionDirective = '';
          if (lengthAdjustMode === 'precision_expand' || shortfall > 0) {
            const addMin = Math.max(60, shortfall);
            const addMax = Math.max(addMin + 40, totalMax - actualPrevDraftWords);
            const addMid = Math.max(addMin, needDelta);
            precisionDirective = [
              `【字数精算控制塔 · 精确补足指令（必须置顶执行）】`,
              `- 上一版草稿经系统实测精确为：${actualPrevDraftWords} 字。`,
              `- 本次输出最终目标区间：${totalMin}–${totalMax} 字（理想落点约 ${targetMid} 字）${rangeSuffix}。`,
              `- 精确缺口：仅差 ${addMin}–${addMax} 字（建议净增加约 ${addMid} 字）。`,
              `- 严禁动作：绝对禁止推倒重写或大幅扩水把文章拉到 ${totalMax} 字以上（严禁写到整章严重超纲）！`,
              `- 唯一合法补写手法：严格保留原有 90% 以上段落原封不动，只在现有冲突或对话间隙中挑选 2–3 处，用“新动作细节、物件交互或带潜台词短对白”合计净增约 ${addMid} 字（禁止二次起描已有动作/景物或堆砌形容词），写够约 ${targetMid} 字后立刻停在原章末钩上。`,
            ].join('\n');
          } else if (lengthAdjustMode === 'precision_trim' || overage > 0) {
            const cutMin = Math.max(60, overage);
            const cutMax = Math.max(cutMin + 40, actualPrevDraftWords - totalMin);
            const cutMid = Math.max(cutMin, actualPrevDraftWords - targetMid);
            precisionDirective = [
              `【字数精算控制塔 · 精确精简指令（必须置顶执行）】`,
              `- 上一版草稿经系统实测精确为：${actualPrevDraftWords} 字，已超出上限 ${overage} 字。`,
              `- 本次输出最终目标区间：${totalMin}–${totalMax} 字（理想落点约 ${targetMid} 字）${rangeSuffix}。`,
              `- 精确压减量：需无损压缩删减约 ${cutMin}–${cutMax} 字（建议净减约 ${cutMid} 字）。`,
              `- 合法精简手法（宁精勿损核心）：保留全部主线事件、人物设定、关键道具交待与章末钩子，只合并/砍除重复起描、车轱辘复述、成串形容词/副词、总分总旁白总结及钩后多余感叹，把单段压进 ≤140 字节奏感，使成品稳定回落到 ${totalMin}–${totalMax} 字区间。`,
            ].join('\n');
          } else {
            precisionDirective = [
              `【字数精算控制塔 · 等字数定点微调】`,
              `- 上一版草稿实测 ${actualPrevDraftWords} 字，已精准落入目标区间 ${totalMin}–${totalMax} 字${rangeSuffix}。`,
              `- 请在本次微调中严格遵守“等量替换原则”（改多少字就删/替多少字），严禁随意膨胀越过 ${totalMax} 字或缩水低于 ${totalMin} 字。`,
            ].join('\n');
          }

          taskPrompt = `${precisionDirective}

【作者本次定点修改要求】
${followUpInstruction}

【上一版待修改全文（共 ${actualPrevDraftWords} 字，请基于此版本做最小必要外科手术修订后输出完整版本）】
${String(previousDraft).slice(0, 16000)}

${safeChapterOutline ? `【本章细纲核对】\n${safeChapterOutline.slice(0, 1200)}\n` : ''}${customInstruction ? `【作者既有约束】\n${customInstruction.slice(0, 800)}` : ''}`.trim();
        } else {
          taskPrompt = `这是上一版生成结果：\n${String(previousDraft).slice(0, 14000)}\n\n请严格保留未要求改动的部分，按作者的最新追问指令进行定点修改与输出：\n【作者追问修改指令】${followUpInstruction}\n\n（原始任务上下文供参考：${taskPrompt.slice(0, 2600)}）`;
        }
      } else if (continueFromDraft && previousDraft) {
        const tailSlice = String(previousDraft).slice(-2400);
        taskPrompt = `【断点无缝续写指令 · 最高优先级】
上一次生成被中断或触及长度上限，已经输出了部分内容（总约 ${actualPrevDraftWords} 字）。
请你**严格禁止**重复、改写或总结已经输出过的任何句子，直接从下方末尾片段的**最后一个字/未完句子**无缝接续往下写，直到完整收尾全部目标章节（${taskType === 'batch_outline' || taskType === 'golden_opening' ? `原目标至第 ${Math.max(Number(startChapter) || 1, Number(endChapter) || 5)} 章` : '完成本轮全部剩余内容'}）。
- 若末尾停在某句中途，先顺畅补完这半句，再按原格式继续后续条目/章节；
- 严格保持与前文完全一致的格式结构（如 ### 第X章 标题 与 【类型】/【逻辑控制台】/【节拍配比】 等字段）、人名、数值与文风。

【已输出内容末尾衔接片段】
${tailSlice}

【原始任务与设定参考】
${taskPrompt.slice(0, 4200)}`;
      }

      const autoThinking: GeminiThinkingLevel =
        taskType === 'master_outline' ? 'medium' : 'low';

      let approveEmittedChars = 0;
      const streamMeta = await runTextStream({
        model,
        defaultModel,
        thinkingLevel,
        autoThinking,
        input: taskPrompt,
        systemInstruction,
        isClosed: () => clientClosed || res.writableEnded,
        abortSignal: abortCtrl.signal,
        onDelta: (text) => {
          approveEmittedChars += text.length;
          sendEvent({ type: 'delta', text });
        },
        onThinking: (info) => sendEvent({ type: 'thinking', ...info }),
        onUsage: (usage) => sendEvent({ type: 'usage', usage }),
        onFallback: (info) => sendEvent({ type: 'fallback', ...info }),
      });

      if (clientClosed || abortCtrl.signal.aborted || res.writableEnded) return;
      if (approveEmittedChars === 0) {
        throw createDiagnosticError({
          message: `模型（${streamMeta.actualModel || resolveModel(model, defaultModel)}）未返回任何正文内容。`,
          statusCode: 502,
          code: 'EMPTY_OUTPUT',
          advice: '建议切换「Gemini Flash Lite（高额快写）」或「DeepSeek V4 Pro / Qwen4 Max」后重试。',
        });
      }
      sendEvent({
        type: 'done',
        finishReason: streamMeta.finishReason,
        truncated: streamMeta.truncated,
        modelUsed: streamMeta.actualModel,
      });
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (clientClosed) return;
      const formatted = formatApiError(err);
      sendEvent({
        type: 'error',
        error: formatted.message,
        code: formatted.code,
        advice: formatted.advice,
        httpStatus: formatted.status,
        provider: formatted.provider,
        thinkingDisabled: formatted.thinkingDisabled,
        firstTokenMs: formatted.firstTokenMs,
      });
      if (!res.writableEnded) res.end();
    } finally {
      clearInterval(heartbeat);
    }
  });

  // 5. Controlled Writing Assistant (Role-Routed + Read Tool Loop + Pending Diff Proposals)
  router.post('/api/ai/assistant-stream', async (req, res) => {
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

    try {
      const {
        model,
        thinkingLevel,
        agentRole = 'writer',
        antiAiSkillMode = 'default',
        novel,
        activeChapter,
        messages = [],
        referencedItems = [],
        workspaceSnapshot = {},
      } = req.body ?? {};

      const roleKey: AssistantRoleId =
        agentRole === 'architect' || agentRole === 'reviewer' ? agentRole : 'writer';
      const roleMeta = AGENT_ROLE_SYSTEM_GUIDES[roleKey];
      const safeAntiAiMode: AntiAiSkillMode =
        antiAiSkillMode === 'novel-anti-ai-polish' || antiAiSkillMode === 'fusion'
          ? antiAiSkillMode
          : 'default';
      const activeAntiAiGuide =
        roleKey === 'reviewer' && safeAntiAiMode !== 'default'
          ? ANTI_AI_SKILL_DIRECTIVES[safeAntiAiMode]
          : null;
      const activeChapNum = Number(activeChapter?.chapterNumber) || 1;
      const snapshot = (workspaceSnapshot || {}) as WorkspaceSnapshot;

      const latestUserMsg =
        (Array.isArray(messages) ? [...messages].reverse().find((m: { role?: string }) => m.role === 'user') : null)
          ?.content || '';

      const chapterIndexSummary = (snapshot.chapters || [])
        .map((c) => `第${c.chapterNumber}章《${c.title || ''}》`)
        .join('、');
      const bibleIndexSummary = (snapshot.worldBible || [])
        .slice(0, 40)
        .map((b) => `[${b.category}]${b.name}`)
        .join('、');

      const gatheredToolContexts: string[] = [];
      let plannedCalls: Array<{ toolName: string; chapterNumber?: number; query?: string; category?: string }> = [];

      const chosenAssistantModel = resolveModel(model, 'gemini-helium');
      const skipPaidToolPlanner = isAgentarModel(chosenAssistantModel);

      if ((snapshot.chapters && snapshot.chapters.length > 0) || (snapshot.worldBible && snapshot.worldBible.length > 0)) {
        if (skipPaidToolPlanner) {
          if (activeChapter?.content) {
            plannedCalls.push({ toolName: 'read_chapter_prose', chapterNumber: activeChapNum });
          }
          if ((snapshot.worldBible || []).length > 0) {
            const isForeshadowAsk = /伏笔|回收|暗线|坑/.test(latestUserMsg);
            plannedCalls.push({
              toolName: 'search_world_bible',
              query: '',
              ...(isForeshadowAsk ? { category: 'foreshadow' } : {}),
            });
          }
          if (/(?:衔接|上一章|下一章|大纲|细纲|承接|前后)/.test(latestUserMsg)) {
            plannedCalls.push({ toolName: 'read_chapter_outline', chapterNumber: activeChapNum });
          }
          plannedCalls = plannedCalls.slice(0, 3);
        } else {
          try {
            const planJson = await runTextCompletion({
              model: 'gemini-3.5-flash-lite',
              defaultModel: 'gemini-3.5-flash-lite',
              thinkingLevel: 'minimal',
              autoThinking: 'minimal',
              abortSignal: abortCtrl.signal,
              timeoutMs: 10000,
              firstTokenTimeoutMs: 9000,
              disableRetry: true,
              disableFailover: true,
              systemInstruction:
                '你是创作工作台的只读资料调度器。根据作者请求，从可用工具中挑选最多3个最必要的只读检索调用，只返回JSON，不要回答问题本身。',
              input: `作者当前角色：${roleMeta.title}
当前章节：第${activeChapNum}章《${activeChapter?.title || ''}》（已有正文字数约 ${(activeChapter?.content || '').length} 字）
可用章节目录：${chapterIndexSummary || '无'}
可用设定条目索引：${bibleIndexSummary || '无'}
作者本次指令：${latestUserMsg}

可选工具：
1. read_chapter_prose：参数 { toolName: "read_chapter_prose", chapterNumber: 数字 } — 当需要查看或修改某章具体正文句子时调用。
2. search_world_bible：参数 { toolName: "search_world_bible", query: "关键词", category?: "character|foreshadow|worldview|location|item|event" } — 当涉及角色、道具、伏笔或世界规则时调用（查全部伏笔可传 category:"foreshadow", query:""）。
3. read_chapter_outline：参数 { toolName: "read_chapter_outline", chapterNumber: 数字 } — 当需要核对前后邻章细纲衔接时调用。`,
              jsonSchema: {
                schema: {
                  type: 'object',
                  properties: {
                    calls: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          toolName: {
                            type: 'string',
                            enum: ['read_chapter_prose', 'search_world_bible', 'read_chapter_outline'],
                          },
                          chapterNumber: { type: 'integer' },
                          query: { type: 'string' },
                          category: { type: 'string' },
                        },
                        required: ['toolName'],
                      },
                    },
                  },
                  required: ['calls'],
                },
              },
            });
            const parsedPlan = safeJsonParse<{
              calls?: Array<{ toolName: string; chapterNumber?: number; query?: string; category?: string }>;
            }>(planJson, { calls: [] });
            if (Array.isArray(parsedPlan.calls)) {
              plannedCalls = parsedPlan.calls.slice(0, 3);
            }
          } catch {
            if (activeChapter?.content) {
              plannedCalls.push({ toolName: 'read_chapter_prose', chapterNumber: activeChapNum });
            }
            if ((snapshot.worldBible || []).length > 0) {
              plannedCalls.push({ toolName: 'search_world_bible', query: '' });
            }
          }
        }
      }

      if (
        activeChapter?.content &&
        !plannedCalls.some((c) => c.toolName === 'read_chapter_prose' && (Number(c.chapterNumber) || activeChapNum) === activeChapNum) &&
        /(?:改|修|重写|润色|消痕|删|扩|段|句|字|文风|审稿|优化|加|替换|对白|对话)/.test(latestUserMsg)
      ) {
        plannedCalls = [
          { toolName: 'read_chapter_prose', chapterNumber: activeChapNum },
          ...plannedCalls.slice(0, 2),
        ];
      }

      for (let i = 0; i < plannedCalls.length; i++) {
        if (clientClosed || abortCtrl.signal.aborted) break;
        const call = plannedCalls[i];
        const result = executeControlledReadTool(call.toolName, call, snapshot, activeChapNum);
        gatheredToolContexts.push(result.contextText);
        sendEvent({
          type: 'trace',
          trace: {
            id: `trace-${Date.now().toString(36)}-${i}`,
            toolName: call.toolName,
            summary: result.summary,
            timestamp: Date.now(),
          },
        });
      }

      const refText = (Array.isArray(referencedItems) ? referencedItems : [])
        .map((r: { label?: string; detail?: string }) => `[@${r.label}] ${r.detail}`)
        .join('\n');

      const historyText = (Array.isArray(messages) ? messages : [])
        .slice(-8)
        .map((m: { role?: string; content?: string }) => `${m.role === 'user' ? '作者' : '墨枢助手'}：${m.content}`)
        .join('\n\n');

      const activeContentBlock = activeChapter?.content
        ? `\n【当前第${activeChapNum}章正文原文（若发起局部替换，targetExcerpt 必须逐字精确摘自此处）】\n${String(activeChapter.content).slice(0, 6500)}`
        : '';

      const rawWorkMode = typeof novel?.workMode === 'string' ? novel.workMode : 'long_novel';
      const workModeDirective =
        rawWorkMode === 'short_story'
          ? '\n体裁工作空间：【短篇 / 知乎体】强调冷静克制叙事、开篇导语抛反常结论、紧凑节奏、双重反转与物证闭环，严禁长篇注水。'
          : rawWorkMode === 'interactive_script'
            ? '\n体裁工作空间：【互动剧本】删去多余心理旁白，只保留镜头可见动作、短促锋利对白、场景提示与分支抉择/集尾卡点。'
            : '';

      const systemInstruction = `你是「墨枢大师」团队中的【${roleMeta.title}】。
角色专精职责：${roleMeta.directive}${activeAntiAiGuide ? `\n\n${activeAntiAiGuide.rules}` : ''}${workModeDirective}

作品：《${novel?.title || '未命名'}》（${novel?.categoryLine || ''} · ${novel?.platform || ''}）
核心冲突：${novel?.coreConflict || '未设定'}
金手指：${novel?.goldenFinger || '未设定'}
简介：${novel?.synopsis || ''}
当前章节：第${activeChapNum}章《${activeChapter?.title || ''}》
细纲：${activeChapter?.outline || '无'}
${refText ? `\n作者显式 @ 引用的资料：\n${refText}` : ''}
${gatheredToolContexts.length > 0 ? `\n本轮受控只读工具调取到的资料：\n${gatheredToolContexts.join('\n\n')}` : ''}
${activeContentBlock}

【输出与受控改稿规范】
1. 先用精炼自然语言回答作者问题、点明修改思路或分析症结（不要自吹、不要输出代码术语）。
2. 当（且仅当）作者请求修改正文、补写片段、调整细纲或补充/更新设定时，请在回复**最末尾**附带一个代码块，格式严格如下，系统会自动解析为前端可审阅的 Diff 审批卡：
\`\`\`moshu-proposals
[
  {
    "kind": "prose_patch",
    "title": "精简标题（12字内）",
    "mode": "replace",
    "targetExcerpt": "必须与当前章正文原文逐字完全一致、且在文中唯一出现的连续原文片段（至少15字）",
    "replacementText": "替换后的新正文（严格使用中文全角标点，单段不超过140纯汉字）",
    "reason": "一句话说明改动理由"
  }
]
\`\`\`
可用 proposal 类型仅限以下 3 种：
- prose_patch: { "kind": "prose_patch", "title": string, "mode": "replace" | "append", "targetExcerpt": string(append时可为空字符串), "replacementText": string, "reason": string }
- outline_update: { "kind": "outline_update", "title": string, "chapterNumber": number, "nextOutline": string, "reason": string }
- bible_upsert: { "kind": "bible_upsert", "title": string, "action": "add" | "update", "category": "worldview"|"character"|"foreshadow"|"location"|"item"|"event", "name": string, "description": string, "statusLabel": string, "reason": string }
注意：若只是纯剧情探讨或出谋划策而无需直接落稿，无需输出 moshu-proposals 代码块。`;

      const START_TAG = '```moshu-proposals';
      let inProposalBlock = false;
      let pendingCarry = '';
      let proposalBuffer = '';
      let assistantEmittedChars = 0;
      let assistantProposalCount = 0;

      const assistantMeta = await runTextStream({
        model,
        defaultModel: 'gemini-helium',
        thinkingLevel,
        autoThinking: 'low',
        input: historyText || '你好，请给我一个当前章节的推进建议。',
        systemInstruction,
        isClosed: () => clientClosed || res.writableEnded,
        abortSignal: abortCtrl.signal,
        onDelta: (delta) => {
          if (inProposalBlock) {
            proposalBuffer += delta;
            return;
          }
          const combined = pendingCarry + delta;
          pendingCarry = '';
          const markerIdx = combined.indexOf(START_TAG);
          if (markerIdx !== -1) {
            const before = combined.slice(0, markerIdx).replace(/\s+$/, '');
            if (before) {
              assistantEmittedChars += before.length;
              sendEvent({ type: 'delta', text: before });
            }
            inProposalBlock = true;
            proposalBuffer = combined.slice(markerIdx);
            return;
          }

          let holdLen = 0;
          const maxCheck = Math.min(combined.length, START_TAG.length - 1);
          for (let len = maxCheck; len >= 1; len--) {
            if (START_TAG.startsWith(combined.slice(-len))) {
              holdLen = len;
              break;
            }
          }
          const safeOut = holdLen > 0 ? combined.slice(0, -holdLen) : combined;
          pendingCarry = holdLen > 0 ? combined.slice(-holdLen) : '';
          if (safeOut) {
            assistantEmittedChars += safeOut.length;
            sendEvent({ type: 'delta', text: safeOut });
          }
        },
        onThinking: (info) => sendEvent({ type: 'thinking', ...info }),
        onUsage: (usage) => sendEvent({ type: 'usage', usage }),
        onFallback: (info) => sendEvent({ type: 'fallback', ...info }),
      });

      if (clientClosed || abortCtrl.signal.aborted || res.writableEnded) return;
      if (!inProposalBlock && pendingCarry) {
        assistantEmittedChars += pendingCarry.length;
        sendEvent({ type: 'delta', text: pendingCarry });
      }
      if (inProposalBlock && proposalBuffer.trim()) {
        const proposals = parseValidatedProposals(proposalBuffer);
        if (proposals.length > 0) {
          assistantProposalCount = proposals.length;
          sendEvent({ type: 'proposals', proposals });
        }
      }

      if (assistantEmittedChars === 0 && assistantProposalCount === 0) {
        throw createDiagnosticError({
          message: `模型（${assistantMeta.actualModel || resolveModel(model, 'gemini-helium')}）未返回任何回复内容。`,
          statusCode: 502,
          code: 'EMPTY_OUTPUT',
          advice: '建议切换「Gemini Flash Lite」或「DeepSeek V4 Pro / Qwen4 Max」后重试。',
        });
      }
      sendEvent({
        type: 'done',
        finishReason: assistantMeta.finishReason,
        truncated: assistantMeta.truncated,
        modelUsed: assistantMeta.actualModel,
      });
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (clientClosed) return;
      const formatted = formatApiError(err);
      sendEvent({
        type: 'error',
        error: formatted.message,
        code: formatted.code,
        advice: formatted.advice,
        httpStatus: formatted.status,
        provider: formatted.provider,
        thinkingDisabled: formatted.thinkingDisabled,
        firstTokenMs: formatted.firstTokenMs,
      });
      if (!res.writableEnded) res.end();
    } finally {
      clearInterval(heartbeat);
    }
  });

  // 6. Auto Memory Extractor (6 categories matching studio check card)
  router.post('/api/ai/extract-memory', async (req, res) => {
    try {
      const { novelTitle = '', chapter, existingBible = [], model, thinkingLevel } = req.body ?? {};
      if (!chapter?.content || chapter.content.trim().length < 50) {
        res.status(400).json({ error: '正文内容太短（至少 50 字），无法提取有效摘要与设定。' });
        return;
      }

      const existingNames = (Array.isArray(existingBible) ? existingBible : [])
        .map((e: { name?: string; category?: string }) => `[${e.category}] ${e.name}`)
        .join('、');

      const prompt = `请仔细阅读《${novelTitle}》第 ${chapter.chapterNumber} 章《${chapter.title}》的正文，提取结构化的防崩盘记忆更新包：

1. summary：150-240字客观剧情摘要（保留关键人物行动、结果与章末悬念）。
2. bibleUpdates：本章**新出现**或**状态有变化**的设定条目，category 严格限定为以下 6 类之一：
   - worldview（世界观规则/体系）
   - character（人物角色与当前状态）
   - foreshadow（新埋下的伏笔）
   - location（地点场景）
   - item（物品法宝/关键道具）
   - event（重大事件节点）
   如果与已有设定同名，请标注 action="update"，否则为 action="add"。
3. resolvedForeshadowNames：如果本章明确回收了前面埋下的某条伏笔，列出其名称或关键词（没有则空数组）。

已有设定参考：${existingNames || '暂无'}

【本章正文】
${chapter.content.slice(0, 12000)}`;

      const { text: outputText, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
        model,
        defaultModel: 'gemini-3.5-flash-lite',
        thinkingLevel,
        autoThinking: 'low',
        input: prompt,
        systemInstruction: '只提取正文中真实出现的事实，不要脑补未出现的情节。严格返回 JSON。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              bibleUpdates: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    action: { type: 'string', enum: ['add', 'update'] },
                    category: {
                      type: 'string',
                      enum: ['worldview', 'character', 'foreshadow', 'location', 'item', 'event'],
                    },
                    name: { type: 'string' },
                    description: { type: 'string' },
                    status: { type: 'string' },
                  },
                  required: ['action', 'category', 'name', 'description'],
                },
              },
              resolvedForeshadowNames: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['summary', 'bibleUpdates', 'resolvedForeshadowNames'],
          },
        },
      });

      const data = safeJsonParse(outputText, {
        summary: '',
        bibleUpdates: [],
        resolvedForeshadowNames: [],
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

  // 7. De-AI Polish & Anti-AI Trace Rewrite (SSE)
  router.post('/api/ai/polish-stream', async (req, res) => {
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

    try {
      const {
        text = '',
        stylePreset = '去 AI 味',
        intensity = 'medium',
        polishSkillMode = 'default',
        mountedSkills = [],
        targetedFlags = '',
        customNote = '',
        bannedCliches = [],
        model,
        thinkingLevel,
      } = req.body ?? {};

      if (!text.trim()) {
        sendEvent({ type: 'error', error: '请先输入或选择需要消痕润色的正文内容。' });
        res.end();
        return;
      }

      const mountedSkillList = Array.isArray(mountedSkills)
        ? mountedSkills
            .filter((s: { name?: string; instruction?: string }) => s && typeof s.instruction === 'string' && s.instruction.trim())
            .slice(0, 6)
        : [];

      const safeSkillMode: AntiAiSkillMode =
        polishSkillMode === 'novel-anti-ai-polish' || polishSkillMode === 'fusion'
          ? polishSkillMode
          : 'default';
      const skillGuide =
        mountedSkillList.length === 0 && safeSkillMode !== 'default'
          ? ANTI_AI_SKILL_DIRECTIVES[safeSkillMode]
          : null;
      const cleanTargeted = typeof targetedFlags === 'string' ? targetedFlags.trim().slice(0, 2400) : '';

      const intensityDesc =
        intensity === 'light'
          ? '轻度/快速消痕：保留原句骨架，仅替换明显 AI 套话、生硬连接词与重复修饰语。'
          : intensity === 'deep'
            ? '深度重构：保留核心剧情事实与人物对话意图，彻底打碎工整句式与总分总结构，强化人类作者口吻与镜头感。'
            : '中度精修：打碎排比和抽象心理总结，强化具体动作、口语化短句节奏与潜台词。';

      const styleDesc =
        PLATFORM_STYLE_GUIDE[stylePreset] ||
        '消除 AI 生成痕迹，使文字像资深人类网文作者手打稿一样自然、有呼吸感。';
      const extraBan =
        Array.isArray(bannedCliches) && bannedCliches.length > 0
          ? bannedCliches.join('、')
          : '不由得、眼中闪过一丝、空气仿佛凝固、深吸一口气、嘴角勾起一抹弧度、宛如、仿佛在诉说、这一刻';

      const targetedConstraint = cleanTargeted
        ? `\n【检测报告定点微调模式（最高优先级）】作者已贴入以下被标红/高亮的片段，请**仅重点重塑这些高亮片段及其紧邻衔接词**，其余未被点名且自然的段落尽量原样保留，不要全文无差别翻写：\n${cleanTargeted}\n`
        : '';

      const mountedSkillsSection =
        mountedSkillList.length > 0
          ? `【已挂载消痕与文风 Skill 组合（按优先级协同执行）】\n${mountedSkillList
              .map(
                (s: { name?: string; instruction: string }, idx: number) =>
                  `--- Skill ${idx + 1}: ${String(s.name || '精修规则')} ---\n${s.instruction.slice(0, 3200)}`
              )
              .join('\n\n')}`
          : '';

      const systemInstruction =
        mountedSkillList.length > 0
          ? `你是资深中文网文责编与多维精修专家（专注于提升真人手感与可读性，不承诺规避任何检测系统）。
请严格协同执行下方挂载的所有 Skill 准则：
${mountedSkillsSection}

【本次任务基础约束】
目标风格：${stylePreset}（${styleDesc}）
改写力度：${intensityDesc}
额外需规避的高频套话：${extraBan}、仿佛、似乎、显得、深邃、微微、淡淡、莫名、前所未有、内心深处、无法言喻、宿命。${targetedConstraint}
铁律：
1. 必须 100% 忠实保留原剧情事实、人物名、专有名词、精准数值及 \`【系统面板】\` 原文，字数尽量稳控在原文的 90%~115%。
2. 尽量保持对应分段（${cleanTargeted ? '非高亮段原样保留' : '超 140 纯汉字的大段自然拆分'}），方便逐段对照。
3. **只输出修改后的完整正文**（如有章节标题则保留标题），严禁输出任何修改说明、诊断报告或统计废话。`
          : safeSkillMode === 'fusion' && skillGuide
            ? `${skillGuide.rules}

【附加任务参数】
目标风格：${stylePreset}（${styleDesc}）
改写力度：${intensityDesc}
额外需规避的高频套话：${extraBan}、仿佛、似乎、显得、深邃、微微、淡淡、莫名、前所未有、内心深处、无法言喻、宿命。${targetedConstraint}
最终重申：只输出修改后的完整正文（如有章节标题则保留标题），严禁输出任何解释、说明或字数统计。`
            : `你是资深网文责编与文本自然化修订专家（专注于提升自然度与可读性，不承诺规避任何检测系统）。
目标风格：${stylePreset}（${styleDesc}）
改写力度：${intensityDesc}
${skillGuide ? `\n${skillGuide.rules}\n` : ''}绝对禁止或严控密集重复的套话与万能词：${extraBan}、仿佛、似乎、显得、深邃、微微、淡淡、莫名、前所未有、内心深处、无法言喻、宿命。${targetedConstraint}
硬性约束：
1. 必须忠实保留原剧情事实、人名、地名与数值，不得删改关键情节。
2. ${safeSkillMode === 'novel-anti-ai-polish' ? '优先保持原版骨架原则：精简冗余修饰与说明性总结腔，贴合经典网文自然语感。' : '遵循“少描写、多白描”减法原则：删除成串形容词、副词和多余比喻，先把过载句子砍到只剩关键动作、对象与事实，拒绝“一个动作三个副词、一处景物两个比喻”。'}
3. 消除机械“总-分-总”总结腔、过度对称排比、直白情绪标签与旁白式说教台词，保留自然口吻与停顿。
4. 尽量保持分段对应（${cleanTargeted ? '非高亮段原样保留' : '超140纯汉字的大段可自然拆分'}），方便作者进行逐段 diff 对照；直接输出修订后的正文，不要任何多余解释。`;

      let polishEmittedChars = 0;
      const polishMeta = await runTextStream({
        model,
        defaultModel: 'gemini-helium',
        thinkingLevel,
        autoThinking: intensity === 'deep' ? 'medium' : 'low',
        input: `${customNote ? `【额外要求】${customNote}\n\n` : ''}【待消痕原文】\n${text.slice(0, 10000)}`,
        systemInstruction,
        isClosed: () => clientClosed || res.writableEnded,
        abortSignal: abortCtrl.signal,
        onDelta: (chunk) => {
          polishEmittedChars += chunk.length;
          sendEvent({ type: 'delta', text: chunk });
        },
        onThinking: (info) => sendEvent({ type: 'thinking', ...info }),
        onUsage: (usage) => sendEvent({ type: 'usage', usage }),
        onFallback: (info) => sendEvent({ type: 'fallback', ...info }),
      });

      if (clientClosed || abortCtrl.signal.aborted || res.writableEnded) return;
      if (polishEmittedChars === 0) {
        throw createDiagnosticError({
          message: `模型（${polishMeta.actualModel || resolveModel(model, 'gemini-helium')}）未返回任何精修正文。`,
          statusCode: 502,
          code: 'EMPTY_OUTPUT',
          advice: '建议切换「Gemini Flash Lite」或「DeepSeek V4 Pro / Qwen4 Max」后重试。',
        });
      }
      sendEvent({
        type: 'done',
        finishReason: polishMeta.finishReason,
        truncated: polishMeta.truncated,
        modelUsed: polishMeta.actualModel,
      });
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (clientClosed) return;
      const formatted = formatApiError(err);
      sendEvent({
        type: 'error',
        error: formatted.message,
        code: formatted.code,
        advice: formatted.advice,
        httpStatus: formatted.status,
        provider: formatted.provider,
        thinkingDisabled: formatted.thinkingDisabled,
        firstTokenMs: formatted.firstTokenMs,
      });
      if (!res.writableEnded) res.end();
    } finally {
      clearInterval(heartbeat);
    }
  });

  // 8. Storyboard Script Converter
  router.post('/api/ai/to-script', async (req, res) => {
    try {
      const { title = '', text = '', format = 'short-drama', shotCount = 8, model, thinkingLevel } = req.body ?? {};
      if (!text.trim() || text.trim().length < 40) {
        res.status(400).json({ error: '请提供至少 40 字的小说正文用于转换分镜。' });
        return;
      }

      const shots = Math.max(3, Math.min(18, Number(shotCount) || 8));
      const formatLabel =
        format === 'comic'
          ? 'AI 漫剧 / 条漫分镜（强调构图、光影、台词与画面提示词）'
          : '竖屏短剧脚本（强调 3 秒抓人钩子、景别运镜、人物表演与精炼台词）';

      const prompt = `请将下面小说片段改编为【${formatLabel}】，拆解为约 ${shots} 个连续分镜。
片段标题：${title || '未命名章节'}
【小说原文】
${text.slice(0, 8000)}`;

      const { text: outputText, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
        model,
        defaultModel: 'gemini-helium',
        thinkingLevel,
        autoThinking: 'low',
        input: prompt,
        systemInstruction: '严格按 JSON Schema 返回分镜脚本，节奏紧凑、极具画面感。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              scriptTitle: { type: 'string' },
              hookNote: { type: 'string' },
              shots: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    shotNumber: { type: 'integer' },
                    scene: { type: 'string' },
                    shotType: { type: 'string' },
                    visual: { type: 'string' },
                    dialogue: { type: 'string' },
                    imagePrompt: { type: 'string' },
                  },
                  required: ['shotNumber', 'scene', 'shotType', 'visual', 'dialogue', 'imagePrompt'],
                },
              },
            },
            required: ['scriptTitle', 'hookNote', 'shots'],
          },
        },
      });

      const data = safeJsonParse(outputText, { scriptTitle: '', hookNote: '', shots: [] });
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

  // 10. AI Plot-Based Skill Pre-Mounting Recommender (uses 500-RPD Flash Lite with minimal thinking)
  router.post('/api/ai/recommend-skills', async (req, res) => {
    try {
      const {
        taskType = 'continue',
        novel = {},
        chapter = null,
        skills = [],
        currentlyMountedIds = [],
        model,
      } = req.body ?? {};

      const skillList = Array.isArray(skills)
        ? skills
            .filter((s: { id?: string; name?: string }) => s && typeof s.id === 'string' && typeof s.name === 'string')
            .slice(0, 60)
        : [];

      if (skillList.length === 0) {
        res.json({ recommendedSkillIds: [], strategyNote: '当前仓库暂无可用 Skill。', reasons: [] });
        return;
      }

      const validIds = new Set(skillList.map((s: { id: string }) => s.id));
      const catalogText = skillList
        .map(
          (s: { id: string; name: string; stage?: string; description?: string; isFusionMaster?: boolean; genreScope?: string }) =>
            `- id="${s.id}" | 名称="${s.name}" | 阶段="${s.stage || 'general'}"${s.isFusionMaster ? ' | 级别="全能融合母舰(优先打底)"' : ' | 级别="细分专精"'}${s.genreScope ? ` | 题材="${s.genreScope}"` : ''} | 说明=${String(s.description || '').slice(0, 95)}`
        )
        .join('\n');

      const taskHintMap: Record<string, string> = {
        worldview_setup: '新书立项与世界观/人设/金手指设计阶段（优先选 worldview / character / opening 阶段全能融合母舰打底，如 skill-master-worldview / skill-master-character，再按需补细分规则）',
        master_outline: '全书总大纲架构阶段（优先选 worldview / outline / plot 阶段全能融合母舰打底，如 skill-master-outline / skill-master-worldview）',
        batch_outline: '分卷与逐章七栏细纲规划阶段（优先选 skill-master-outline 与 skill-master-plot 打底，防空窗与连续同钩并落实逻辑控制台）',
        outline_brainstorm: '局部大纲/剧情发散改写阶段（优先选 outline / plot / character 全能融合母舰打底，再配贴合当前桥段的细分 Skill）',
        polish_deai: '正文 AI 消痕精修与白描润色阶段（优先选 skill-master-polish 作为全语域主控，按需搭配 skill-master-dialogue 或细分补强，避免选大纲级 Skill）',
        ai_rate: 'AI 腔体检与消痕诊断（优先选 skill-master-polish 等 polish 阶段 Skill）',
      };

      const prompt = `请根据作者当前的【任务类型】【作品题材与定位】【当前片段/细纲】，从下方 Skill 列表中挑选最契合的 2 至 4 枚进行挂载（消痕或体检类选 1 至 3 枚互补组合）。
推荐策略：**优先挑选 1 枚最匹配当前阶段的「全能融合母舰」作为主干兜底**，再根据具体剧情冲突/文风需求补充 1–2 枚互补的「细分专精」或跨阶段母舰，避免规则重复堆砌或与作品题材违和。

当前任务类型：${taskType}${taskHintMap[String(taskType)] ? `（${taskHintMap[String(taskType)]}）` : ''}
作品：《${String(novel?.title || '未命名').slice(0, 60)}》（${String(novel?.categoryLine || '').slice(0, 80)} · ${String(novel?.platform || '通用网文')}）
核心冲突：${String(novel?.coreConflict || '').slice(0, 260) || '未填写'}
金手指/机制：${String(novel?.goldenFinger || '').slice(0, 200) || '未填写'}
世界观规则：${String(novel?.worldRules || '').slice(0, 220) || '未填写'}
简介：${String(novel?.synopsis || '').slice(0, 280) || '未填写'}
${
  chapter
    ? `当前聚焦片段/章节：第 ${chapter.chapterNumber || 1} 章《${String(chapter.title || '').slice(0, 60)}》
细纲/目标：${String(chapter.outline || '暂无细纲').slice(0, 700)}
正文/待处理文本节选：${String(chapter.excerpt || '').slice(-900) || '暂无正文'}`
    : '当前为全书/立项级任务（暂无单一聚焦章节）'
}
当前已手动挂载 ID（供参考，如不贴合可调整）：${Array.isArray(currentlyMountedIds) ? currentlyMountedIds.slice(0, 10).join(', ') || '无' : '无'}

可选 Skill 列表：
${catalogText}`;

      const allowExternalModel = req.body?.allowExternalModel === true;
      const safeModel =
        allowExternalModel && typeof model === 'string' && isOpenAICompatibleModel(model)
          ? model
          : 'gemini-3.5-flash-lite';

      const { text: outputText, actualModel, fallbackInfo } = await runTextCompletionWithMeta({
        model: safeModel,
        defaultModel: 'gemini-3.5-flash-lite',
        thinkingLevel: 'minimal',
        autoThinking: 'minimal',
        input: prompt,
        systemInstruction:
          '严格按 JSON Schema 输出。recommendedSkillIds 必须完全来自给定的 id 列表（2-4个，精挑细选）；strategyNote 用一句话点出本段剧情最核心的写法策略（20-55字）；reasons 为每个推荐 id 给出一句极简剧情匹配理由（12-28字）。',
        jsonSchema: {
          schema: {
            type: 'object',
            properties: {
              recommendedSkillIds: {
                type: 'array',
                items: { type: 'string' },
              },
              strategyNote: { type: 'string' },
              reasons: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    skillId: { type: 'string' },
                    reason: { type: 'string' },
                  },
                  required: ['skillId', 'reason'],
                },
              },
            },
            required: ['recommendedSkillIds', 'strategyNote', 'reasons'],
          },
        },
      });

      const parsed = safeJsonParse<{
        recommendedSkillIds?: unknown[];
        strategyNote?: string;
        reasons?: Array<{ skillId?: string; reason?: string }>;
      }>(outputText, { recommendedSkillIds: [], strategyNote: '', reasons: [] });

      const dedupedIds: string[] = [];
      for (const rawId of Array.isArray(parsed.recommendedSkillIds) ? parsed.recommendedSkillIds : []) {
        if (typeof rawId === 'string' && validIds.has(rawId) && !dedupedIds.includes(rawId)) {
          dedupedIds.push(rawId);
          if (dedupedIds.length >= 4) break;
        }
      }

      const cleanReasons = (Array.isArray(parsed.reasons) ? parsed.reasons : [])
        .filter(
          (r): r is { skillId: string; reason: string } =>
            Boolean(r && typeof r.skillId === 'string' && dedupedIds.includes(r.skillId) && typeof r.reason === 'string')
        )
        .map((r) => ({ skillId: r.skillId, reason: r.reason.trim().slice(0, 60) }));

      res.json({
        recommendedSkillIds: dedupedIds,
        strategyNote: typeof parsed.strategyNote === 'string' ? parsed.strategyNote.trim().slice(0, 120) : '',
        reasons: cleanReasons,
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

  return router;
}
