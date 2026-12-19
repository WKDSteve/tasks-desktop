import { describe, expect, it } from 'vitest';
import { agentDashboardUrl } from './agentDashboard';

describe('the address of the dashboard of ai-desktop', () => {
  it('names the job, and the one-time ticket only in the fragment and only as hex', () => {
    expect(agentDashboardUrl(47123, 'a b', null)).toBe('http://127.0.0.1:47123/#job=a%20b');
    expect(agentDashboardUrl(47123, 'j1', '0aF9')).toBe('http://127.0.0.1:47123/#job=j1&ticket=0aF9');
    for (const bad of ['', 'zz', 'a b', 'a&b=1', '../x', 'a'.repeat(129)]) {
      expect(agentDashboardUrl(47123, 'j1', bad)).toBe('http://127.0.0.1:47123/#job=j1');
    }
  });
});
