import { useRef, useState } from 'react';
import {
  ArrowRight,
  BookCopy,
  BookOpen,
  Clapperboard,
  Download,
  Feather,
  FileText,
  Flame,
  Layers,
  Plus,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { GenerationTaskRecord } from '../generationTasks';
import { NavPage, Novel, StyleFusionCard, WorkspacePersistenceStatus } from '../types';
import {
  downloadTextFile,
  formatRelativeTime,
  getNovelChapters,
  getNovelWordCount,
} from '../utils';
import { HERO_INK_STUDY_ARTWORK, NovelCover } from './NovelCover';
import { WorkspaceStatusStrip } from './WorkspaceStatusStrip';

interface DashboardViewProps {
  novels: Novel[];
  fusionCards: StyleFusionCard[];
  persistenceStatus?: WorkspacePersistenceStatus;
  generationTasks?: GenerationTaskRecord[];
  onOpenTaskCenter?: () => void;
  onNavigate: (page: NavPage) => void;
  onOpenNovel: (novelId: string) => void;
  onOpenWizard: (initialView?: 'hub' | 'sparks' | 'imitation' | 'import' | 'furnace') => void;
  onImportBackup: (data: { novels?: Novel[]; fusionCards?: StyleFusionCard[] }) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function DashboardView({
  novels,
  fusionCards,
  persistenceStatus,
  generationTasks,
  onOpenTaskCenter,
  onNavigate,
  onOpenNovel,
  onOpenWizard,
  onImportBackup,
  notify,
}: DashboardViewProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const totalWords = novels.reduce((sum, n) => sum + getNovelWordCount(n), 0);
  const totalChapters = novels.reduce((sum, n) => sum + getNovelChapters(n).length, 0);
  const openForeshadows = novels.reduce(
    (sum, n) =>
      sum + n.worldBible.filter((e) => e.category === 'foreshadow' && !e.resolved).length,
    0
  );
  const totalBible = novels.reduce((sum, n) => sum + n.worldBible.length, 0);

  const recentNovels = [...novels].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5);

  const handleExportAll = () => {
    const payload = JSON.stringify(
      { exportedAt: new Date().toISOString(), novels, fusionCards },
      null,
      2
    );
    downloadTextFile(
      `墨枢工坊-全量备份-${new Date().toISOString().slice(0, 10)}.json`,
      payload,
      'application/json'
    );
    notify('已导出全量 JSON 备份文件', 'success');
  };

  const handleImportFile = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!Array.isArray(parsed.novels) && !Array.isArray(parsed.fusionCards)) {
          notify('备份文件格式无效，请选择本工具导出的 JSON 文件。', 'error');
          return;
        }
        onImportBackup({ novels: parsed.novels, fusionCards: parsed.fusionCards });
      } catch {
        notify('解析 JSON 失败，请检查文件内容。', 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const quickTools: Array<{
    idx: string;
    title: string;
    desc: string;
    page?: NavPage;
    onClick?: () => void;
    icon: typeof Layers;
  }> = [
    {
      idx: '01',
      title: '炼字熔炉融合',
      desc: '投入 1–3 本参考书按权重混搭 6 维写作风格卡并直接立项。',
      onClick: () => onOpenWizard('furnace'),
      icon: Flame,
    },
    {
      idx: '02',
      title: '六维设定知识库',
      desc: '统一维护世界观、角色、伏笔、地点、物品与事件节点。',
      page: 'bible',
      icon: Layers,
    },
    {
      idx: '03',
      title: '整卷批量消痕',
      desc: '支持按卷队列批量去 AI 味、多 Skill 组合与双栏高亮写回正文。',
      page: 'polish',
      icon: Wand2,
    },
    {
      idx: '04',
      title: '短剧与漫剧分镜',
      desc: '把任意章节一键拆解为景别、台词与画面生成提示词。',
      page: 'script',
      icon: Clapperboard,
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-8 p-6 lg:p-8">
      {/* Editorial Split Hero */}
      <section className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        <div className="flex flex-col justify-between gap-6 py-2 lg:col-span-7">
          <div>
            <p className="text-xs font-medium tracking-wide text-accent">墨枢案头 · 长篇创作工坊</p>
            <h1 className="font-display-serif mt-2 text-2xl font-bold leading-snug text-[var(--text-primary)] sm:text-[34px]">
              今天准备推进哪一个世界？
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-[var(--text-secondary)]">
              以九宫格抽卡立项、爆款拆解仿写与炼字熔炉混搭起稿，配合长记忆设定库与精准字数控制，安静完成每一章交付。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenWizard('hub')}
              className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2.5 text-sm font-medium whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              创作向导开新书
            </button>
            <button
              type="button"
              onClick={() => onOpenWizard('furnace')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] whitespace-nowrap transition-colors hover:border-accent"
            >
              <Flame className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              炼字熔炉立项
            </button>
          </div>
        </div>

        <div className="relative overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface-muted)] lg:col-span-5">
          {!heroImgFailed ? (
            <img
              src={HERO_INK_STUDY_ARTWORK}
              alt="晨光木质书案与宣纸手稿"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="aspect-[16/9] h-full w-full object-cover lg:aspect-auto"
            />
          ) : (
            <div className="flex aspect-[16/9] h-full w-full flex-col items-center justify-center gap-2 bg-[var(--surface-elevated)] p-6 text-center lg:aspect-auto">
              <Feather className="h-7 w-7 text-accent opacity-80" />
              <p className="font-display-serif text-sm font-semibold text-[var(--text-primary)]">
                文房笔墨 · 长篇手稿室
              </p>
            </div>
          )}
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/25 via-transparent to-transparent"
            aria-hidden="true"
          />
        </div>
      </section>

      <WorkspaceStatusStrip
        persistenceStatus={persistenceStatus}
        generationTasks={generationTasks}
        onOpenTaskCenter={onOpenTaskCenter}
      />

      {/* Unified Tabular KPI Ledger */}
      <section className="surface-card grid grid-cols-2 divide-y divide-[var(--border)] rounded-xl sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <div className="px-5 py-4">
          <p className="text-xs text-[var(--text-muted)]">在写作品</p>
          <p className="font-num mt-1.5 text-2xl font-bold text-[var(--text-primary)]">{novels.length}</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">共 {totalChapters} 个章节节点</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[var(--text-muted)]">累计正文</p>
          <p className="font-num mt-1.5 text-2xl font-bold text-[var(--text-primary)]">
            {totalWords.toLocaleString('zh-CN')}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">中英文有效字词统计</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[var(--text-muted)]">设定与伏笔</p>
          <p className="font-num mt-1.5 text-2xl font-bold text-[var(--text-primary)]">{totalBible}</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{openForeshadows} 条伏笔待回收</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[var(--text-muted)]">融合风格卡</p>
          <p className="font-num mt-1.5 text-2xl font-bold text-[var(--text-primary)]">{fusionCards.length}</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">跨作品可随时复用</p>
        </div>
      </section>

      {/* 4 Creation Paths Entry Strip */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold tracking-wide text-[var(--text-muted)]">四路开书方式</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              view: 'sparks' as const,
              title: '灵感火花抽卡',
              desc: '5 步向导 · 9 卡抽世界观与金手指',
              icon: Sparkles,
            },
            {
              view: 'imitation' as const,
              title: '爆款单书仿写',
              desc: '选范本或传 TXT，拆解节奏公式',
              icon: BookCopy,
            },
            {
              view: 'import' as const,
              title: '智能导入立项',
              desc: '粘贴 20 万字内设定笔记一键补全',
              icon: FileText,
            },
            {
              view: 'furnace' as const,
              title: '炼字熔炉融合',
              desc: '投入 1–3 本参考书按权重混搭',
              icon: Flame,
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.view}
                type="button"
                onClick={() => onOpenWizard(item.view)}
                className="surface-card flex items-start gap-3 rounded-xl p-4 text-left transition-colors hover:border-accent"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]">{item.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent novels bookshelf */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
            案头近期手稿
          </h2>
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                handleImportFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap hover:bg-[var(--surface-muted)]"
            >
              <Upload className="h-3.5 w-3.5" />
              导入备份
            </button>
            <button
              type="button"
              onClick={handleExportAll}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap hover:bg-[var(--surface-muted)]"
            >
              <Download className="h-3.5 w-3.5" />
              导出备份
            </button>
            <button
              type="button"
              onClick={() => onNavigate('novels')}
              className="text-xs font-medium text-accent whitespace-nowrap hover:underline"
            >
              全部书架
            </button>
          </div>
        </div>

        <div className="surface-card overflow-hidden rounded-xl">
          {recentNovels.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <BookOpen className="h-8 w-8 text-[var(--text-muted)]" />
              <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">书案空置，等待第一部作品</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                先通过创作向导开启一部新书，或进入炼字熔炉提炼专属风格卡。
              </p>
              <button
                type="button"
                onClick={() => onOpenWizard('hub')}
                className="btn-accent mt-4 rounded-lg px-4 py-2 text-xs font-medium"
              >
                启动创作向导
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {recentNovels.map((novel) => {
                const words = getNovelWordCount(novel);
                const chapters = getNovelChapters(novel).length;
                const linkedCard = fusionCards.find((c) => c.id === novel.fusionCardId);
                return (
                  <button
                    key={novel.id}
                    type="button"
                    onClick={() => onOpenNovel(novel.id)}
                    className="group flex w-full items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-[var(--surface-muted)]/55"
                  >
                    <NovelCover novel={novel} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-display-serif truncate text-base font-semibold text-[var(--text-primary)] group-hover:text-accent">
                          《{novel.title}》
                        </span>
                        <div className="flex items-center gap-4 shrink-0 text-xs text-[var(--text-secondary)]">
                          <span className="font-num">{chapters} 章</span>
                          <span className="font-num w-20 text-right">{words.toLocaleString('zh-CN')} 字</span>
                          <span className="w-16 text-right text-[var(--text-muted)]">
                            {formatRelativeTime(novel.updatedAt)}
                          </span>
                        </div>
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                        <span>{novel.channel}</span>
                        <span aria-hidden="true">·</span>
                        <span>{novel.categoryLine || novel.genres.join(' × ') || '通用原创'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{novel.platform}</span>
                        {linkedCard && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-accent">融合：{linkedCard.name}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Quick tool index */}
      <section className="space-y-3">
        <h2 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
          专业辅助工坊
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {quickTools.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.idx}
                type="button"
                onClick={() => (tool.onClick ? tool.onClick() : tool.page && onNavigate(tool.page))}
                className="surface-card group flex flex-col justify-between rounded-xl p-5 text-left transition-colors hover:border-accent"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-num text-xs font-semibold text-[var(--text-muted)]">
                      {tool.idx}.
                    </span>
                    <Icon className="h-4 w-4 text-accent opacity-85" />
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-[var(--text-primary)]">{tool.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">{tool.desc}</p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-accent">
                  打开模块
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
