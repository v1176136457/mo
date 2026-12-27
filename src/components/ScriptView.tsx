import { useEffect, useState } from 'react';
import { Clapperboard, Copy, Download, Loader2 } from 'lucide-react';
import { api } from '../api';
import { formatModelOptionLabel } from '../modelRouting';
import { FREE_MODEL_OPTIONS, FreeModelId, Novel, ScriptShot, ThinkingLevelOption } from '../types';
import { downloadTextFile, getNovelChapters } from '../utils';

interface ScriptViewProps {
  novels: Novel[];
  initialTitle?: string;
  initialText?: string;
  defaultModel?: FreeModelId;
  recommendedModel?: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function ScriptView({
  novels,
  initialTitle = '',
  initialText = '',
  defaultModel = 'gemini-helium',
  recommendedModel,
  defaultThinkingLevel = 'auto',
  notify,
}: ScriptViewProps) {
  const [title, setTitle] = useState(initialTitle);
  const [text, setText] = useState(initialText);
  const [format, setFormat] = useState<'short-drama' | 'comic'>('short-drama');
  const [shotCount, setShotCount] = useState(8);
  const [model, setModel] = useState<FreeModelId>(defaultModel);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    scriptTitle: string;
    hookNote: string;
    shots: ScriptShot[];
  } | null>(null);

  useEffect(() => {
    setModel(defaultModel);
  }, [defaultModel]);

  const chapterChoices = novels.flatMap((n) =>
    getNovelChapters(n)
      .filter((c) => c.content.trim().length > 0)
      .map((c) => ({
        key: `${n.id}::${c.id}`,
        label: `《${n.title}》 第${c.chapterNumber}章 ${c.title}`,
        title: c.title,
        content: c.content,
      }))
  );

  const handleConvert = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await api.toScript({
        title: title.trim() || '未命名片段',
        text,
        format,
        shotCount,
        model,
        thinkingLevel: defaultThinkingLevel,
      });
      setResult(res);
      notify(`已生成 ${res.shots.length} 个分镜`, 'success');
    } catch (e) {
      setError(e instanceof Error ? e.message : '转换分镜失败');
    } finally {
      setLoading(false);
    }
  };

  const toMarkdown = () => {
    if (!result) return '';
    const lines = [
      `# ${result.scriptTitle}`,
      '',
      `> 开场钩子：${result.hookNote}`,
      '',
      ...result.shots.flatMap((s) => [
        `## 镜 ${s.shotNumber} · ${s.scene}（${s.shotType}）`,
        `- 画面动作：${s.visual}`,
        `- 台词/旁白：${s.dialogue}`,
        `- 画面提示词：${s.imagePrompt}`,
        '',
      ]),
    ];
    return lines.join('\n');
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-bold text-[var(--text-primary)]">短剧与漫剧分镜转换</h1>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          从现有作品章节导入或直接粘贴正文，一键拆解为可用于短剧拍摄或 AI 漫剧生成的分镜脚本。
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="surface-card h-fit space-y-4 rounded-xl p-5 lg:col-span-5">
          {chapterChoices.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                快速载入已有章节
              </label>
              <select
                defaultValue=""
                onChange={(e) => {
                  const picked = chapterChoices.find((c) => c.key === e.target.value);
                  if (picked) {
                    setTitle(picked.title);
                    setText(picked.content);
                  }
                }}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
              >
                <option value="">选择一部作品的正文章节…</option>
                {chapterChoices.map((c) => (
                  <option key={c.key} value={c.key}>{c.label}</option>
                ))}
              </select>
            </div>
          )}

          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="剧本/片段标题"
            className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
          />

          <div className="grid grid-cols-2 gap-2">
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as 'short-drama' | 'comic')}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
            >
              <option value="short-drama">竖屏短剧脚本</option>
              <option value="comic">AI 漫剧分镜</option>
            </select>
            <select
              value={shotCount}
              onChange={(e) => setShotCount(Number(e.target.value))}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
            >
              {[5, 8, 10, 12, 15].map((n) => (
                <option key={n} value={n}>拆解 {n} 个镜头</option>
              ))}
            </select>
          </div>

          <select
            value={model}
            onChange={(e) => setModel(e.target.value as FreeModelId)}
            aria-label="选择分镜生成模型"
            className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
          >
            {FREE_MODEL_OPTIONS.map((m) => (
              <option key={m.id} value={m.id}>
                {formatModelOptionLabel(m.id, recommendedModel || defaultModel)}
              </option>
            ))}
          </select>

          <textarea
            rows={12}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="在此粘贴小说片段（至少 40 字）……"
            className="focus-accent w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
          />

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

          <button
            type="button"
            onClick={handleConvert}
            disabled={loading || text.trim().length < 40}
            className="btn-accent flex w-full items-center justify-center gap-1.5 rounded-lg py-2.5 text-sm font-medium"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clapperboard className="h-4 w-4" />}
            {loading ? '正在拆解分镜...' : '生成分镜脚本'}
          </button>
        </div>

        <div className="space-y-4 lg:col-span-7">
          {!result ? (
            <div className="surface-card flex min-h-[360px] flex-col items-center justify-center rounded-xl p-10 text-center">
              <Clapperboard className="h-8 w-8 text-[var(--text-muted)]" />
              <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">等待生成分镜脚本</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                左侧选择章节或粘贴小说正文后，点击“生成分镜脚本”。
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    {result.scriptTitle}
                  </h2>
                  <p className="mt-0.5 text-xs text-accent">开场钩子：{result.hookNote}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(toMarkdown());
                      notify('已复制分镜脚本 Markdown', 'success');
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] px-3 py-1.5 text-xs hover:bg-[var(--surface-muted)]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    复制
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      downloadTextFile(`${result.scriptTitle}.md`, toMarkdown(), 'text/markdown;charset=utf-8');
                      notify('已导出分镜 Markdown', 'success');
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] px-3 py-1.5 text-xs hover:bg-[var(--surface-muted)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出 MD
                  </button>
                </div>
              </div>

              {result.shots.map((shot) => (
                <div key={shot.shotNumber} className="surface-card space-y-1.5 rounded-xl p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-primary)]">
                      <span className="font-num mr-1.5 text-accent">#{shot.shotNumber}</span>
                      {shot.scene}
                    </span>
                    <span className="text-[var(--text-muted)]">{shot.shotType}</span>
                  </div>
                  <p className="text-[var(--text-secondary)]">
                    <strong className="text-[var(--text-primary)]">画面：</strong>
                    {shot.visual}
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    <strong className="text-[var(--text-primary)]">台词/旁白：</strong>
                    {shot.dialogue}
                  </p>
                  <p className="rounded-md bg-[var(--surface-muted)]/70 p-2 text-[11px] text-[var(--text-muted)]">
                    <strong className="text-[var(--text-secondary)]">画面提示词：</strong>
                    {shot.imagePrompt}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
