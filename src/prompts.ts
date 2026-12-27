import {
  CONTEXT_VARIABLE_META,
  ContextVariableKey,
  PromptScene,
  PromptTemplate,
  PromptVariableToggle,
  TemplateContentSnapshot,
  TemplateOverride,
} from './types';

function makeVars(
  enabled: ContextVariableKey[],
  disabled: ContextVariableKey[] = []
): PromptVariableToggle[] {
  const rows: PromptVariableToggle[] = [];
  for (const k of enabled) {
    rows.push({
      contextKey: k,
      ...CONTEXT_VARIABLE_META[k],
      enabled: true,
    });
  }
  for (const k of disabled) {
    rows.push({
      contextKey: k,
      ...CONTEXT_VARIABLE_META[k],
      enabled: false,
    });
  }
  return rows;
}

export const ALL_CONTEXT_KEYS: ContextVariableKey[] = [
  'platform',
  'genre',
  'worldview',
  'protagonist',
  'goldenFinger',
  'coreConflict',
  'fusionStyle',
  'bible',
  'foreshadow',
  'recentSummaries',
  'masterOutline',
  'chapterOutline',
];

export function inferContextKey(rawKey: string): ContextVariableKey | null {
  const normalized = rawKey.trim();
  for (const k of ALL_CONTEXT_KEYS) {
    if (CONTEXT_VARIABLE_META[k].key === normalized || k === normalized) {
      return k;
    }
  }
  if (normalized.includes('平台')) return 'platform';
  if (normalized.includes('类型') || normalized.includes('题材')) return 'genre';
  if (normalized.includes('世界观') || normalized.includes('规则')) return 'worldview';
  if (normalized.includes('主角')) return 'protagonist';
  if (normalized.includes('金手指')) return 'goldenFinger';
  if (normalized.includes('冲突')) return 'coreConflict';
  if (normalized.includes('融合') || normalized.includes('风格')) return 'fusionStyle';
  if (normalized.includes('设定')) return 'bible';
  if (normalized.includes('伏笔')) return 'foreshadow';
  if (normalized.includes('摘要') || normalized.includes('前情')) return 'recentSummaries';
  if (normalized.includes('总纲')) return 'masterOutline';
  if (normalized.includes('细纲')) return 'chapterOutline';
  return null;
}

export function getEffectiveVariables(
  template: PromptTemplate | null,
  overrides?: Record<string, Record<string, boolean>>
): Array<PromptVariableToggle & { contextKey: ContextVariableKey }> {
  if (!template) return [];
  const tplOverride = overrides?.[template.id] || {};
  const result: Array<PromptVariableToggle & { contextKey: ContextVariableKey }> = [];
  const seen = new Set<ContextVariableKey>();

  for (const v of template.variables || []) {
    const ck = v.contextKey || inferContextKey(v.key);
    if (!ck || seen.has(ck)) continue;
    seen.add(ck);
    result.push({
      ...v,
      contextKey: ck,
      enabled: typeof tplOverride[ck] === 'boolean' ? tplOverride[ck] : v.enabled,
    });
  }
  return result;
}

export function getEnabledContextKeys(
  template: PromptTemplate | null,
  overrides?: Record<string, Record<string, boolean>>
): ContextVariableKey[] {
  if (!template) return [...ALL_CONTEXT_KEYS];
  const vars = getEffectiveVariables(template, overrides);
  if (vars.length === 0) return [...ALL_CONTEXT_KEYS];

  // Unlisted keys stay enabled only if the template didn't explicitly declare them
  const declaredKeys = new Set(vars.map((v) => v.contextKey));
  const explicitlyDisabled = new Set(
    vars.filter((v) => !v.enabled).map((v) => v.contextKey)
  );
  return ALL_CONTEXT_KEYS.filter((k) => {
    if (explicitlyDisabled.has(k)) return false;
    if (declaredKeys.has(k)) return true;
    return true;
  });
}

export const FUSION_MASTER_SCENE_DEFAULTS: Record<PromptScene, string> = {
  golden_opening: 'tpl-master-golden-opening',
  master_outline: 'tpl-master-outline',
  batch_outline: 'tpl-master-batch-outline',
  continue: 'tpl-master-continue',
  polish: 'tpl-master-polish',
  review: 'tpl-master-review',
  deconstruct: 'tpl-master-deconstruct',
};

export const CLASSIC_SCENE_DEFAULTS: Record<PromptScene, string> = {
  golden_opening: 'tpl-open-fast-hook',
  master_outline: 'tpl-outline-anti-collapse',
  batch_outline: 'tpl-batch-logic-console',
  continue: 'tpl-continue-dialogue-tension',
  polish: 'tpl-polish-dialogue-deai',
  review: 'tpl-review-strict-editor',
  deconstruct: 'tpl-deconstruct-structure',
};

export const ALL_PROMPT_SCENES: PromptScene[] = [
  'golden_opening',
  'master_outline',
  'batch_outline',
  'continue',
  'polish',
  'review',
  'deconstruct',
];

export function areAllMasterDefaultsActive(
  sceneDefaults: Partial<Record<PromptScene, string>>
): boolean {
  return ALL_PROMPT_SCENES.every(
    (scene) => sceneDefaults[scene] === FUSION_MASTER_SCENE_DEFAULTS[scene]
  );
}

export function getDefaultTemplateForScene(
  templates: PromptTemplate[],
  scene: PromptScene,
  sceneDefaults?: Partial<Record<PromptScene, string>>
): PromptTemplate | null {
  const savedId = sceneDefaults?.[scene];
  if (savedId) {
    const saved = templates.find((t) => t.id === savedId);
    if (saved) return saved;
  }
  const masterId = FUSION_MASTER_SCENE_DEFAULTS[scene];
  return (
    templates.find((t) => t.id === masterId) ||
    templates.find((t) => t.scene === scene && t.isFusionMaster) ||
    templates.find((t) => t.scene === scene) ||
    null
  );
}

export function sortTemplatesWithMasterFirst(templates: PromptTemplate[]): PromptTemplate[] {
  return [...templates].sort((a, b) => {
    const aMaster = a.isFusionMaster ? 1 : 0;
    const bMaster = b.isFusionMaster ? 1 : 0;
    if (aMaster !== bMaster) return bMaster - aMaster;
    return 0;
  });
}

function normalizeTemplateVars(vars: PromptVariableToggle[] = []): PromptVariableToggle[] {
  return vars.map((v) => ({
    key: v.key,
    ...(v.contextKey ? { contextKey: v.contextKey } : {}),
    label: v.label,
    description: v.description,
    enabled: Boolean(v.enabled),
  }));
}

export function extractTemplateSnapshot(
  tpl: Pick<
    TemplateContentSnapshot,
    'name' | 'scene' | 'description' | 'content' | 'wordMin' | 'wordMax' | 'genreScope' | 'variables'
  >
): TemplateContentSnapshot {
  return {
    name: tpl.name.trim(),
    scene: tpl.scene,
    description: tpl.description.trim(),
    content: tpl.content.trim(),
    ...(typeof tpl.wordMin === 'number' && Number.isFinite(tpl.wordMin)
      ? { wordMin: tpl.wordMin }
      : {}),
    ...(typeof tpl.wordMax === 'number' && Number.isFinite(tpl.wordMax)
      ? { wordMax: tpl.wordMax }
      : {}),
    ...(tpl.genreScope?.trim() ? { genreScope: tpl.genreScope.trim() } : {}),
    variables: normalizeTemplateVars(tpl.variables),
  };
}

export function isTemplateContentEqual(
  a: Pick<
    TemplateContentSnapshot,
    'name' | 'scene' | 'description' | 'content' | 'wordMin' | 'wordMax' | 'genreScope' | 'variables'
  >,
  b: Pick<
    TemplateContentSnapshot,
    'name' | 'scene' | 'description' | 'content' | 'wordMin' | 'wordMax' | 'genreScope' | 'variables'
  >
): boolean {
  const varsA = (a.variables || [])
    .map((v) => `${v.contextKey || v.key}:${v.enabled ? 1 : 0}`)
    .join(',');
  const varsB = (b.variables || [])
    .map((v) => `${v.contextKey || v.key}:${v.enabled ? 1 : 0}`)
    .join(',');
  return (
    a.name.trim() === b.name.trim() &&
    a.scene === b.scene &&
    a.description.trim() === b.description.trim() &&
    a.content.trim() === b.content.trim() &&
    (a.wordMin ?? undefined) === (b.wordMin ?? undefined) &&
    (a.wordMax ?? undefined) === (b.wordMax ?? undefined) &&
    (a.genreScope?.trim() || '') === (b.genreScope?.trim() || '') &&
    varsA === varsB
  );
}

export function mergeEffectiveTemplates(
  officialTemplates: PromptTemplate[],
  customTemplates: PromptTemplate[],
  templateOverrides: Record<string, TemplateOverride> = {}
): PromptTemplate[] {
  const resolvedOfficial = officialTemplates.map((base) => {
    const baseSnapshot = extractTemplateSnapshot(base);
    const override = templateOverrides[base.id];
    if (override && !isTemplateContentEqual(override, baseSnapshot)) {
      return {
        ...base,
        name: override.name.trim() || base.name,
        scene: override.scene || base.scene,
        description: override.description.trim() || base.description,
        content: override.content.trim() || base.content,
        wordMin: override.wordMin,
        wordMax: override.wordMax,
        genreScope: override.genreScope ?? base.genreScope,
        variables:
          Array.isArray(override.variables) && override.variables.length > 0
            ? override.variables
            : base.variables,
        isOfficial: true,
        isModified: true,
        hasDefaultSnapshot: true,
        defaultSnapshot: baseSnapshot,
        updatedAt: override.updatedAt || base.updatedAt,
      };
    }
    return {
      ...base,
      isOfficial: true,
      isModified: false,
      hasDefaultSnapshot: true,
      defaultSnapshot: baseSnapshot,
    };
  });

  const resolvedCustom = customTemplates.map((custom) => {
    const snap = custom.defaultSnapshot;
    const isModified = Boolean(snap && !isTemplateContentEqual(custom, snap));
    return {
      ...custom,
      isOfficial: false,
      isModified,
      hasDefaultSnapshot: Boolean(snap),
    };
  });

  return [...resolvedOfficial, ...resolvedCustom];
}

export function getBuiltInOfficialTemplate(templateId: string): PromptTemplate | undefined {
  return OFFICIAL_PROMPT_TEMPLATES.find((t) => t.id === templateId);
}

export const OFFICIAL_PROMPT_TEMPLATES: PromptTemplate[] = [
  // ===== 七大场景 · 全题材全能超越融合母舰（置顶默认推荐） =====
  {
    id: 'tpl-master-golden-opening',
    name: '全题材三秒破局黄金开篇（快切·悬疑·倒叙三合一）',
    author: '墨枢融合母舰',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    scene: 'golden_opening',
    description:
      '融合「强钩子快节奏」「氛围悬念慢热」「危机清算倒叙」三套开篇范式，根据当前作品题材与平台自动匹配最优切入方式，兼顾前 300 字留存、实物伏笔与情绪闭环。',
    content: [
      '【全题材黄金开篇超越规范（题材自适应）】',
      '1. 自动切入模式匹配（按作品类型与平台择优执行，不生搬硬套）：',
      '   - 番茄/飞卢快节奏向：前 300 字直接爆发即时冲突/异常危机/收益倒计时；',
      '   - 起点/悬疑/精品慢热向：以有触感的日常细节切入，第 3–5 段精准撕开“说不通的反常违和”；',
      '   - 短剧/强情绪/虐爽向：首 150 字抛高张力清算结果或生死选择切片，迅速切回事件前夕。',
      '2. 强绑定与禁科普：开场即把主角卷入利害漩涡，用动作、物件和带立场的短对白交代身份与困局，严禁大段世界观说明书。',
      '3. 黄金三章闭环推进：第 1 章抛处境与差异化破局抓手/代价；第 2 章兑现首次有效反制、线索突破或关系破冰；第 3 章结算首轮所得并拉出更高一级盯梢者/谜团与 2 条以上可回收实物伏笔。',
      '4. 排版与收尾：单段 1–3 句为主，每章末句落在具体反常动作、新证物或半句台词（钩）上立刻收笔，钩后零感叹零总结。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'genre',
      'worldview',
      'protagonist',
      'goldenFinger',
      'coreConflict',
      'fusionStyle',
      'bible',
      'foreshadow',
    ]),
    wordMin: 1900,
    wordMax: 2400,
    updatedAt: 1766750000000,
  },
  {
    id: 'tpl-master-outline',
    name: '全题材三账防崩与双线群像总纲（超越融合版）',
    author: '墨枢融合母舰',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    scene: 'master_outline',
    description:
      '融合「多卷阶梯防崩」「双线交织群像」「多维锚点与分账护栏」三大总纲核心，按题材自动映射成长/资源/关系账本，确保长篇 50 万字以上逻辑自洽、不断层不崩盘。',
    content: [
      '【全题材长篇总纲超越规范（题材自适应）】',
      '1. 题材自适应账本映射：识别当前作品题材，自动把“力量/资源/代价”替换为赛道真实系统（玄幻修仙→境界/寿元/劫数；科幻末世→能源/设备/技术代差；都市商战→现金流/股权/舆论风险；悬疑推理→规则死线/证据链/嫌疑值；历史权谋→军政粮饷/法统/党争；言情群像→身份壁垒/信任度/情感代价）。',
      '2. 三账分立与牵制表：用 Markdown 表格明确列出层级/阶段、核心权限、明确短板/反噬及对应社会生态位；严格区分「日常可恢复耗材 / 一次性升级筹码 / 不可逆透支底牌」三本账，杜绝中后期战力或金钱无限通胀。',
      '3. 双线交织与角色象限止点：明线推进直接博弈与阶段目标，暗线浮现底层真相或长期关系变迁；为 3–5 位核心盟友/对手明确互不重叠的职能象限、真实利益/原则底线、潜在冲突点与退场“止点”。',
      '4. 分卷阶梯与核心悖论：每卷必写清①阶段目标与地图/阶层跃迁、②压迫源与中段防空窗里程碑（禁超过 8 章无反馈）、③不可逆代价、④承接下一卷的唯一导火索与伏笔接口；并点出贯穿全书的“终极悖论”（主角越逼近目标，越必须面对的终极两难）。',
    ].join('\n'),
    variables: makeVars([
      'genre',
      'platform',
      'worldview',
      'protagonist',
      'goldenFinger',
      'coreConflict',
      'bible',
      'foreshadow',
    ]),
    updatedAt: 1766750000000,
  },
  {
    id: 'tpl-master-batch-outline',
    name: '全题材七栏逻辑矩阵与情节点总控细纲（超越融合版）',
    author: '墨枢融合母舰',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    scene: 'batch_outline',
    description:
      '深度融合「七栏结构矩阵逐章细纲（禁同钩三连）」×「逻辑控制台逐章防注水细纲」×「细写/略写情节点（3:7–5:5）」×「高密度反转」：全题材通用、直通七栏矩阵自动解析与结构防崩校验。',
    content: [
      '【全题材七栏逻辑矩阵 × 逻辑控制台 × 情节点总控细纲（超越融合版）】',
      '请先依据当前作品的【题材类型与平台】开启题材自适应映射（无需在输出里重复说教），把“爽点/读数/筹码”贴合本赛道真实表达（玄幻→修为/资源/反杀；悬疑→线索/嫌疑/排雷；都市商战→现金流/股权/破局；历史权谋→声望/兵权/博弈；言情群像→好感/误解/关系跃迁；科幻末世→物资/设备/生存度）。',
      '',
      '每章严格以 `### 第X章 标题` 分隔，并在章内完整输出以下可解析结构标签（直接对接系统七栏大纲矩阵与防崩护栏）：',
      '- **【类型】**：冲突升级 / 信息揭露 / 体系突破 / 博弈智斗 / 伏笔回收 / 关系推进 / 缓冲蓄力（禁连续 3 章纯过渡缓冲）',
      '- **【逻辑控制台】**：一句话核实防注水四要素 → `出场及目的｜时间跨度｜投入筹码｜落袋收益/新情报`（严禁原地踏步，也严禁吃前文设定）',
      '- **【节拍配比】**：列出 2–5 个最小情节点，逐条标注 `—— 细写` 或 `—— 略写`（细写给核心交锋、关键对白、新设定/新线索首现、反转瞬间；略写给过渡、赶路、回顾，密度控制在 **3:7 至 5:5**）',
      '- **【核心事件】**：串连起承转合的具体可执行动作事件（禁写“众人震惊/气氛紧张”等空泛词），并内联标注 `〔伏笔：埋Fxx／复现Fxx／收Fxx〕`',
      '- **【爽点落点】**：一句话点明本章实际兑现的情绪回报或高光/评论爆点（打脸/信息差翻盘/线索破译/收获/关系突破/智斗赢局等；如系整备章亦须写清夹带的暗流情报回报）',
      '- **【主钩类型】**：严格限定为 `危机`、`信息`、`选择`、`身份` 或 `主题` 之一 + 冒号后的具体钩句（必须落到一句反常台词、一件新证物或一个迫在眉睫的动作！**铁律：严禁连续三章使用同一主钩类型**）',
      '- **【状态读数】**：记录本末主角/主线核心状态变化（题材自适应格式：`主维度状态 · 关键资源/线索存量 · 本章净代价/新牵挂`）',
      '',
      '【跨章连贯与反注水硬校验】',
      '1. 每 2–3 章至少安排一次有效“信息差翻盘”或局势小反转，且反转依据必须在本批次前文先摆出公平线索。',
      '2. 若有未回收伏笔，择机在【核心事件】中以实物/账册/传言闪回「复现Fxx」维持读者记忆链。',
      '3. 情绪起伏遵循“压制 → 试探/筹划 → 释放/反转 → 引出新悬念”的呼吸波，绝不允许“数章只干一件事”的注水空转。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'genre',
      'masterOutline',
      'worldview',
      'goldenFinger',
      'coreConflict',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    updatedAt: 1766750000000,
  },
  {
    id: 'tpl-master-continue',
    name: '全题材高密写实与潜台词推进正文（超越融合版）',
    author: '墨枢融合母舰',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    scene: 'continue',
    description:
      '融合「强对话潜台词」「镜头动作白描」「冷硬写实·宁缺毋注水」精华：根据题材自动调配对话占比与文风温度，严守认知边界、时空道具记账、单段≤130字与章末钩即停。',
    content: [
      '【全题材高密正文超越规范（题材自适应）】',
      '1. 语域与对话配比自适应：对话驱动与权谋/都市/言情章保持 40%–55% 高张力对白；动作/密室/破局高潮章提高动词与空间分镜密度；严禁旁白解说员式说教与连续三段纯背景说明。',
      '2. 宁缺毋注水与白描质感：每段必须产生新信息、新动作或筹码/情绪位移；严禁同义二次起描、堆砌形容词副词与“在心里过了一遍”类水词；同一微动作（叹气/叩案/挑眉/冷笑/咽唾沫）全章同人最多 1 次。',
      '3. 信息边界与时空道具账本：严守角色当前已知vs未知清单，绝不替未登场/非知情角色提前剧透专名或透支核心金句；时间单向推进，退场人员不幽灵接话，随身道具钱物交代容器与去向。',
      '4. 移动端呼吸、即时记账与钩句即停：单段纯汉字控制在 40–130 字之间，长短句自然错落；代价与得失当场记账；章末停在预设悬念动作/反常细节/半句台词上立刻收笔，钩后零总结零感叹。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'genre',
      'chapterOutline',
      'worldview',
      'protagonist',
      'goldenFinger',
      'fusionStyle',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    wordMin: 2000,
    wordMax: 2400,
    updatedAt: 1766750000000,
  },
  {
    id: 'tpl-master-polish',
    name: '全题材全语域实证脱壳精修（超越融合版）',
    author: '墨枢融合母舰',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    scene: 'polish',
    description:
      '融通「强对话去 AI 味」「情绪动作化」「白描减法」「实证脱壳 v2.0」精髓：全题材语域守恒，严控字数 90%–108%，保住原生比喻设问与全部剧情数字，彻底消除模板机械腔。',
    content: [
      '【全题材全语域实证脱壳精修规范】',
      '1. 保真与语域守恒：100% 锁死剧情、人名、数字、时间、专名与 `【系统/公告/信件】`；字数稳控原文 **90% ~ 108%**；保留自然贴切的原生比喻与设问；严禁塞入违和的戏精口头禅（好家伙/冷不丁/说白了/合着）或平滑过渡副词刷屏（索性/干脆/顺手/顺势/压根）。',
      '2. 必杀 AI 特征与描写减法：消解“不是……而是……”翻案腔；打散同构三连、流水账分镜与 >15 字超长前置定语；砍掉“与此同时/不仅如此/意味着/然而/当……的时候/对于……来说”等显性衔接胶水；用白描动作与物件位移替代抽象情绪标签、旁白式台词与空洞拟人比喻。',
      '3. 语义族合并限频与分段校对：看视族/即时族/徐缓强化副词族各全章 ≤ 2 次（原文没有禁新添），反应套话与微动作（一愣/瞳孔微缩/嘴角勾起/叹气/冷笑/挑眉）各 ≤ 1–2 次；禁“胸腔/下颌/指腹/指节”等翻译腔；统一道具叫法不花哨轮换，破折号每千字 ≤ 1 处，单段 ≤ 120 字，校对“的/地/得”。',
      '4. 输出纪律：默认只输出修订后的完整正文（保留标题），无任何说明废话；不承诺规避任何检测系统，只专注提升人类手写自然度与可读性。',
    ].join('\n'),
    variables: makeVars(
      ['platform', 'genre', 'fusionStyle', 'protagonist'],
      ['masterOutline', 'recentSummaries', 'foreshadow']
    ),
    updatedAt: 1766750000000,
  },
  {
    id: 'tpl-master-review',
    name: '全题材十二闸门与商业毒舌联审（超越融合版）',
    author: '墨枢融合母舰',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    scene: 'review',
    description:
      '融合「商业毒舌责编」「剧情张力五维体检」「工业化十二闸门分级质检」：跳过一切客套，直分 P0 必改硬伤与 P1 优化建议，同步给出最小改幅定点替换示范。',
    content: [
      '【全题材联合硬核审稿规范（P0/P1 分级）】',
      '跳过任何客套鼓励，按作品题材与平台标准逐条定位原句，直接区分 **P0 必改硬伤** 与 **P1 优化建议**：',
      '1. 前 300 字留存与钩句闸：前几段是否用适合本赛道的方式迅速卷入主角利害？章末钩落下后是否画蛇添足加了总结/感叹？',
      '2. 逻辑推进与反注水闸：是否出现原地踏步、二次起描、同义句复述、“一件事说三遍”或连续无实质反馈空窗？',
      '3. 人物欲望、反派智商与潜台词闸：谁在当作者传声筒？谁为剧情需要降智？配角是否越出职能象限或止点？',
      '4. 信息边界与时空道具账本闸：有无非知情角色提前剧透专名/透支金句？有无时间倒流、退场幽灵接话、隔墙透视或道具凭空蒸发？',
      '5. AI 腔、白描与移动排版闸：点出修饰堆砌、翻案腔、万能词重复、微动作打卡与超过 130 字压迫大段。',
      '6. 末尾输出【最值得立刻改的 3 处】及“只动指名句、最小改幅”的可直接替换示范。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'genre',
      'chapterOutline',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    updatedAt: 1766750000000,
  },
  {
    id: 'tpl-master-deconstruct',
    name: '全题材信息差情绪曲线与万能公式拆书（超越融合版）',
    author: '墨枢融合母舰',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    scene: 'deconstruct',
    description:
      '拆解任意题材样章的钩子切入、细略节拍比、信息差释放波形、潜台词技法与主钩设计，提炼可直接迁移跨题材复用的万能桥段公式与可挂入 Skill 的规则草案。',
    content: [
      '【全题材深度拆书与公式提炼规范】',
      '1. 状态位移总评：用一句话概括本段核心推进“从 X 变成 Y”及其核心功能定位（冲突/揭秘/反转/突破/关系/缓冲）。',
      '2. 节拍与细略密度：按顺序列出关键情节点，估算细写/略写比例（是否落在 3:7–5:5）、每次局势或情绪位移的字数间隔。',
      '3. 信息差与情绪波形：标出“抛问题 / 给半个答案 / 制造误判 / 翻盘释放 / 引出新压迫”的精确节点与对应主钩类型（危机/信息/选择/身份/主题）。',
      '4. 写法与潜台词提纯：总结 2 条最有效的人物声音/潜台词或白描细节手法，并排查可避开的注水或模板风险。',
      '5. 跨题材万能迁移公式：输出 1–2 条剥离了原书专名、可直接套用到玄幻/都市/悬疑/科幻/言情的抽象桥段公式（附 2 句示范骨架）。',
    ].join('\n'),
    variables: makeVars(
      ['platform', 'genre'],
      ['worldview', 'protagonist', 'goldenFinger', 'coreConflict', 'fusionStyle', 'bible', 'foreshadow', 'recentSummaries', 'masterOutline', 'chapterOutline']
    ),
    updatedAt: 1766750000000,
  },

  // ===== 黄金开篇（原版细分保留） =====
  {
    id: 'tpl-open-fast-hook',
    name: '强钩子快节奏黄金三章',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'golden_opening',
    description: '适合番茄/飞卢快节奏赛道：前三百字直接抛出异常危机与筹码，每章末尾强制留悬念钩子。',
    content: [
      '【开篇铁律】',
      '1. 前 300 字内必须出现正在发生的冲突、反常现象或致命倒计时，严禁世界观百科式铺垫。',
      '2. 用短句、动作和带利益立场的对白交代主角身份与困境，不写大段背景旁白。',
      '3. 第 1 章结尾让主角亮出差异化破局手段（或触发金手指代价）；第 2 章兑现首次小反杀/信息差收益；第 3 章引出更高层级的盯梢者或新规则压迫。',
      '4. 每段尽量控制在 1–3 句，保证手机端滑屏流畅。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'genre',
      'worldview',
      'protagonist',
      'goldenFinger',
      'coreConflict',
      'fusionStyle',
      'bible',
    ]),
    wordMin: 1800,
    wordMax: 2300,
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-open-suspense-atmosphere',
    name: '氛围悬念慢热开篇',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'golden_opening',
    description: '适合起点/悬疑怪谈赛道：用生活细节撕开违和感，靠草蛇灰线的异常线索逐步拉高窒息压迫。',
    content: [
      '【悬疑铺陈准则】',
      '1. 开篇先写一个极其日常、有触感的小场景（账单、旧物件、规章纸条），再在第三至五段精准插入一处“说不通的反常细节”。',
      '2. 主角保持克制与观察力，通过试探性对话和环境线索验证猜测，而非靠旁白直接剧透答案。',
      '3. 三章内至少埋设 2 条可供后文回收的实物/台词伏笔，结尾落在“原以为解决，却发现账面多了一笔”的细思极恐反转上。',
    ].join('\n'),
    variables: makeVars(
      ['platform', 'genre', 'worldview', 'protagonist', 'coreConflict', 'bible', 'foreshadow'],
      ['fusionStyle']
    ),
    wordMin: 2100,
    wordMax: 2600,
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-open-flashback-reckoning',
    name: '危机清算倒叙开篇',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'golden_opening',
    description: '适合强情绪与短剧改编向：首句抛高潮清算画面，随即切回危机前夕，制造“他到底怎么反杀”的强追读。',
    content: [
      '【倒叙切入结构】',
      '1. 第 1 章前 150 字直接给一段高张力清算/审判/对峙结果片段，隐去关键底牌。',
      '2. 迅速用时间锚点切回转折发生前 24 小时，交代主角为何被逼到悬崖边、反派的算盘是什么。',
      '3. 前三章完成“被设局 → 暗中留后手 → 第一次反向将死”的完整情绪闭环，人物台词干脆带刺。',
    ].join('\n'),
    variables: makeVars(
      ['platform', 'genre', 'protagonist', 'goldenFinger', 'coreConflict', 'fusionStyle'],
      ['worldview']
    ),
    wordMin: 1800,
    wordMax: 2400,
    updatedAt: 1766390400000,
  },

  // ===== 全书总纲（2 条原创） =====
  {
    id: 'tpl-outline-anti-collapse',
    name: '多卷阶梯防崩盘长篇总纲',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'master_outline',
    description: '强制绑定升级代价、战力上限与势力换图逻辑，避免中后期战力膨胀或主线失焦。',
    content: [
      '【防崩盘架构要求】',
      '1. 每卷必须写明：① 阶段生存/破局目标；② 卷末强制升级事件；③ 付出的不可逆代价（防止无脑碾压）；④ 向上一卷留下的伏笔接口。',
      '2. 力量体系必须用 Markdown 表格给出「层级、核心权限、明确短板/反噬、对应社会生态位」。',
      '3. 明确指出第 1 卷到末卷之间的“核心悖论”：主角越想解决问题，越会逼近一个无法回避的终极抉择。',
    ].join('\n'),
    variables: makeVars([
      'genre',
      'platform',
      'worldview',
      'protagonist',
      'goldenFinger',
      'coreConflict',
      'bible',
      'foreshadow',
    ]),
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-outline-dual-ensemble',
    name: '双线交织群像长篇总纲',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'master_outline',
    description: '适合权谋/都市异闻/多阵营题材：并行规划明线升级与暗线揭秘，为重要配角设定独立利益诉求。',
    content: [
      '【双线与群像要求】',
      '1. 明线写主角与直接对手的资源/规则博弈，暗线写世界真相或幕后势力的缓慢浮现。',
      '2. 核心配角和反派严禁工具人化，必须单独列出 3–5 个关键角色的“真实利益目标、与主角的合作边界、潜在背刺条件”。',
      '3. 标明各卷明暗两线交叉爆雷的关键节点。',
    ].join('\n'),
    variables: makeVars(
      ['genre', 'worldview', 'protagonist', 'coreConflict', 'bible', 'foreshadow'],
      ['goldenFinger']
    ),
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-outline-ledger-matrix',
    name: '多维锚点与分账护栏总纲（工业化防崩版）',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'master_outline',
    description: '引入“资源分账+多维牵制表+核心配角职能象限/止点+跨卷因果伏笔接口”，确保50万字以上不断层。',
    content: [
      '【工业化总纲防崩规范】',
      '1. 资源与代价分账表：将作品核心资源明确拆为「日常可恢复耗材 / 一次性升级筹码 / 不可逆透支底牌」三栏，并用 Markdown 表格给出各境界的上限牵制与对应社会生态位。',
      '2. 角色职能象限与止点：列出核心盟友/对手的互不重叠职能域、各自不可妥协的利益或原则底线，以及阶段性退场“止点”。',
      '3. 分卷递进钩链：每卷必须交代地理/阶层新地图、阶段核心账目或目标突破、不可逆成长代价及承接下一卷的唯一导火索。',
    ].join('\n'),
    variables: makeVars([
      'genre',
      'platform',
      'worldview',
      'protagonist',
      'goldenFinger',
      'coreConflict',
      'bible',
      'foreshadow',
    ]),
    updatedAt: 1766640000000,
  },

  // ===== 批量细纲（3 条原创） =====
  {
    id: 'tpl-batch-logic-console',
    name: '逻辑控制台逐章防注水细纲',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'batch_outline',
    description: '强制为每章做角色/场景/筹码/收益/进度自检，确保章章推动主线且不吃前文设定。',
    content: [
      '【细纲防注水校验】',
      '1. 每章【逻辑控制台】必须写清：出场人物及各自目的、具体时间跨度、主角投入的筹码、本章结束后实际落袋的收益或新情报、与总纲当前卷目标的衔接位置。',
      '2. 禁止出现“众人震惊”“气氛紧张”等空泛词，起承转合必须落到可执行的动作事件上。',
      '3. 结尾【黄金钩子】必须具体到一句反常台词、一件新证物或一个迫在眉睫的新动作。',
    ].join('\n'),
    variables: makeVars([
      'masterOutline',
      'worldview',
      'goldenFinger',
      'coreConflict',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-batch-twist-hooks',
    name: '高密度反转与情绪推拉细纲',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'batch_outline',
    description: '按“压制→试探→错位反转→新悬念”节奏编排多章连贯细纲，强化商业追读率。',
    content: [
      '【反转编排规则】',
      '1. 每 2–3 章安排一次“信息差翻盘”或“规则漏洞反杀”，且反转前必须在本批次前文先摆出至少 1 个合理线索。',
      '2. 交替安排紧绷交锋章与短暂喘息整备章，但整备章也必须夹带新情报或暗流冲突，绝不纯日常水字。',
      '3. 每章末尾标注预计触发读者评论吐槽的高光句或情绪爆点。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'masterOutline',
      'coreConflict',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-batch-seven-col',
    name: '七栏结构矩阵逐章细纲（禁同钩三连）',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'batch_outline',
    description: '严格按「功能标签 / 核心事件与伏笔埋收 / 爽点 / 主钩五型轮换 / 状态数值读数」生成，可直接映射大纲七栏矩阵表。',
    content: [
      '【七栏细纲硬校验】',
      '1. 每章开头以 `### 第X章 标题` 分隔，并在内部明确写出以下五个字段标签（方便系统直接解析进七栏矩阵）：',
      '   - **【类型】**：冲突升级 / 信息揭露 / 体系突破 / 博弈智斗 / 伏笔回收 / 关系推进 / 缓冲蓄力',
      '   - **【核心事件】**：包含全部关键动作与〔伏笔：埋Fxx／复现／收Fxx〕标注',
      '   - **【爽点落点】**：一句话概括本章情绪回报（打脸/翻盘/收获/破境/智斗等）',
      '   - **【主钩类型】**：严格标为 `危机`、`信息`、`选择`、`身份` 或 `主题` 之一 + 具体钩句（严禁连续三章使用同一主钩类型！）',
      '   - **【状态读数】**：记录本末主角核心数值/境界/资源/关键关系状态变动（如 `修为/战力 · 资源存量 · 关键代价`）',
      '2. 如采用连续推进，严禁出现连续 3 章无实质爽点或推进的纯过渡注水章。',
    ].join('\n'),
    variables: makeVars([
      'masterOutline',
      'worldview',
      'goldenFinger',
      'coreConflict',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    updatedAt: 1766640000000,
  },

  // ===== 章节续写（2 条原创） =====
  {
    id: 'tpl-continue-dialogue-tension',
    name: '强对话潜台词推进版',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'continue',
    description: '把设定冲突藏进人物交锋对白中，对话占比 40%–55%，拒绝大段解释型旁白。',
    content: [
      '【对话写作纪律】',
      '1. 本章对话占比控制在 40%–55%，尽量避免连续三段纯叙述或背景解释。',
      '2. 每个角色开口都带着自身利益或情绪顾忌，不替作者当“说明书”；重要的规则和底牌通过反问、避答、打断和动作停顿透出来。',
      '3. 对话之间穿插极简的肢体/物件动作（放下杯子、撕开封条、看表），代替“冷笑一声”“目光一沉”等套话。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'chapterOutline',
      'worldview',
      'protagonist',
      'goldenFinger',
      'fusionStyle',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    wordMin: 1800,
    wordMax: 2300,
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-continue-visual-fast',
    name: '镜头动作白描快节奏版',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'continue',
    description: '适合战斗、追逐、博弈高潮章：去冗余修饰，用短句动词和清晰空间站位拉满画面感。',
    content: [
      '【镜头白描规范】',
      '1. 以动词和具体物件推进，删除形容词堆砌和抽象情绪总结。',
      '2. 交锋或行动场景必须交代清楚人物站位、距离、光线或障碍物，让读者像看分镜一样跟得上节奏。',
      '3. 高潮瞬间拆成短促单句，收尾干脆利落，保留强视觉余韵。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'chapterOutline',
      'protagonist',
      'fusionStyle',
      'bible',
      'recentSummaries',
    ]),
    wordMin: 1700,
    wordMax: 2200,
    updatedAt: 1766390400000,
  },

  // ===== 消痕润色（2 条原创） =====
  {
    id: 'tpl-polish-dialogue-deai',
    name: '强对话去 AI 味精修版',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'polish',
    description: '专门清理书面翻译腔、总分总总结段、机械排比与模板化表情，还原资深网文作者手打语感。',
    content: [
      '【去 AI 味精修清单】',
      '1. 彻底删改“然而/与此同时/不仅如此/这意味着/空气仿佛凝固/眼中闪过一丝/命运的齿轮”等高频 AI 衔接词与套话。',
      '2. 打碎整齐划一的三段排比句和“句尾升华总结”，改成长短交错的口语化叙事。',
      '3. 对话里删掉多余主语和礼貌书面语，允许人物说半截话、反问、冷场或转移话题，同时严禁擅自更改剧情事实与数值。',
    ].join('\n'),
    variables: makeVars(
      ['platform', 'fusionStyle', 'protagonist'],
      ['masterOutline', 'recentSummaries', 'foreshadow']
    ),
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-polish-show-dont-tell',
    name: '情绪动作化重写版',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'polish',
    description: '把“他很愤怒/内心五味杂陈/十分警惕”等直白情绪标签，替换为可拍摄的具体动作与环境反馈。',
    content: [
      '【动作化改写规范】',
      '1. 逐句排查抽象情绪形容词，能用手指停顿、呼吸节奏、视线落点、物件声响表现的，绝不直接写结论词。',
      '2. 保留原本剧情先后顺序、人物姓名与道具数值，尽量维持分段对应方便逐段对比。',
    ].join('\n'),
    variables: makeVars(
      ['platform', 'fusionStyle'],
      ['masterOutline', 'recentSummaries', 'bible', 'foreshadow']
    ),
    updatedAt: 1766390400000,
  },

  // ===== 责编审稿（1 条原创） =====
  {
    id: 'tpl-review-strict-editor',
    name: '商业平台毒舌责编过稿审稿',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'review',
    description: '模拟一线签约责编挑剔视角，直白指出前 300 字劝退点、注水段、人设崩坏与改稿优先级。',
    content: [
      '【责编审稿维度】',
      '不要任何客套鼓励，直接按以下 5 项输出犀利诊断：',
      '1. 前 300 字留存判断（读者第几句会划走，为什么）。',
      '2. 中段拖沓与注水定位（直接引用原句首尾，说明该删还是该压）。',
      '3. 对话与角色动机校验（谁在当作者传声筒？哪个反应降智？）。',
      '4. 与已有设定库/前文摘要的吃设定风险核对。',
      '5. 按“最值得立刻改的 3 处”给出可直接落笔的替换思路。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'genre',
      'chapterOutline',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    updatedAt: 1766390400000,
  },

  // ===== 拆书分析（1 条原创） =====
  {
    id: 'tpl-deconstruct-structure',
    name: '信息差与情绪曲线拆书模板',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'deconstruct',
    description: '拆解任意章节的叙事视角、信息差释放节点、情绪波形与可直接复用的桥段公式。',
    content: [
      '【结构化拆书要点】',
      '1. 概括本章核心推进目标与前后状态变化（用一句话写“从 X 变成 Y”）。',
      '2. 按时间顺序标出所有“抛问题/给半个答案/制造新压力”的节点与字数占比。',
      '3. 总结本段最有效的 2 条对白潜台词手法与 1 条可直接套用到其他题材的桥段公式。',
    ].join('\n'),
    variables: makeVars(
      ['platform', 'genre'],
      ['worldview', 'protagonist', 'goldenFinger', 'coreConflict', 'fusionStyle', 'bible', 'foreshadow', 'recentSummaries', 'masterOutline', 'chapterOutline']
    ),
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-batch-beat-density',
    name: '细写/略写情节点章纲版',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'batch_outline',
    description: '以情节点为最小单元，标注“细写/略写”节奏比（3:7–5:5）、核心功能、情绪曲线与收尾钩子。',
    content: [
      '【情节点章纲规范】',
      '1. 以情节点为最小单元，不纠结字数与空泛气氛词，每章先写明【核心功能】（如引爆冲突/释放信息/铺垫反转/情绪缓冲）。',
      '2. 每章列出 2–5 个【情节点】，每条后严格标注 `—— 细写` 或 `—— 略写`：细写给核心冲突、关键对白、新设定首现、转折瞬间；略写给过渡、回顾、时间跳跃，比例控在 3:7 至 5:5。',
      '3. 补齐【情绪曲线】（起 → 承 → 转 → 合）与【收尾钩子】（具体疑问、动作或反常细节）。',
      '4. 视需要自然融入「一震三颠」或「恐怖回首」等侧面烘托/二段惊吓技巧。',
    ].join('\n'),
    variables: makeVars([
      'masterOutline',
      'worldview',
      'coreConflict',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-polish-baimiao-deai',
    name: '白描减法去 AI 腔精修版',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'polish',
    description: '先做描写减法（删形容词/副词/比喻堆砌），只留关键动作与事实，再打碎整齐句式与旁白式对白。',
    content: [
      '【白描减法修订铁律】',
      '1. 先砍描写再重建：删除成串形容词、副词和多余比喻（一个动作不要三个副词，一处景物不要两个比喻），先把过载句子砍到只剩关键动作、对象与事实。',
      '2. 排查并削减“似乎/仿佛/显得/深邃/微微/淡淡/莫名/前所未有/内心深处/无法言喻/宿命”等高频万能词的密集重复。',
      '3. 把直白喊情绪（“她非常伤心”）与旁白式说教台词，改写为日常短动作、停顿、避答与不完美的真实口吻。',
      '4. 忠实保留原剧情事实、人名与数值，不做任何规避检测系统的承诺。',
    ].join('\n'),
    variables: makeVars(
      ['platform', 'fusionStyle', 'protagonist'],
      ['masterOutline', 'recentSummaries', 'foreshadow']
    ),
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-review-craft-audit',
    name: '剧情张力与人物动机自检',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'review',
    description: '围绕 5 秒开篇钩子、欲望与缺陷绑定、反派威胁度、信息差/代价升级与描写过载五项做硬核体检。',
    content: [
      '【网文技法五维体检】',
      '跳过客套鼓励，直接定位原句并给出可执行改法：',
      '1. 开篇/切入钩子：是否在前几段抛出了即时冲突/强悬念/危机处境/反转开局并立刻绑定主角？',
      '2. 人物欲望与关系：主角与配角是否由欲望/恐惧驱动而非工具人？反派是否具备真实资源与逻辑压迫？',
      '3. 节奏与代价：是否存在连续多段无局势变化？主角破局是否靠前文已存在的条件并伴随代价？',
      '4. 描写过载与 AI 腔：点出形容词/比喻堆砌、情绪直说、旁白式台词与万能词密集处，给出白描减法示范。',
      '5. 本章收尾与伏笔：结尾是否落在具体悬念/反常细节上，前文伏笔是否保持照应？',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'genre',
      'chapterOutline',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-continue-disciplined-prose',
    name: '冷硬写实·宁缺毋注水高密正文版',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'continue',
    description: '融合工业化正文铁律：宁缺毋注水禁二次起描、单段≤140字移动端节拍、严格认知边界与时空道具记账、章末钩即停。',
    content: [
      '【高密正文核心纪律】',
      '1. 宁缺毋注水：每段必须带来新事件、新信息或筹码变化；严禁对同一动作/物件二次起描、同义句换皮凑字或用“在心里过了一遍”凑过渡。',
      '2. 移动端可读标尺：单段纯汉字严格控制在 60–140 字之间，长短句自然错落；同一微动作（叹气/挑眉/叩案/咽唾沫）同章同人最多出现 1 次。',
      '3. 信息边界与时空道具：严守角色当前已知vs未知清单，绝不替未登场或非知情角色提前剧透专名；随身道具与人员进出须交代物理容器与位置动线。',
      '4. 即时记账与钩句即停：代价/战果发生当场即刻落地结算；章末最后一句停在具体悬念动作或反常细节（钩）上立刻停笔，钩后零总结零感叹。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'chapterOutline',
      'worldview',
      'protagonist',
      'goldenFinger',
      'fusionStyle',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    wordMin: 2100,
    wordMax: 2300,
    updatedAt: 1766390400000,
  },
  {
    id: 'tpl-review-twelve-gates',
    name: '工业化十二闸门硬核质检版',
    author: '墨枢原创',
    isOfficial: true,
    scene: 'review',
    description: '按工业化分级质检（P0 必改硬伤 / P1 建议优化）审查字数水分、防剧透、时空道具容器、单段≤140字与微动作复读。',
    content: [
      '【工业化十二闸门分级质检】',
      '跳过一切客套鼓励，直接区分 **P0 必改硬伤** 与 **P1 优化建议** 逐项审校：',
      '1. 字数与反注水闸：是否靠二次起描、同义句复述、“一件事说三遍”或空泛氛围渲染注水凑字？',
      '2. 钩句停靠与即停闸：前 300 字是否迅速卷入主角冲突？章末钩落下后是否画蛇添足多加了总结/感叹句？',
      '3. 信息边界防剧透闸：旁白或非知情配角是否提前说出了未解锁专名、金手指真相或透支了核心金句？',
      '4. 时空容器自洽闸：时间顺序、退场人员动线与随身道具/钱物容器去向是否严谨（有无隔墙透视、凭空出现或蒸发）？',
      '5. 移动排版与微动作闸：点出超过 140 字的压迫大段、混用半角标点处，以及“叹气/叩案/冷笑/挑眉”等微动作同章重复打卡句；末尾给出“只动指名句、最小改幅”的定点修正案。',
    ].join('\n'),
    variables: makeVars([
      'platform',
      'genre',
      'chapterOutline',
      'bible',
      'foreshadow',
      'recentSummaries',
    ]),
    updatedAt: 1766390400000,
  },
];

export const SCENE_LABELS: Record<PromptScene | 'all', string> = {
  all: '全部场景',
  golden_opening: '黄金开篇',
  master_outline: '全书总纲',
  batch_outline: '批量细纲',
  continue: '章节续写',
  polish: '消痕润色',
  review: '责编审稿',
  deconstruct: '拆书分析',
};
