import { describe, expect, it } from 'vitest';
import { helpSections, searchHelp } from './helpTopics';

describe('Help topics', () => {
  it('preserves the public and in-app agent links', () => {
    expect(searchHelp('')).toContainEqual({ label: 'Connect an agent', parent: '', to: '?section=mcp' });
    expect(searchHelp('assign work')[0].to).toBe('?section=mcp&topic=assign-work-and-get-a-reply');
    for (const term of ['GET_AGENT_INBOX', 'nextAssignment', 'next_assignment']) {
      expect(searchHelp(term).some(item => item.to === '?section=agent-tools&topic=check-permissions-and-pick-up-work')).toBe(true);
    }
    expect(searchHelp('lesson map').some(item => item.to === '?section=learn&topic=complete-a-lesson')).toBe(true);
    expect(searchHelp('recovery code').some(item => item.to === '?section=security&topic=recover-your-account')).toBe(true);
  });

  it('gives each heading one stable, navigable address', () => {
    const sections = helpSections.map(section => section.id);
    expect(new Set(sections).size).toBe(sections.length);
    for (const section of helpSections) {
      const targets = section.blocks.map(b => b.to);
      expect(targets.length).toBeGreaterThan(0);
      expect(new Set(targets).size).toBe(targets.length);
      for (const block of section.blocks) {
        expect(block.to).toMatch(/^\?section=[\w-]+(&topic=[\w-]+)?$/);
        expect(block.body.trim().length).toBeGreaterThan(0);
      }
    }
    const matches = searchHelp('MCP').map(match => match.to);
    expect(new Set(matches).size).toBe(matches.length);
  });

  it('keeps punctuation and unknown text out of result links', () => {
    expect(searchHelp('? ### !')).toEqual([]);
    expect(searchHelp('<script>nonesuch</script>')).toEqual([]);
    expect(searchHelp('  ')).toHaveLength(helpSections.length);
  });
});
