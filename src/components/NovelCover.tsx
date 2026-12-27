import { useState } from 'react';
import heroInkStudyImg from '../assets/images/hero_ink_study_1798020017726.jpg';
import coverArchiveImg from '../assets/images/cover_archive_suspense_1798020017425.jpg';
import coverXianxiaImg from '../assets/images/cover_xianxia_scroll_1798020017767.jpg';
import coverUrbanImg from '../assets/images/cover_urban_lantern_1798020018112.jpg';
import { Novel } from '../types';

export const HERO_INK_STUDY_ARTWORK = heroInkStudyImg;

export function pickEditorialCoverArt(novel: Pick<Novel, 'id' | 'title' | 'categoryLine' | 'genres' | 'channel'>): string {
  const haystack = `${novel.title} ${novel.categoryLine || ''} ${(novel.genres || []).join(' ')}`.toLowerCase();
  if (/档案|规则|悬疑|推理|灵异|惊悚|刑侦|怪谈|克苏鲁/.test(haystack)) {
    return coverArchiveImg;
  }
  if (/仙侠|玄幻|修真|武侠|古言|历史|权谋|宫斗|志怪|奇幻/.test(haystack)) {
    return coverXianxiaImg;
  }
  return coverUrbanImg;
}

interface NovelCoverProps {
  novel: Pick<Novel, 'id' | 'title' | 'categoryLine' | 'genres' | 'channel' | 'platform'>;
  size?: 'sm' | 'md';
}

export function NovelCover({ novel, size = 'md' }: NovelCoverProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const src = pickEditorialCoverArt(novel);
  const sealChar = (novel.channel === '女频' ? '雅集' : novel.channel === '男频' ? '墨枢' : '手稿');

  const sizeClass =
    size === 'sm'
      ? 'w-14 sm:w-16 aspect-[3/4] rounded-md'
      : 'w-24 sm:w-28 aspect-[3/4] rounded-lg';

  return (
    <div
      className={`relative shrink-0 overflow-hidden border border-[var(--border-strong)] bg-[var(--surface-muted)] ${sizeClass}`}
    >
      {!imgFailed ? (
        <>
          <img
            src={src}
            alt={`《${novel.title}》书封意象`}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent"
            aria-hidden="true"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 p-2 text-white">
            <p
              className={`font-display-serif line-clamp-2 font-semibold leading-snug text-white/95 ${
                size === 'sm' ? 'text-[10px]' : 'text-[11px]'
              }`}
            >
              {novel.title}
            </p>
          </div>
          {/* Subtle book-spine crease line */}
          <div
            className="pointer-events-none absolute inset-y-0 left-1.5 w-px bg-white/25"
            aria-hidden="true"
          />
        </>
      ) : (
        <div className="flex h-full w-full flex-col justify-between bg-[var(--surface-elevated)] p-2.5">
          <div className="flex items-start justify-between">
            <span className="seal-chop px-1 py-0.5 text-[9px] leading-none">{sealChar}</span>
          </div>
          <p
            className={`font-display-serif line-clamp-3 font-semibold leading-snug text-[var(--text-primary)] ${
              size === 'sm' ? 'text-[10px]' : 'text-xs'
            }`}
          >
            {novel.title}
          </p>
        </div>
      )}
    </div>
  );
}
