import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  FileCheck2,
  FolderArchive,
  Upload,
  X,
} from 'lucide-react';
import {
  BackupDiffReport,
  MAX_BACKUP_FILE_BYTES,
  buildBackupEnvelope,
  computeBackupDiff,
  mergeBackupPayloads,
  parseAndVerifyBackupJson,
  triggerBackupDownload,
} from '../backup';
import {
  BackupMergeStrategy,
  MoshuBackupEnvelope,
  MoshuBackupPayload,
} from '../types';
import { getNovelChapters } from '../utils';

interface BackupModalProps {
  open: boolean;
  currentPayload: MoshuBackupPayload;
  isCloudSignedIn: boolean;
  onClose: () => void;
  onCommitMerged: (merged: ReturnType<typeof mergeBackupPayloads>) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function BackupModal({
  open,
  currentPayload,
  isCloudSignedIn,
  onClose,
  onCommitMerged,
  notify,
}: BackupModalProps) {
  const [tab, setTab] = useState<'export' | 'import'>('export');
  const [exporting, setExporting] = useState(false);
  const [fileName, setFileName] = useState('');
  const [parseError, setParseError] = useState('');
  const [parsedEnvelope, setParsedEnvelope] = useState<MoshuBackupEnvelope | null>(null);
  const [checksumVerified, setChecksumVerified] = useState(false);
  const [isLegacy, setIsLegacy] = useState(false);
  const [diffReport, setDiffReport] = useState<BackupDiffReport | null>(null);
  const [strategy, setStrategy] = useState<BackupMergeStrategy>('keep_newer');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, exporting, onClose]);

  if (!open) return null;

  const totalChapters = currentPayload.novels.reduce((s, n) => s + getNovelChapters(n).length, 0);
  const totalBible = currentPayload.novels.reduce((s, n) => s + (n.worldBible?.length || 0), 0);
  const approxKb = Math.max(
    1,
    Math.round(new Blob([JSON.stringify(currentPayload)]).size / 1024)
  );

  const handleExport = async () => {
    setExporting(true);
    try {
      const envelope = await buildBackupEnvelope(currentPayload);
      const savedName = triggerBackupDownload(envelope);
      notify(`已导出全库备份包：${savedName}`, 'success');
    } catch (e) {
      notify(e instanceof Error ? e.message : '导出备份失败', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handlePickFile = async (file: File | undefined) => {
    if (!file) return;
    setParseError('');
    setParsedEnvelope(null);
    setDiffReport(null);
    setFileName(file.name);

    if (file.size > MAX_BACKUP_FILE_BYTES) {
      setParseError(
        `所选备份文件体积为 ${(file.size / (1024 * 1024)).toFixed(1)} MB，超过 25 MB 解析上限，请拆分后导入。`
      );
      return;
    }

    try {
      const raw = await file.text();
      const verified = await parseAndVerifyBackupJson(raw);
      if (!verified.ok) {
        setParseError(verified.error);
        return;
      }
      setParsedEnvelope(verified.envelope);
      setChecksumVerified(verified.checksumVerified);
      setIsLegacy(verified.isLegacyFormat);
      setDiffReport(computeBackupDiff(currentPayload, verified.envelope.payload));
    } catch {
      setParseError('读取本地文件失败，请重试。');
    }
  };

  const handleConfirmImport = () => {
    if (!parsedEnvelope) return;
    const merged = mergeBackupPayloads(currentPayload, parsedEnvelope.payload, strategy);
    onCommitMerged(merged);
    setParsedEnvelope(null);
    setDiffReport(null);
    setFileName('');
    onClose();
  };

  const resetImportState = () => {
    setParsedEnvelope(null);
    setDiffReport(null);
    setFileName('');
    setParseError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="全库离线备份与恢复"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderArchive className="h-4 w-4 shrink-0 text-accent" />
            <div>
              <h2 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
                全库离线备份与恢复
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                单文件归档（.moshu.json），内置 SHA-256 完整性校验与冲突合并预览
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
            aria-label="关闭备份弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Segmented Tabs */}
        <div className="border-b border-[var(--border)] bg-[var(--surface)] px-5 py-2.5">
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-0.5">
            <button
              type="button"
              onClick={() => setTab('export')}
              className={`rounded-md px-4 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                tab === 'export'
                  ? 'border border-[var(--border)] bg-[var(--surface-elevated)] text-accent shadow-xs'
                  : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              导出全库备份
            </button>
            <button
              type="button"
              onClick={() => setTab('import')}
              className={`rounded-md px-4 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                tab === 'import'
                  ? 'border border-[var(--border)] bg-[var(--surface-elevated)] text-accent shadow-xs'
                  : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              导入并智能合并
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'export' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-3">
                  <div>
                    <p className="text-[11px] text-[var(--text-muted)]">作品数</p>
                    <p className="font-num mt-0.5 text-lg font-bold text-[var(--text-primary)]">
                      {currentPayload.novels.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[var(--text-muted)]">总章节</p>
                    <p className="font-num mt-0.5 text-lg font-bold text-[var(--text-primary)]">
                      {totalChapters}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[var(--text-muted)]">设定条目</p>
                    <p className="font-num mt-0.5 text-lg font-bold text-[var(--text-primary)]">
                      {totalBible}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[var(--text-muted)]">风格熔炉卡</p>
                    <p className="font-num mt-0.5 text-base font-semibold text-[var(--text-primary)]">
                      {currentPayload.fusionCards.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[var(--text-muted)]">模板（自建/修订） · Skill</p>
                    <p className="font-num mt-0.5 text-base font-semibold text-[var(--text-primary)]">
                      {currentPayload.customTemplates.length +
                        Object.keys(currentPayload.templateOverrides || {}).length}{' '}
                      /{' '}
                      {currentPayload.customSkills.length +
                        Object.keys(currentPayload.skillOverrides || {}).length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[var(--text-muted)]">参考卡 · 预估体积</p>
                    <p className="font-num mt-0.5 text-base font-semibold text-[var(--text-primary)]">
                      {currentPayload.userRefCards.length} · ~{approxKb} KB
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                导出文件将打包全部作品正文、细纲与六维设定库、多书融合风格卡、自建与手动修订的提示词模板、自建与手动修订的 Skill、参考资源卡、场景默认设置及多角色模型路由表，可用于跨设备迁移或长期冷备份。
              </p>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={handleExport}
                  className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  {exporting ? '正在生成校验包…' : '下载 .moshu.json 备份包'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface)] p-6 text-center">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.moshu.json,application/json"
                  onChange={(e) => handlePickFile(e.target.files?.[0])}
                  className="hidden"
                  id="moshu-backup-file-input"
                />
                <Upload className="mx-auto h-6 w-6 text-accent" />
                <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                  {fileName ? `已选择：${fileName}` : '选择本地导出的 .moshu.json 备份包（兼容旧版 JSON）'}
                </p>
                <div className="mt-3 flex items-center justify-center gap-2">
                  <label
                    htmlFor="moshu-backup-file-input"
                    className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-accent"
                  >
                    选择备份文件
                  </label>
                  {(parsedEnvelope || parseError) && (
                    <button
                      type="button"
                      onClick={resetImportState}
                      className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-muted)] hover:underline"
                    >
                      清除重选
                    </button>
                  )}
                </div>
              </div>

              {parseError && (
                <div className="tint-danger flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {parsedEnvelope && diffReport && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ok-text)]">
                      <FileCheck2 className="h-4 w-4" />
                      {checksumVerified
                        ? 'SHA-256 校验通过'
                        : isLegacy
                          ? '已识别旧版备份格式'
                          : '文件结构校验通过'}
                    </span>
                    <span className="font-num text-[11px] text-[var(--text-muted)]">
                      导出时间：{new Date(parsedEnvelope.exportedAt).toLocaleString()}
                    </span>
                  </div>

                  {/* Diff Summary Table */}
                  <div className="overflow-hidden rounded-xl border border-[var(--border)]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-[11px] text-[var(--text-secondary)]">
                        <tr>
                          <th className="px-3 py-2 font-semibold">数据模块</th>
                          <th className="px-3 py-2 text-right font-semibold">新增</th>
                          <th className="px-3 py-2 text-right font-semibold">内容冲突</th>
                          <th className="px-3 py-2 text-right font-semibold">一致跳过</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)] bg-[var(--surface)]">
                        {diffReport.buckets.map((b) => (
                          <tr key={b.label}>
                            <td className="px-3 py-2 font-medium text-[var(--text-primary)]">{b.label}</td>
                            <td className="font-num px-3 py-2 text-right text-[var(--ok-text)]">
                              +{b.added}
                            </td>
                            <td
                              className={`font-num px-3 py-2 text-right ${
                                b.conflicts > 0
                                  ? 'font-semibold text-[var(--warn-text)]'
                                  : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {b.conflicts}
                            </td>
                            <td className="font-num px-3 py-2 text-right text-[var(--text-muted)]">
                              {b.unchanged}
                            </td>
                          </tr>
                        ))}
                        <tr>
                          <td className="px-3 py-2 font-medium text-[var(--text-primary)]">
                            智能体角色路由
                          </td>
                          <td colSpan={3} className="px-3 py-2 text-right text-[var(--text-muted)]">
                            {diffReport.routingStatus === 'updated' ? (
                              <span className="font-semibold text-[var(--warn-text)]">将更新路由配置</span>
                            ) : diffReport.routingStatus === 'unchanged' ? (
                              '一致跳过'
                            ) : (
                              '备份未含（保留本地）'
                            )}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Conflict Merge Strategy */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      遇到同 ID 内容冲突时的合并策略
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {[
                        {
                          id: 'keep_newer' as const,
                          label: '保留较新版本',
                          desc: '对比更新时间，自动留下最新稿件',
                        },
                        {
                          id: 'overwrite' as const,
                          label: '以备份包覆盖',
                          desc: '用备份包内容替换本地冲突项',
                        },
                        {
                          id: 'duplicate' as const,
                          label: '作为新副本导入',
                          desc: '保留本地原稿，备份另存副本',
                        },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setStrategy(opt.id)}
                          className={`rounded-lg border p-2.5 text-left transition-colors ${
                            strategy === opt.id
                              ? 'border-accent bg-accent-soft text-accent'
                              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <p className="text-xs font-semibold">{opt.label}</p>
                          <p className="mt-0.5 text-[10px] leading-snug text-[var(--text-muted)]">
                            {opt.desc}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>

                  {isCloudSignedIn && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      当前已登录云端账户，合并完成后变动项将自动同步至云端数据库。
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-lg border border-[var(--border)] px-4 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmImport}
                      className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-1.5 text-xs font-semibold whitespace-nowrap"
                    >
                      <Check className="h-3.5 w-3.5" />
                      确认合并导入（新增 {diffReport.totalAdded} · 冲突 {diffReport.totalConflicts}）
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
