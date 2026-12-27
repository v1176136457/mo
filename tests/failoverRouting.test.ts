import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickAutoFailoverCandidates } from '../server/providers/textRunner.ts';

describe('pickAutoFailoverCandidates (anti-downgrade guard)', () => {
  it('never silently downgrades Hydrogen to Flash Lite for structured reasoning/audits', () => {
    const candidates = pickAutoFailoverCandidates('gemini-4-hydrogen', true, {
      hasGemini: true,
      hasAgentar: true,
    });
    assert.deepEqual(candidates, ['deepseek-v4-pro', 'qwen4-max', 'gemini-helium']);
    assert.equal(candidates.includes('gemini-3.5-flash-lite'), false);
  });

  it('falls back to Helium only when Agentar is unavailable and weak fallback is disabled', () => {
    const candidates = pickAutoFailoverCandidates('gemini-4-hydrogen', true, {
      allowWeakFallback: false,
      hasGemini: true,
      hasAgentar: false,
    });
    assert.deepEqual(candidates, ['gemini-helium']);
    assert.equal(candidates.includes('gemini-3.5-flash-lite'), false);
  });

  it('only includes Flash Lite on structured requests when explicitly allowed', () => {
    const candidates = pickAutoFailoverCandidates('gemini-4-hydrogen', true, {
      allowWeakFallback: true,
      hasGemini: true,
      hasAgentar: true,
    });
    assert.equal(candidates[0], 'deepseek-v4-pro');
    assert.equal(candidates[candidates.length - 1], 'gemini-3.5-flash-lite');
  });

  it('prefers strong Agentar peers before Flash Lite for non-structured flagship requests', () => {
    const candidates = pickAutoFailoverCandidates('gemini-helium', false, {
      hasGemini: true,
      hasAgentar: true,
    });
    assert.deepEqual(candidates, ['qwen4-max', 'deepseek-v4-pro', 'gemini-3.5-flash-lite']);
  });
});
