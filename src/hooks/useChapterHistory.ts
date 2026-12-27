import { useEffect, useRef, useState } from 'react';
import { Chapter } from '../types';

interface UseChapterHistoryParams {
  activeChapter: Chapter | null;
  onApplyChapterContent: (chapterId: string, content: string, status?: Chapter['status']) => void;
}

export function useChapterHistory({
  activeChapter,
  onApplyChapterContent,
}: UseChapterHistoryParams) {
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const lastSavedContentRef = useRef<string>('');

  // Reset undo/redo when chapter switches
  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
    lastSavedContentRef.current = activeChapter?.content ?? '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChapter?.id]);

  const recordUndoSnapshot = (snapshot: string) => {
    setUndoStack((prev) => [...prev.slice(-24), snapshot]);
    setRedoStack([]);
  };

  const resetHistoryBaseline = (nextContent: string) => {
    lastSavedContentRef.current = nextContent;
  };

  const handleContentChange = (nextVal: string) => {
    if (!activeChapter) return;
    if (Math.abs(nextVal.length - lastSavedContentRef.current.length) >= 8) {
      setUndoStack((prev) => [...prev.slice(-24), lastSavedContentRef.current]);
      setRedoStack([]);
      lastSavedContentRef.current = nextVal;
    }
    onApplyChapterContent(
      activeChapter.id,
      nextVal,
      activeChapter.status === 'outline' && nextVal.trim() ? 'draft' : activeChapter.status
    );
  };

  const handleUndo = () => {
    if (!activeChapter || undoStack.length === 0) return;
    const prevVal = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, activeChapter.content]);
    lastSavedContentRef.current = prevVal;
    onApplyChapterContent(activeChapter.id, prevVal);
  };

  const handleRedo = () => {
    if (!activeChapter || redoStack.length === 0) return;
    const nextVal = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, activeChapter.content]);
    lastSavedContentRef.current = nextVal;
    onApplyChapterContent(activeChapter.id, nextVal);
  };

  return {
    undoStack,
    redoStack,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    recordUndoSnapshot,
    resetHistoryBaseline,
    handleContentChange,
    handleUndo,
    handleRedo,
  };
}
