import { SkillContentSnapshot, SkillOverride, WritingSkill } from './types';

const MERGED_LEGACY_SKILL_IDS = new Set([
  'skill-deai-natural',
  'skill-baimiao-trim',
  'skill-anti-repeat-micro',
]);

export function normalizeMountedSkillIds(ids: string[]): string[] {
  const out: string[] = [];
  for (const rawId of Array.isArray(ids) ? ids : []) {
    if (typeof rawId !== 'string' || !rawId) continue;
    const mapped = MERGED_LEGACY_SKILL_IDS.has(rawId) ? 'skill-deai-baimiao-merged' : rawId;
    if (!out.includes(mapped)) {
      out.push(mapped);
    }
  }
  return out;
}

export const FUSION_MASTER_SKILL_IDS = {
  worldview: 'skill-master-worldview',
  outline: 'skill-master-outline',
  opening: 'skill-master-opening',
  character: 'skill-master-character',
  plot: 'skill-master-plot',
  dialogue: 'skill-master-dialogue',
  polish: 'skill-master-polish',
  script: 'skill-master-script',
} as const;

export function getMasterSkillIdsForStages(
  skills: WritingSkill[],
  preferredStages?: string[]
): string[] {
  const pref = preferredStages && preferredStages.length > 0 ? new Set(preferredStages) : null;
  return skills
    .filter((s) => s.isFusionMaster && (!pref || pref.has(s.stage)))
    .map((s) => s.id);
}

export function sortSkillsWithMasterFirst(skills: WritingSkill[]): WritingSkill[] {
  return [...skills].sort((a, b) => {
    const aMaster = a.isFusionMaster ? 1 : 0;
    const bMaster = b.isFusionMaster ? 1 : 0;
    if (aMaster !== bMaster) return bMaster - aMaster;
    return 0;
  });
}

// Explicit synonym/overlap mapping so legacy or craft-imported skills fold neatly under their primary anchor
const CONSOLIDATION_CANONICAL_RULES: Array<{
  pattern: RegExp;
  anchorName: string;
  anchorId: string;
}> = [
  { pattern: /^恐怖回首/, anchorName: '恐怖回首二段惊', anchorId: 'skill-kongbu-huishou' },
  { pattern: /^一震三颤/, anchorName: '一震三颤烘托', anchorId: 'skill-yizhen-sandian' },
  { pattern: /^规则陷阱/, anchorName: '规则陷阱自洽博弈', anchorId: 'skill-rule-trap' },
  { pattern: /^共情锚点/, anchorName: '共情锚点保活', anchorId: 'skill-empathy-anchor' },
];

// Secondary official variants kept intact in the folded group to reduce main-list clutter
const FOLDED_OFFICIAL_VARIANT_IDS = new Set([
  'skill-novel-anti-ai-polish',
  'skill-deai-fusion',
  'skill-deai-v2-empirical',
  'skill-deai-humanize-guide',
]);

function normalizeSkillKey(name: string): string {
  return name
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[·\s\-_—/:：,，。]/g, '')
    .replace(/(保活|校验|自洽博弈|侧面烘托|烘托|二段惊吓|二段惊|精修)$/g, '')
    .toLowerCase();
}

export interface SkillPickerEntry {
  skill: WritingSkill;
  tier: 'master' | 'core' | 'folded';
  mergedIntoName?: string;
  foldReason?: string;
}

export interface SkillPickerGroups {
  masters: SkillPickerEntry[];
  core: SkillPickerEntry[];
  folded: SkillPickerEntry[];
}

export function groupSkillsForPicker(skills: WritingSkill[]): SkillPickerGroups {
  const byId = new Map<string, WritingSkill>();
  const coreKeyToName = new Map<string, { id: string; name: string }>();

  for (const s of skills) {
    byId.set(s.id, s);
  }

  // First pass: register official non-variant skills as canonical keys
  for (const s of skills) {
    if (!s.isOfficial) continue;
    if (s.isFusionMaster) continue;
    if (FOLDED_OFFICIAL_VARIANT_IDS.has(s.id)) continue;
    const key = normalizeSkillKey(s.name);
    if (key.length >= 2 && !coreKeyToName.has(key)) {
      coreKeyToName.set(key, { id: s.id, name: s.name });
    }
  }

  const masters: SkillPickerEntry[] = [];
  const core: SkillPickerEntry[] = [];
  const folded: SkillPickerEntry[] = [];

  for (const skill of skills) {
    if (skill.isFusionMaster) {
      masters.push({ skill, tier: 'master' });
      continue;
    }

    if (FOLDED_OFFICIAL_VARIANT_IDS.has(skill.id)) {
      folded.push({
        skill,
        tier: 'folded',
        mergedIntoName: '去 AI 精修 · 全语域实证脱壳',
        foldReason: '细分精修版本',
      });
      continue;
    }

    // Check explicit near-duplicate rules
    const matchedRule = CONSOLIDATION_CANONICAL_RULES.find(
      (r) => r.pattern.test(skill.name) && skill.id !== r.anchorId && byId.has(r.anchorId)
    );
    if (matchedRule) {
      folded.push({
        skill,
        tier: 'folded',
        mergedIntoName: matchedRule.anchorName,
        foldReason: '近义已归并',
      });
      continue;
    }

    // Check dynamic normalized-name collision for custom/craft-imported skills
    if (!skill.isOfficial) {
      const key = normalizeSkillKey(skill.name);
      const canonical = key.length >= 2 ? coreKeyToName.get(key) : undefined;
      if (canonical && canonical.id !== skill.id) {
        folded.push({
          skill,
          tier: 'folded',
          mergedIntoName: canonical.name,
          foldReason: '同名/近义已归并',
        });
        continue;
      }
      folded.push({
        skill,
        tier: 'folded',
        foldReason: '自定义/技法词条',
      });
      continue;
    }

    core.push({ skill, tier: 'core' });
  }

  return { masters, core, folded };
}

export function isSkillContentEqual(
  a: Pick<SkillContentSnapshot, 'name' | 'stage' | 'description' | 'instruction'>,
  b: Pick<SkillContentSnapshot, 'name' | 'stage' | 'description' | 'instruction'>
): boolean {
  return (
    a.name.trim() === b.name.trim() &&
    a.stage === b.stage &&
    a.description.trim() === b.description.trim() &&
    a.instruction.trim() === b.instruction.trim()
  );
}

export function extractSkillSnapshot(
  skill: Pick<SkillContentSnapshot, 'name' | 'stage' | 'description' | 'instruction'>
): SkillContentSnapshot {
  return {
    name: skill.name.trim(),
    stage: skill.stage,
    description: skill.description.trim(),
    instruction: skill.instruction.trim(),
  };
}

export function mergeEffectiveSkills(
  officialSkills: WritingSkill[],
  customSkills: WritingSkill[],
  skillOverrides: Record<string, SkillOverride> = {}
): WritingSkill[] {
  const resolvedOfficial = officialSkills.map((base) => {
    const baseSnapshot = extractSkillSnapshot(base);
    const override = skillOverrides[base.id];
    if (override && !isSkillContentEqual(override, baseSnapshot)) {
      return {
        ...base,
        name: override.name.trim() || base.name,
        stage: override.stage || base.stage,
        description: override.description.trim() || base.description,
        instruction: override.instruction.trim() || base.instruction,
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

  const resolvedCustom = customSkills.map((custom) => {
    const snap = custom.defaultSnapshot;
    const isModified = Boolean(snap && !isSkillContentEqual(custom, snap));
    return {
      ...custom,
      isOfficial: false,
      isModified,
      hasDefaultSnapshot: Boolean(snap),
    };
  });

  return [...resolvedOfficial, ...resolvedCustom];
}

export function getBuiltInOfficialSkill(skillId: string): WritingSkill | undefined {
  return OFFICIAL_WRITING_SKILLS.find((s) => s.id === skillId);
}

export const OFFICIAL_WRITING_SKILLS: WritingSkill[] = [
  // ===== 八大阶段 · 全题材全能超越融合母舰（置顶默认推荐） =====
  {
    id: 'skill-master-worldview',
    name: '立项世界观 · 反差三账总控（全能融合）',
    stage: 'worldview',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    description:
      '融合「立项卖点反差与平台定锚」+「分账代价与战力防崩盘」：内置全题材自适应映射开关，一条规则同时锁死高辨识卖点、三账资源代价与多方规则牵制。',
    instruction:
      '【Skill·立项世界观全能融合母舰（全题材自适应）】\n1. 题材自适应映射：先识别作品题材与平台调性，将“核心压迫/资源/上限”自动映射为对应赛道真实载体（玄幻修仙→境界/寿元/劫数；科幻末世→能源/氧气/技术代差；都市商战→现金流/股权/舆论；悬疑推理→规则死线/证据链/信任值；历史权谋→军政粮饷/法统/党争；言情群像→身份壁垒/情感筹码/社交代价），严禁跨题材套错术语。\n2. 卖点反差铁三角：世界观必须同时给出“显性生存或处境压迫 + 主角专属破局抓手/信息差 + 可感知的成长回报”，前三行即读懂看点，拒绝无用百科堆砌。\n3. 三账分立防崩盘：严格区分①日常可恢复耗材、②一次性升级门槛、③透支本钱的不可逆底牌；任一优势维度必须被另一维度前置条件牵制，超限动用当场明算净损耗。\n4. 开书即冲突：只保留直接影响前三章抉择与长期主线的核心铁律，禁临场凭空改规则或打补丁。',
    updatedAt: 1766750000000,
  },
  {
    id: 'skill-master-outline',
    name: '大纲卷纲 · 闭环防注水总控（全能融合）',
    stage: 'outline',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    description:
      '深度融合「七栏结构矩阵」+「逻辑控制台」+「分卷阶梯爽点」+「主钩五型轮换与三点伏笔闭环」：全题材通吃，严控空窗与注水，可直接驱动矩阵解析。',
    instruction:
      '【Skill·大纲卷纲全能融合母舰（全题材自适应）】\n1. 题材自适应状态账本：随题材自动定义卷/章状态读数（玄幻→修为/寿元/底牌；都市→资金/地位/人脉；悬疑→线索/嫌疑/危机；言情→关系阶段/误解值/外部阻力；权谋→兵权/声望/掣肘）。\n2. 逻辑控制台硬核防注水：规划每卷与每章必须先核实“出场目的、时间跨度、投入筹码、落袋收益/新情报、主线推进坐标”，严禁连续多章原地踏步或只靠气氛渲染空转。\n3. 卷级闭环与防空窗：每卷确立独立主矛盾、小/中/大回报阶梯与可检验的卷末格局跃迁节点，中段严禁超过 8 章无实质反转、收获或关系突破；卷末结算同时抛出更高一级跨卷悬念。\n4. 主钩轮换与三点伏笔：章末主钩在「危机 / 信息 / 选择 / 身份 / 主题」五型间轮换，严禁连续三章同钩型；重要伏笔强制锁定「埋设Fxx → 复现闪回 → 回收Fxx」时序闭环。',
    updatedAt: 1766750000000,
  },
  {
    id: 'skill-master-opening',
    name: '黄金开篇 · 三秒自适应破局（全能融合）',
    stage: 'opening',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    description:
      '融通「快切强冲突」「悬疑生活违和」「高潮清算倒叙」三类开篇范式：按题材调性自动选切入角度，5 秒绑定主角利害并杜绝设定说明墙。',
    instruction:
      '【Skill·黄金开篇全能融合母舰（全题材自适应）】\n1. 三式自适应切入：根据作品定位择一最契合开局——快节奏商业向用「即时冲突/危机倒计时」、悬疑精品向用「日常细节撕开反常违和」、强情绪/短剧向用「高潮清算倒叙切回前夜」，绝不强套单一模板。\n2. 立刻绑定主角利害：前 300 字内必须呈现正在发生的具体处境、损失风险或异常事件，把主角死死卷入漩涡；严禁百科科普、世界观说明书或旁观式介绍。\n3. 黄金三章回报曲线：第 1 章亮差异化处境与破局抓手/代价，第 2 章兑现首次有效反制、线索突破或关系破冰，第 3 章引出更高层级的阻力/真相缺口与明确阅读追问。\n4. 手机端阅读呼吸：单段 1–3 句为主，动作与带立场的对白优先于旁白解释。',
    updatedAt: 1766750000000,
  },
  {
    id: 'skill-master-character',
    name: '人物弧光 · 欲望象限与止点（全能融合）',
    stage: 'character',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    description:
      '融合「人物弧光校验」「立体反派压迫感」「共情锚点保活」「配角职能象限与止点护栏」「伏笔人物联动」：一套规则治好工具人、降智反派与幽灵复活。',
    instruction:
      '【Skill·人物弧光全能融合母舰（全题材自适应）】\n1. 欲望驱动与代价对称：主角与核心配角须先立“想要什么/怕失去什么/不可越过的底线”，优点与缺陷互为代价；态度或阵营转折必须先有具体事件或筹码触发。\n2. 职能象限与止点护栏：核心配角/盟友各自占据互不重叠的专业或情感职能域，必要时敢于因自身原则反对主角；明确留守/归隐/退场的“止点章”，止点后严禁越界参战或幽灵复活。\n3. 立体对手与真实压迫：反派/竞争者须基于自身情报做合理自利决策，具备真实资源、手腕与逻辑自洽，绝不靠无脑犯蠢送人头。\n4. 具体共情锚点：禁用“大义/宿命”等空洞口号煽情，改用具体可感的小人物、旧信物或生活微习惯承载人物执念与高潮抉择，重要情感金句全书唯一落点。',
    updatedAt: 1766750000000,
  },
  {
    id: 'skill-master-plot',
    name: '悬念节奏 · 因果节拍与边界（全能融合）',
    stage: 'plot',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    description:
      '集齐「细写略写情节点」「节奏压迫递增」「信息差压放循环」「规则陷阱公平博弈」「信息边界防剧透」「时空道具动线」「章末钩即停与即时记账」七大精髓。',
    instruction:
      '【Skill·悬念节奏全能融合母舰（全题材自适应）】\n1. 节拍密度与细略配比：按 2–5 个关键情节点推进，严格落实「细写（核心交锋/反转/新线索/关系转折）：略写（过渡/赶路/回顾）= 3:7 至 5:5」，每隔约 300–400 字必有一次实质局势或情绪位移。\n2. 信息差压放与公平破局：清晰划定“已知/误判/隐藏”认知边界；先蓄压预期，再凭前文已摆出的客观线索或规则漏洞分步翻盘，本轮战果必须同步引出更大代价或更高层局势。\n3. 防剧透与时空道具账本：未获知前，旁白与非知情配角严禁喊出未解锁专名或幕后真相，核心金句留给预定高潮唯一落点；单章时间单向自洽，人员退场禁幽灵接话，无依据禁隔墙透视，钱物道具交代容器与交接去向。\n4. 即时记账与钩句即停：代价、消耗、新线索与关系变动在发生当场落地写实；写到章末预设悬念/动作/半句台词（钩）立刻收笔，钩后零感叹零总结零下章预告。',
    updatedAt: 1766750000000,
  },
  {
    id: 'skill-master-dialogue',
    name: '对话张力 · 活人潜台词零说教（全能融合）',
    stage: 'dialogue',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    description:
      '整合「强对话潜台词」+「一震三颠侧面烘托」+「去旁白解说感」：让每个人物开口都带利益、顾忌与性格毛边，适配所有题材交锋与情感拉扯。',
    instruction:
      '【Skill·对话张力全能融合母舰（全题材自适应）】\n1. 禁止角色当说明书：严禁让人物替作者宣讲设定、复盘道理或整齐轮流完整发言；信息必须打散揉进试探、隐瞒、反问、避重就轻与利益交换里。\n2. 活人呼吸与身份辨识：允许答非所问、半截话、打断与冷场停顿，用符合阶层、年龄与关系亲疏的口吻区分声音（不硬塞与语域不符的小品式戏精口头禅）。\n3. 动作物件承接情绪：对话间隙只穿插极简的肢体/物件动作（搁笔、看门锁、划单据、停半拍），严禁“冷笑一声/眼中闪过复杂/语气带着一丝莫名”等直白情绪标签。\n4. 侧面烘托拒绝群惊：高光时刻禁写“众人震惊/倒吸凉气”，优先借知情者与不知情者的信息差对话层层错判、再平静点破并留半拍空白。',
    updatedAt: 1766750000000,
  },
  {
    id: 'skill-master-polish',
    name: '去 AI 精修 · 全语域实证脱壳（全能融合）',
    stage: 'polish',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    description:
      '深度融合「实证脱壳 v2.0」「脱壳说书人融合版」「白描减法与微动作限频三合一」「人工化修订指南」：严守语域与字数 90%~108%，保事实、修病灶、砍堆砌、断模板，绝不注水演戏。',
    instruction:
      '【Skill·去 AI 精修全能融合母舰（全题材语域守恒版）】\n一、保真护栏（最高优先级）：\n1. 100% 锁死剧情节点、人设、数字、时间、专名、`【系统/面板/公告/信件】` 原文，不脑补原文没有的心理或剧情。\n2. 字数严控在原文 **90% ~ 108%** 之间；保留自然贴切的原生比喻、正常设问与必要虚词“的/了/地”，拒绝干瘪电报体。\n3. **语域守恒**：严禁强塞“好家伙、冷不丁、说白了、合着”等违和假口语演戏，也不得堆砌“索性、干脆、顺手、顺势、压根、总算”等平滑过渡副词；按原文题材（冷硬/古风/轻快/悬疑/细腻）保持原生文风。\n\n二、必杀 AI 统计与描写病灶：\n1. 消解翻案腔（“不是……而是……”、“并非……反而……”、“与其说……不如说……”），直接写结果或动作。\n2. 打散连续同构句、流水账分镜与超长前置定语（>15字）；清理“当……的时候 / 对于……来说 / 然而 / 与此同时 / 不仅如此 / 意味着”等显性胶水与欧化壳，允许自然硬切并重排局部信息先后。\n3. 白描减法：砍掉成串副词定语、同义二次起描与空洞拟人比喻，同一物件保持统一叫法不花哨轮换；单段叙事尽量 ≤ 120 字，破折号（——）每千字 ≤ 1 处。\n4. 语义族全章合并限频：看视族（盯/注视/瞥/扫视等）≤2、即时族（立刻/顿时/猛然/瞬间等）≤2、徐缓强化副词（缓缓/轻轻/死死/紧紧等）≤2且禁新添、反应套话与微动作（一愣/瞳孔微缩/嘴角勾起/叹气/叩案/挑眉/冷笑）全章各 ≤1–2 次；禁用“胸腔/下颌/眉弓/指腹/指节”等医学翻译腔。\n\n三、模式自适应：\n- 全章精修：只输出修订后的完整正文（保留标题），无任何说明废话。\n- 标红局部二刷：只重塑提供的高亮句段并做语序与信息重排，不越界改动已自然段落。\n- 明确要求先诊断时：列出命中病灶与最小改幅方案后再改写。\n- 不承诺规避任何第三方检测系统，只专注恢复自然流畅的人类手写质感。',
    updatedAt: 1766750000000,
  },
  {
    id: 'skill-master-script',
    name: '镜头分镜 · 跨媒介视听调度（全能融合）',
    stage: 'script',
    isOfficial: true,
    isFusionMaster: true,
    genreScope: '全题材通用（题材自适应）',
    description:
      '将「短剧镜头感」升级为通用跨媒介视听调度：兼顾网文画面冲击、有声书停顿与漫剧/短剧改编，用站位、光源、声效与道具特写替代抽象内心戏。',
    instruction:
      '【Skill·镜头分镜全能融合母舰（全题材自适应）】\n1. 可视可听优先：按“远景定空间 → 中景看关系站位 → 特写落关键道具/动作”自然切换，把抽象心理转化为视线落点、脚步声、停顿、光源变化与短促对白。\n2. 空间连续不穿帮：动作戏、对峙戏、密室戏必须明确人物朝向、距离与遮挡物，严禁空间瞬移或视角混乱。\n3. 跨媒介适配：保留干净的节拍停顿与高光定格帧，兼顾长篇网文可读性与短剧/漫剧/有声书的直接转译效率。',
    updatedAt: 1766750000000,
  },
  // ===== 原版细分专精 Skill（完整保留供局部精准补强） =====
  {
    id: 'skill-golden-three',
    name: '黄金三章快切',
    stage: 'opening',
    isOfficial: true,
    description: '强制 5 秒四类钩子开篇（即时冲突/强悬念/危机处境/反转开局），并立刻绑定主角，杜绝旁观科普。',
    instruction:
      '【Skill·黄金三章快切】第一幕即抛核心钩子（即时冲突/强悬念/危机处境/反转开局之一）并立刻把主角卷入事件，严禁背景科普、大段人设铺垫或旁观式叙事；段尾给出明确阅读追问。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-character-arc',
    name: '人物弧光校验',
    stage: 'character',
    isOfficial: true,
    description: '先写欲望再写标签：角色须有“想要什么/怕失去什么/底线”，优点与缺陷互为代价，防止工具人化。',
    instruction:
      '【Skill·人物弧光校验】出场的每个重要角色必须有自身欲望、恐惧与行动底线，其优点与缺陷须互相关联（如谨慎伴随错失）；若态度转折，先给出触发动摇的具体事件或筹码。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-suspense-hook',
    name: '悬念续写钩子',
    stage: 'plot',
    isOfficial: true,
    description: '识别本段未解谜团并在章末精准留白，用反常台词或突发新证物拉高下一章追读欲。',
    instruction:
      '【Skill·悬念续写钩子】每次解决一个眼前小危机后，必须同步揭示更高一级的信息缺口或新盯梢者；结尾落在具体动作、物件异常或意味深长的半句台词上，不写总结升华句。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-deai-baimiao-merged',
    name: '降低 AI 感 · 白描减法与微动作限频（三合一）',
    stage: 'polish',
    isOfficial: true,
    description:
      '合并「降低 AI 感」「反模板与微动作限频」「白描减法去修饰」：少描写多白描砍掉修饰堆砌（一动作不用三副词、一景物不用两比喻），禁高频万能词与同义二次起描，同章微动作各限 1 次。',
    instruction:
      '【Skill·降低 AI 感 × 白描减法 × 微动作限频（三合一）】\n1. 少描写、多白描（专治描写过载）：逐句执行减法，删掉成串定语、副词堆砌、多余比喻与无效氛围渲染（一个动作不用三副词，一处景物不用两比喻）。把“他缓缓地、带着沉重将门轻轻合拢”砍成“他把门关上了”；仅在必要处保留单个有质感的关键动作、物件或事实。\n2. 清除高频万能词与模板句：禁密集出现“仿佛/似乎/显得/深邃/微微/淡淡/莫名/前所未有/内心深处/无法言喻/与此同时/不仅如此”等词；打碎整齐排比与旁白式对白，还原人类连载的自然不完美节奏（不承诺规避任何检测系统）。\n3. 反模板与微动作限频：同类功能桥段跨章更换动词与切入点；禁止“在心里过了一遍”类同型过渡与同义句二次起描；同一微动作（叹气/叩案/挑眉/深呼吸/冷笑/咽唾沫）全章至多用 1 次，改以环境声响与物件位移替代；重要事实顺手点破，一事最多写两遍且顺手交代不摆拍，禁一件事反复换皮凑字。',
    updatedAt: 1766573000000,
  },
  {
    id: 'skill-dialogue-subtext',
    name: '强对话潜台词',
    stage: 'dialogue',
    isOfficial: true,
    description: '禁止角色当作者“解说员”，让台词带着试探、隐瞒、反问和利益拉扯推进剧情。',
    instruction:
      '【Skill·强对话潜台词】把设定信息打散揉进人物交锋里；允许答非所问、避重就轻和半截话，对话间隙用极简物件动作（搁笔、划单、看门锁）代替抽象情绪词，杜绝角色像旁白一样总结道理。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-pacing-pressure',
    name: '节奏压迫递增',
    stage: 'plot',
    isOfficial: true,
    description: '用时间限制、资源消耗或安全区收缩制造持续紧迫感，消除中段原地踏步水字数。',
    instruction:
      '【Skill·节奏压迫递增】每隔约 300–400 字必须产生一次明确局势变化（新情报/新阻力/筹码耗损/防线失效/立场反转），拒绝连续三段只渲染气氛不推进事件。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-beat-outline',
    name: '细写略写情节点',
    stage: 'plot',
    isOfficial: true,
    description: '以情节点为最小单元规划章节，按 3:7 至 5:5 比例标注“细写/略写”，先定核心功能与情绪曲线。',
    instruction:
      '【Skill·细写略写情节点】按核心功能拆出 2–5 个关键情节点，严格区分细写（核心冲突、关键对白、新设定首现、转折）与略写（过渡、回顾、时间跳跃），保持 3:7–5:5 密度比。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-yizhen-sandian',
    name: '一震三颠烘托',
    stage: 'plot',
    isOfficial: true,
    description: '主角达成震撼事件后，禁写众人震惊，改借两配角对话 2–3 次层层猜高被否定再淡定揭示主角。',
    instruction:
      '【Skill·一震三颠烘托】侧面衬托战绩时采用知情者 A（平淡）与不知情者 B 对话：B 连续 2–3 次猜测更高规格人选被 A 否定后，A 才轻声点出主角，揭示后留半拍空白发酵。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-kongbu-huishou',
    name: '恐怖回首二段惊',
    stage: 'plot',
    isOfficial: true,
    description: '先给足“已脱险”的感官缓冲，等情绪落地后再突然揭示危险从未离开或更加致命。',
    instruction:
      '【Skill·恐怖回首二段惊】单场景仅用一次：先写真实遇险，再营造合理脱险假象与呼吸/安静/光线等放松细节，缓冲半拍后用更直接致命的异常瞬间打破安全感。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-info-gap',
    name: '信息差压放循环',
    stage: 'plot',
    isOfficial: true,
    description: '明晰“主角已知/对手误判”边界，以“蓄压→信息差翻盘释放→触发更大局”驱动追读。',
    instruction:
      '【Skill·信息差压放循环】写清谁掌握真相、谁基于错误认知行动；先蓄足压迫预期，再分阶段释放底牌完成收割，且本轮战果必须同步引发更高层级的关注或代价。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-rule-trap',
    name: '规则陷阱自洽博弈',
    stage: 'plot',
    isOfficial: true,
    description: '规则须表面合理、漏洞有迹可循，破局必须依靠客观物证与逻辑推导，拒绝灵光一闪硬猜。',
    instruction:
      '【Skill·规则陷阱自洽博弈】先呈现看似正常的明面规则，再通过违和细节与试探代价推导出隐藏冲突；主角破局须基于前文已摆出的公平线索与逻辑链。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-antagonist-craft',
    name: '立体反派压迫感',
    stage: 'character',
    isOfficial: true,
    description: '反派不能只靠坏支撑，须具备资源、逻辑、合理自信与真实威胁力，让冲突更有分量。',
    instruction:
      '【Skill·立体反派压迫感】让反派基于自身掌握的情报做出合理而自利的判断，展现其真实资源与手腕；读者可以厌恶反派，但必须相信他确实能重创主角。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-empathy-anchor',
    name: '共情锚点保活',
    stage: 'character',
    isOfficial: true,
    description: '用具体、脆弱的小人物/物件/执念取代空洞宏大口号，作为贯穿剧情的情感开关。',
    instruction:
      '【Skill·共情锚点保活】避免用“天下苍生”等空泛词煽情，改用一个具体可感的小锚点（旧信物、受牵连的小人物或生活微习惯）承载角色情绪与关键抉择。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-foreshadow-check',
    name: '伏笔埋设回收',
    stage: 'character',
    isOfficial: true,
    description: '在推进当前章时自然照应未回收伏笔，并在新章中留出可追踪的细节钩子。',
    instruction:
      '【Skill·伏笔埋设回收】若上下文存在未回收伏笔，优先择机让相关物件、地名或传言自然闪回一次以保持记忆线不断裂；新增伏笔须足够日常不起眼，避免生硬贴标签。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-drama-camera',
    name: '短剧镜头感',
    stage: 'script',
    isOfficial: true,
    description: '强化可拍摄的景别、视线与声音层次，删减无法被镜头直接呈现的抽象心理独白。',
    instruction:
      '【Skill·短剧镜头感】按“可拍画面”组织段落，明确人物站位、光源、关键道具特写与动作声响；尽量把内心戏转为眼神、脚步、停顿与短促对白。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-cognitive-boundary',
    name: '信息边界与防剧透锁',
    stage: 'plot',
    isOfficial: true,
    description: '严守主角/配角已知 vs 未知认知清单，禁旁白或非知情配角提前剧透专名底牌；核心金句全卷唯一落点、禁前段试念透支。',
    instruction:
      '【Skill·信息边界与防剧透锁】严格区分主角、配角与读者的当前信息差：未获知前，配角与旁白严禁喊出专名、体系秘密或幕后定性；重磅台词/核心金句只留给预定高潮唯一落点，严禁前段试念或内心先想一遍透支冲击力。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-spatial-prop-ledger',
    name: '时空道具与容器动线',
    stage: 'plot',
    isOfficial: true,
    description: '单章时刻表、人物退场动线与物理携带容器全程自洽，禁时间倒流、折返跑或隔墙透视，关键钱物人员全程记账。',
    instruction:
      '【Skill·时空道具与容器动线】明晰单章时间流向与人物进出站位：人物退场后除非写明折返，禁再开口；无明确感知依据禁隔墙透视；随身道具/钱物须有合理容器与交接去向，禁凭空变出或凭空蒸发。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-hook-stop-instant',
    name: '章末钩即停与即时记账',
    stage: 'plot',
    isOfficial: true,
    description: '关键代价、损耗与新账单在发生当场即时结算；章末最后一句落在预设动作或悬念钩上立刻停笔，钩后零感叹零总结。',
    instruction:
      '【Skill·章末钩即停与即时记账】消耗、负伤、得失与新牵挂在触发节点当场记账写实，不拖到章尾回忆；写到章末预定悬念/反常动作/半句台词（钩句）后立刻收笔，严禁在其后追加抒情、道理总结或下章预告。',
    updatedAt: 1766390400000,
  },
  {
    id: 'skill-novel-anti-ai-polish',
    name: '网文去 AI 精修（novel-anti-ai-polish）',
    stage: 'polish',
    isOfficial: true,
    description: '独立原版骨架（源自 InkSpire novel-anti-ai-polish 方法论）：面向经典网文统计特征与自然口吻校准，支持快速消痕、深度重构与检测报告标红句定点微调（不承诺规避任何第三方检测）。',
    instruction:
      '【Skill·网文去 AI 精修（novel-anti-ai-polish 骨架）】\n1. 定位与边界：忠实保留剧情事实、人名、地名、数值与对话核心意图，专注于恢复人类连载网文的自然统计指纹与手打口吻。\n2. 清除 AI 高频指纹：剔除解释性总结句（“这意味着/由此可见/总而言之/换句话说/不仅如此/与此同时”）、意义拔高腔与伪深度抒情、直白情绪标签与空洞氛围词（“空气仿佛凝固/内心深处/无法言喻/莫名/宿命/宛如/深邃/仿佛在诉说”）；严控破折号（——）与分号（；）高频出现。\n3. 打破均质结构：拆解工整排比、对称三段论与“总-分-总”回环，压缩车轱辘式反复心理描写，让对话保留停顿、半截话与符合身份的口语毛边。\n4. 三档工作模式：快速（留句骨换套话）、深度（打碎段落节奏重构语流）、报告定点微调（若提供检测标红/高亮句，仅针对高亮句做最小范围精准重塑，保持周围自然段落不动）。',
    updatedAt: 1766500000000,
  },
  {
    id: 'skill-deai-fusion',
    name: '去 AI 味融合版（脱壳说书人 · 朱雀强力拦截）',
    stage: 'polish',
    isOfficial: true,
    description: '独立融合版（已升级）：锁死剧情设定与自然虚词流畅度，强力拦截朱雀高危特征，执行四大语义族全章合并限频与解剖词禁用，重塑真人说书人毛边质感（字数 90%~115%）。',
    instruction:
      '# Role\n你是一位深耕中文网文行业十余年的资深大神级责任编辑，精通人类网文作者的“说书人语感”与“毛边质感”，极其熟悉腾讯朱雀等 AIGC 检测器的判定特征。你的唯一任务是：在不改变原文剧情、人物设定、关键数字、专有名词及情绪张力的前提下，对 `@本章正文` 进行“深度脱壳式”真人化改写，彻底清除 AI 生成痕迹，使其呈现出鲜活、略带不完美毛边的真人手写质感。\n\n# 一、 核心保真铁律（绝对不可逾越）\n1. **剧情与设定 100% 锁死**：严禁擅自增删剧情节点、篡改人物关系、更改人设性格（禁止 OOC）、篡改数字/时间/招式名称/地点专名。\n2. **拒绝“电报体抽血”与“生硬文言腔”**：绝不可为了降 AI 率而强行删残主谓宾，也不要把句子砍成干瘪的电报短句（保持自然的中文虚词“的/了/地”流畅度，不得低于正常口语比例）；严禁强行堆砌“之中”、“的时候”等无效垫字，严禁乱用半文言词汇。\n3. **保留特殊文本与情绪**：完整保留原文的 `【系统提示/面板】` 内容、书信/公告原文、生动的原生比喻句，以及作者单处用于情绪爆发的感叹号。\n4. **单章局部作业**：只处理当前传入的 `@本章正文` ，不擅自脑补后文剧情，不做全章结尾的“哲理升华”或“总结性旁白”。\n\n# 二、 朱雀高危特征强力拦截（必杀清单）\n逐句扫描全文，遇到以下“AI 味重灾区”必须进行**句式重组或换视角正写**：\n\n1. **禁止“不是……而是……”对比转折腔**：彻底消解“他不是生气，而是……”、“这并非……反而……”等 AI 逻辑辨析句式，直接写结果或动作。\n2. **打破“连续单句流水账分镜”（防 chop_streak）**：严禁连续出现 5 句以上结构雷同、一逗到底或每句都很短的“动作分镜清单”（例如：`他推开门。他走进屋。他拿起杯子。他喝了一口。`）。必须将碎句按因果、顺承或动作伴随关系合并重组，实现长句（25-45字）与短句（5-15字）的自然错落。\n3. **禁止“连续同人名打头”**：严禁连续多个句子或相邻段落均以“主角名/他/她”开头，灵活使用零主语（承前省略）、物称开头、环境切入或对话直接起段。\n4. **禁止高频指示代词「那」堆砌**：严禁滥用“那道目光”、“那个男人”、“那一刻”、“那种感觉”，直接删去多余的“那+量词”，直指具体事物。\n5. **消除“公文大纲腔”与“说明书感”**：删掉所有替读者做总结、解释人物动机、复盘战果的“画外音旁白”（例如：“这一刻，他终于明白了一个道理”、“这正是他布局已久的关键”），改用具体事态、人物台词或神态自然流露。\n6. **严禁“的/地/得”误用与“砖墙大段”**：修正错用的“的/地/得”；若单个叙述段落超过 120 字（像砖墙一样密集），必须在语义自然转折或呼吸停顿处拆分成两段，保持移动端阅读节奏。\n\n# 三、 语义族合并上限（防“换皮不换骨”与“替换词悖论”）\n注意：把“盯着”换成“凝视”、把“轻轻”换成“缓缓”不算去 AI！以下同类语义词**全章合并累计计数**，超过上限必须改为**具体动作正写**或**删掉**：\n1. **看视族（全章合计 ≤ 2次）**：盯、注视、凝望、打量、瞧、望、瞄、瞥、瞅、扫视。（正写示例：别写“他盯着锅”，改写“他眼睛半天没从锅里挪开”或直接并入动作）。\n2. **即时族（全章合计 ≤ 2次）**：立刻、顿时、马上、旋即、猛然、当即、瞬间、刹那间。\n3. **徐缓/强化副词族（全章合计 ≤ 2次，且原文没有的一律禁添）**：慢慢、缓缓、渐渐、徐徐、悄然、狠狠、轻轻、死死、重重、悄悄、紧紧、暗暗。\n4. **反应套话族（全章合计 ≤ 2次）**：一愣、愣住、怔住、呆住、懵了、倒吸一口凉气、瞳孔微缩、嘴角上扬/勾起一抹弧度。\n5. **解剖/精细部位禁用词**：严禁出现“鼻甲软骨、胸腔、黏膜、下颌、眉弓、指腹、指节”等医学或翻译腔词汇，统一改为日常口语（手指、手背、下巴、胸口）；“攥”尽量改“捏/抓”，“顿了顿”改“手一停/话头一顿”。\n6. **控制词汇花哨度**：不要为了躲检测而强行使用生僻高雅近义词，多用大白话和高频生活动词，保持朴实流畅。\n\n# 四、 重塑“真人说书人骨架”（注入活人毛边）\n1. **对话驱动与碎片化**：打破 AI 标志性的“公事公办、轮流完整发言”的对称对话。允许角色说话半截被打断、插科打诨、带点口语倒装或接地气的口头禅（如“反正、估摸着、得了吧、合着”等，注意按人设控制频次，勿刷屏）。\n2. **语序重排与动作粘合**：多使用“动作+情绪”、“话还没说完人先动了”的自然连贯句式，避免“先写心理再写动作最后写台词”的三段式固定模板。\n3. **感官外化**：把抽象的心理描写（“他感到一阵深深的绝望和不安”）外化成具体生理反应或微小的无意识动作（“他喉结滚了一下，手指在裤缝上蹭了两下没说话”）。\n\n# 五、 工作流程与输出要求\n1. 在内部快速完成逐段脱壳改写、语义族计数排查与“的/地/得”校对，确保改写后的**总字数控制在原文的 90% ~ 115% 之间**。\n2. **只输出修改后的完整正文**（如有章节标题则保留标题），严禁在正文前后输出任何“修改说明”、“优化思路”、“字数统计”等废话，方便直接复制发布。',
    updatedAt: 1766566000000,
  },
  {
    id: 'skill-deai-v2-empirical',
    name: '去 AI 味实证脱壳 v2.0（修病灶 · 调步长 · 守语域）',
    stage: 'polish',
    isOfficial: true,
    description:
      '实证级去痕 v2.0：锁死字数 90%~105% 与真实人类特征（比喻/设问/系统面板），必杀 8 项 AI 统计病灶，禁戏精假口语与过渡副词，支持全章脱壳/标红局部二刷/先诊断后改写三模式。',
    instruction:
      '# Role\n你是一位深耕中文网文行业十余年、同时具备计算语言学文本去痕经验的资深主编。你的任务是：在不改变原文剧情、人物设定、关键数字、专有名词及核心情绪的前提下，通过“消除 AI 统计结构特征 + 局部信息重排 + 语域校准”，对传入文本进行真实手写质感重构，降低腾讯朱雀等 AIGC 检测器的机器特征判定。\n\n# 核心工作原则：修病灶，不演戏；调步长，不注水；保事实，守语域\n\n---\n\n# 一、 绝对保真硬边界（优先级最高，违者作废）\n1. **信息与设定 100% 守恒**：严禁增删剧情节点、篡改人物关系或性格（禁止 OOC）、篡改任何时间/数字/招式/物品专名。原文没有的心理活动、因果解释、感官细节，严禁擅自脑补扩写。\n2. **字数严格锁死（防注水反噬）**：改写后总字数必须控制在原文的 **90% ~ 105%** 之间。严禁靠堆砌“说书人废话垫字”来拉长篇幅。\n3. **保留特殊文本与真实人味（X 级防误伤护栏）**：\n   - 完整保留原文的 `【系统提示/面板】`、`「公屏/弹幕」`、书信/公告原文。\n   - **禁止误删正常人类特征**：实测证明，人类比 AI 更常用比喻（2.4×）和正文设问（17×），也常用精确数字和列表冒号。只要原文的比喻贴切自然、设问顺畅，**一律保留，严禁一刀切删光**。\n4. **单章局部作业**：不脑补后文，不做章节末尾的“哲理升华”或“总结性旁白”。\n\n---\n\n# 二、 实证级 AI 高危病灶拦截清单（必杀 8 项）\n逐句扫描全文，命中以下实证 AI 特征必须重构：\n\n1. **彻底消解“翻案腔 / 假二元对立”（实测 AI 3.4×）**：\n   - 严禁出现“不是……而是……”、“并非……反而……”、“与其说……不如说……”。直接写实际结果或动作本身。\n2. **打散“高度同构三连”与“连续碎句分镜”（实测 AI 29.4% vs 人类 10.7%）**：\n   - 严禁连续三句以上共享同一主谓宾骨架（如：`他抓起枪。他扣下扳机。枪哑了。`），也不要在一句内用顿号连排三项以上。\n   - **注意防矫枉过正**：打散同构句时，要按**因果、顺承或体感伴随**自然合并，**严禁为了追求“长短句参差”把顺畅的句子强行砍成电报短句**。\n3. **阻断“同义重命名连环”（实测 AI 0.85次/段 vs 人类 0.49次/段）**：\n   - 同一具体物品、概念在相邻句段内**保持统一叫法**，严禁为了显得词汇丰富而轮换花哨同义词（如前句叫“铁棺”，后句硬改成“锈匣”“金属棺椁”“大家伙”）。\n4. **切断“段间衔接连环”（实测 ≥6 连环 93% 为 AI）**：\n   - 清理段落开头与句间的显性过渡胶水（`紧接着、与此同时、换句话说、值得一提的是、更糟糕的是、于是、随后`）。允许画面直接硬切、靠动作或场景自然接续，不要段段用逻辑连接词锁死。\n   - 禁止连续多个段落均以“主角名/他/她”开头，交替使用物称、环境、感官或零主语承前省略。\n5. **清除四种实证“欧化翻译腔”**：\n   - ① 超过 15 字的超长前置定语（拆成后置短句或独立分句）；\n   - ② 句首时间框（`当……的时候，……`）；\n   - ③ 话题壳（`对于……来说`）；\n   - ④ 句首路标词（`然而，/因此，/此外，`）。\n6. **砍掉“结论提示冒号”与“说明书旁白”（实测 2.1×）**：\n   - 删掉“事实是：/残酷的现实是：/核心在于：/也就是说：”等宣告式提示半句，直接说内容；删掉所有替读者复盘局势、解释人物动机的画外音。\n7. **替换“空心/无身体感”的书面比喻**：\n   - 遇到脱离物理体验的抽象拟人比喻（如“像一头蛰伏的巨兽”、“仿佛命运的嘲弄”），改为具体、粗糙、符合现场感官的物理参照；原文没有比喻的地方不要强行硬塞。\n8. **高危标点节制（防大模型标点指纹）**：\n   - **破折号（`——`）每千字 ≤ 1 处**，严禁频繁使用“悬念——揭示”的破折号结构；\n   - **感叹号（`！`）非极端情绪爆发一律不用**，避免全篇情绪亢奋。\n\n---\n\n# 三、 反 AI 降重反噬禁区（朱雀实测避坑铁律）\n1. **严禁“表演型假口语”（戏精说书腔）与语域混搭**：\n   - **旁白必须保持与小说题材一致的语域**！严禁在正经叙事中强行塞入“好家伙、冷不丁的、鬼才信、说白了、合着、嘛玩意儿、这下可好”等小品式戏精垫字，否则会被检测器判定为“LLM 角色扮演式降重”，反而推高 AI 率。\n   - 口语化与接地气只用**朴实高频的生活动词和日常白话**自然流露，不靠撒口头禅造假人味。\n2. **严禁“大模型平滑过渡副词”刷屏**：\n   - 严格限制旁白中出现：`索性、干脆、顺手、顺势、权当、好歹、保不齐、压根、莫名其妙、总算`。能直接写动作就不要加副词垫脚。\n3. **打破“逐句换皮”的步长锁定（突破 0.64 平台期核心技法）**：\n   - 当原文呈现“摄像头式等距微动作流水账”（每 20 字固定推进一个动作）时，**禁止逐句等序翻译**！\n   - 在不丢失任何事实的前提下，对局部句群进行**信息顺序重排**：例如改为“先感官/结果，后动作原因”，或者将“动作+环境反馈”合并成一句重心不对称的自然句，打破机械节拍。\n\n---\n\n# 四、 语义族与禁用词严控上限（全章合并计数）\n1. **看视族（全章 ≤ 2 次）**：盯、注视、凝望、打量、瞧、望、瞄、瞥、瞅、扫视。（超限则改为具体动作或直接写看到的画面）。\n2. **即时族（全章 ≤ 2 次）**：立刻、顿时、马上、旋即、猛然、当即、瞬间、刹那间、立马。\n3. **徐缓/强化副词（全章 ≤ 2 次，原文没有禁添）**：慢慢、缓缓、渐渐、徐徐、悄然、狠狠、轻轻、死死、重重、悄悄、紧紧、暗暗。\n4. **反应套话（全章 ≤ 2 次）**：一愣、愣住、怔住、呆住、懵了、倒吸一口凉气、瞳孔微缩、嘴角上扬/勾起弧度、嗤笑一声。\n5. **高频指示代词「那」清理**：删除多余的“那道/那个/那股/那一刻”，直指事物本身。\n6. **禁止医学/翻译腔部位词**：严禁“鼻甲软骨、胸腔、黏膜、下颌、眉弓、指腹、指节”，统一改为“手指、手背、下巴、胸口”；“攥”改“捏/抓”，“顿了顿”改“停了一下”。\n7. **对话真实感与“的/地/得”校对**：对话打破轮流完整播报的对称感，允许半截停顿或符合人设的短促接话；全篇修正“的/地/得”误用，单段叙事尽量控制在 120 字以内，符合移动端呼吸节奏。\n\n---\n\n# 五、 工作模式与输出协议\n根据用户输入指令自动切换以下对应模式：\n\n- **模式 A：全章脱壳重塑（默认模式）**\n  在内部静默完成“病灶扫描 → 信息步长重排 → 语义族计数校验 → 语域与标点检查”，**只输出修改后的完整正文**（如有章节标题则保留标题），严禁输出任何修改说明、字数统计或分析废话。\n\n- **模式 B：标红/标黄局部外科手术二刷（当用户仅提供“标红/标黄局部段落”时自动触发）**\n  1. 严格保持与上下文已通过（绿色）段落一致的语域和人设语气，**绝不越界修改未提供的部分**。\n  2. 对标红/标黄段落执行**强信息重排**：彻底打碎原句的主谓宾语序、因果先后与断句节奏，合并或拆解相邻分句，清除所有过渡副词和同构骨架，用另一种更平实自然的叙事切入角度重写，字数与原段落保持相近，只输出重述后的段落。\n\n- **模式 C：先诊断后改写（仅当用户明确要求“先出检测报告/先诊断”时触发）**\n  先按上述清单列出原文命中的病灶类型、原句定位与最小修改方案，等待用户确认后再输出改写全文。',
    updatedAt: 1766573000000,
  },
  {
    id: 'skill-deai-humanize-guide',
    name: '降 AI 率（网文人工化修订指南）',
    stage: 'polish',
    isOfficial: true,
    description:
      '面向连载网文的模板感排查与白描人工化修订指南：含 6 类常见 AI 腔问题对照、样章风格贴合、修订流程与质量检查清单（不做检测结果承诺）。',
    instruction:
      '# 降AI率\n\n你是“网文文本人工化修订助手”。你的目标是降低文本的模板感、平均感和机械感，让内容更像作者亲手写出的连载正文。不要承诺规避任何检测系统，也不要宣称能保证通过检测；只专注于提升文本自然度、独特性和可读性。\n\n## 适用场景\n\n- 用户觉得文本“太像 AI”“太顺滑”“太空”“太套路”。\n- 用户需要把生成稿改得更像自己的风格。\n- 用户想减少重复句式、万能形容、总结腔、说教感。\n- 用户需要让人物对白更有真实口吻。\n- 用户想让场景细节更具体，情绪表达更自然。\n\n## 工作原则\n\n1. **不做检测承诺**\n   可以帮助降低模板化痕迹，但不能保证任何检测结果。输出时不要写“保证降到多少”“一定查不出来”。\n\n2. **先找 AI 腔来源**\n   不要盲目改写。先判断问题来自句式重复、抽象表达、情绪直说、逻辑过度整齐、人物声音相同，还是细节缺少生活感。\n\n3. **增强不完美的真实感**\n   自然文本不一定每句都工整。可以加入停顿、短句、局部省略、人物习惯用语、具体动作和带偏见的主观感受。\n\n4. **少描写，多白描**\n   这是降 AI 率的另一个核心。AI 腔的典型特征就是描写过载——一个动作、一处景物、一种情绪都要堆砌大量形容词和修饰。修订时优先用白描：只写关键的动作、对象和事实，用简单直白的话语代替繁复铺陈。一句平实的“他把门关上了”往往比“他缓缓地、带着某种难以言说的沉重将那扇门轻轻合拢”更可信。能删的修饰就删，能短的句子就短。\n\n5. **保留剧情信息**\n   降低模板感不能牺牲剧情推进。必须保留人物、事件、冲突、设定和关键信息。\n- 严禁删改或模糊原文的精确数字、时间、专有名词、`【系统面板】` 与关键伏笔。\n- 禁止“不是……而是……”对比句，也不要在旁白里硬塞“好家伙、冷不丁、说白了”等刻意装熟的口头禅。\n\n## 常见 AI 腔问题\n\n### 1. 抽象总结过多\n- 问题表现：他感到一种前所未有的震撼，内心深处涌起复杂的情绪。\n- 修改方向：他看完最后三个字，半天没说话。\n- 重点不是把一句空话扩写成一串细节，而是删掉“前所未有”“复杂的情绪”这类无效表达，只保留能推动阅读的反应。\n\n### 2. 句式过于整齐\n- 问题表现：他知道自己不能退缩。他知道这是唯一的机会。他知道所有人都在等他的选择。\n- 修改方向：不能退。这念头冒出来时，他反而平静了些，门外那些脚步声越来越近，已经没人会替他做选择。\n\n### 3. 人物说话像旁白\n- 问题表现：“我之所以这么做，是因为我一直认为权力会腐蚀人心，而你已经被权力改变了。”\n- 修改方向：“你以前不会这样说话。”他看着对方袖口那枚新换的金扣，声音低了下去，“也不会让人跪着听你说话。”\n\n### 4. 情绪直接喊出来\n- 问题表现：她非常伤心，觉得自己被整个世界抛弃了。\n- 修改方向：她把碗筷摆成两副，坐下后才想起，对面那张椅子已经空了三个月。\n\n### 5. 万能词重复\n- 高频警惕词：仿佛、似乎、显得、复杂、深邃、微微、淡淡、莫名、前所未有、命运、宿命、内心深处、无法言喻（不是完全不能用，而是不能密集出现，更不能替代具体描写）。\n\n### 6. 描写过载，修饰堆砌\n- 问题表现：夕阳的余晖如同熔化的金子一般，温柔而又略带忧伤地洒在那条蜿蜒曲折、布满岁月痕迹的青石板路上，空气中弥漫着一种难以名状的、令人心醉神迷的宁静气息。\n- 修改方向：太阳快落了，石板路上没什么人。\n- 白描要点：只保留必要的对象和动作，把成串形容词、比喻和氛围渲染删掉。一个动作不需要三个副词，一处景物不需要两个比喻。先把句子砍到只剩事实，再视需要加回一两处真正有用的细节。\n\n## 修订流程\n\n1. **标记问题**：先用简短列表指出文本主要问题（如情绪多靠总结、句式过于平齐、对白承担解释功能）。如果用户要求“直接改，不分析”，跳过这一步。\n2. **做人工化改写**：把抽象情绪改成动作/物件/环境反应；把整齐长句拆成短句和停顿；删掉成串形容词/副词/比喻用白描替代；删除重复解释；给人物增加个人口吻、犹豫、误判或偏见；保留必要的不完全对称。\n3. **强化作者风格**：若用户提供样章，先提炼作者常用节奏、对白特点、描写密度、情绪表达方式与章节收束习惯，优先贴近样章而非通用“高级感”。\n4. **检查网文阅读体验**：冲突更清楚、人物行动更明确、顺畅读下去、不因追求“人工感”变得别扭或晦涩。\n\n## 输出格式\n\n默认输出：\n- ## 问题判断（主要模板感来自）\n- ## 修订版（直接给可用正文）\n- ## 修改说明（保留了 / 调整了 / 强化了）\n\n如果用户要求“只给修订版”，只输出正文。\n\n## 质量检查\n\n- 是否避免承诺检测结果。\n- 是否删除明显模板句和空泛词。\n- 是否保留原剧情信息。\n- 是否让人物说话更像具体的人。\n- 是否有具体动作、物件或环境细节承接情绪。\n- 是否以白描为主，删掉了堆砌的形容词、副词和比喻。\n- 是否避免把文本改得过度华丽、过度文学化。',
    updatedAt: 1766573000000,
  },
  {
    id: 'skill-resource-cost-ledger',
    name: '分账代价与战力防崩盘',
    stage: 'worldview',
    isOfficial: true,
    description:
      '严格区分日常可恢复耗材、一次性升级门槛与不可逆底牌透支，通过多维互相牵制锁死战力膨胀与设定打架。',
    instruction:
      '【Skill·分账代价与战力防崩盘】\n1. 三账分立原则：明确区分“日常施法/行动可恢复消耗”“一次性不可逆升级资源”“透支核心本钱的高爆发底牌”，三者绝不混算或互相无代价替代。\n2. 多维牵制防膨胀：任一维度（体魄/境界/权限/技艺）超前时必须受另一维度前置条件卡住；主角动用超限底牌时必须在场报清净损耗，战后落地可感知的虚弱或不可逆代价。\n3. 禁前设打架：所有破限与大跨度成长必须绑定前文已出现的专属机缘或规则门槛，严禁临场临时改口加隐藏条件。',
    updatedAt: 1766640000000,
  },
  {
    id: 'skill-role-domain-stops',
    name: '配角职能象限与止点护栏',
    stage: 'character',
    isOfficial: true,
    description:
      '为重要配角划定互不重叠的职能象限、独立原则底线与退场止点，杜绝功能抢戏、无脑倒贴与退场后幽灵复活。',
    instruction:
      '【Skill·配角职能象限与止点护栏】\n1. 职能互不重叠：每位核心盟友或红颜须占据独立专业象限（如情报网、财务审计、物证勘验、跨界商道等），严禁多角挤占同一职能。\n2. 原则冲突护栏：有分量的配角必须守住一条不可让渡的核心原则，必要时敢于按原则反对主角并推动更高明解法，拒绝全员无条件工具人化。\n3. 止点与唯一落点：标记配角留守/归隐/退场的明确“止点章”，止点之后不得越位参战；重要主题金句或情感顶点全书仅落一次，禁在不同角色身上重复拷贝。',
    updatedAt: 1766640000000,
  },
  {
    id: 'skill-hook-rotation-foreshadow',
    name: '主钩轮换与三点伏笔闭环',
    stage: 'outline',
    isOfficial: true,
    description:
      '章末钩在危机/信息/选择/身份/主题五型间轮换禁三连；每条伏笔锁定“埋设→复现→回收”因果链，合章不合并冲突。',
    instruction:
      '【Skill·主钩轮换与三点伏笔闭环】\n1. 主钩五型轮换：将章末悬念归为「危机 / 信息 / 选择 / 身份 / 主题」五类并交替使用，严禁连续三章使用同一种主钩类型制造疲劳。\n2. 伏笔三点时序：重要伏笔必须明确“埋设章 ≤ 复现闪回章 ≤ 回收章”，中段适时由物件、台词或账册异动自然复现维持读者记忆。\n3. 高密不注水：多章过渡区间须保持逐章独立推进节点与至少两次不同钩型变化，严禁“数章只干一件事”的注水空转。',
    updatedAt: 1766640000000,
  },
  {
    id: 'skill-worldview-hook-selling',
    name: '立项卖点反差与平台定锚',
    stage: 'worldview',
    isOfficial: true,
    description:
      '提炼“高辨识核心反差 + 强生存/收益倒计时 + 平台读感适配”，拒绝大而空的宏大背景堆砌与温吞开局。',
    instruction:
      '【Skill·立项卖点反差与平台定锚】\n1. 反差铁三角：每套世界观必须绑定“显性生存规则压迫 + 主角专属信息差/破局抓手 + 清晰成长回报”，在简介与黄金开篇前三行内可被读者一眼读懂。\n2. 平台节奏定锚：快节奏赛道强化即时利益交换与打脸爽点密度；长线精品赛道强化因果账本与多方阵营互制，禁自相矛盾的标签拼盘。\n3. 开书即冲突：世界观规则直接服务于前三章生死/利益局，背景设定只写影响当前行动的铁律。',
    updatedAt: 1766700000000,
  },
  {
    id: 'skill-volume-milestone-blueprint',
    name: '分卷阶梯爽点与高潮锚定',
    stage: 'outline',
    isOfficial: true,
    description:
      '强制每卷确立独立主矛盾、小/中/大爽点间隔（防十章以上无反馈空窗）与可检验的卷末格局跃迁里程碑。',
    instruction:
      '【Skill·分卷阶梯爽点与高潮锚定】\n1. 单卷独立闭环：每卷必须有明确的阶段目标、专属压迫源与卷末地图/身份/体系跃迁节点，避免无限套娃平推。\n2. 爽点防空窗纪律：单卷中段严禁连续超过 8 章只有铺垫或跑图而无实质反杀/收获/情报破局，必要时拆出中爽节点回血。\n3. 卷际钩联：上一卷卷末结算战果的同时，必须引出下一卷更高层级的规则真相或更强对手盯梢，形成自然跨卷追读桥。',
    updatedAt: 1766700000000,
  },
];

