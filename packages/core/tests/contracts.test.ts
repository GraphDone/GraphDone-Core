import { describe, it, expect } from 'vitest';
import { agentDiscovery, agentLimits, buildAgentPrompt, taskAssignee } from '../src';

describe('taskAssignee', () => {
  const assignee = { id: 'u1', name: 'Ada' };
  it('reads the assignee from metadata as an object or a JSON string', () => {
    const shown = { id: 'u1', name: 'Ada', username: 'Ada', type: 'USER' };
    expect(taskAssignee({ assignee })).toEqual(shown);
    expect(taskAssignee(JSON.stringify({ assignee }))).toEqual(shown);
  });
  it('returns null for missing, malformed or oversized assignees', () => {
    expect(taskAssignee(null)).toBeNull();
    expect(taskAssignee('not json')).toBeNull();
    expect(taskAssignee({ assignee: { id: 7, name: 'Ada' } })).toBeNull();
    expect(taskAssignee({ assignee: { id: ['u1'], name: 'Ada' } })).toBeNull();
    expect(taskAssignee({ assignee: { id: 'u1', name: ['Ada'] } })).toBeNull();
    expect(taskAssignee({ assignee: { id: 'x'.repeat(129), name: 'Ada' } })).toBeNull();
    expect(taskAssignee({ assignee: { id: 'u1', name: 'x'.repeat(201) } })).toBeNull();
  });
});

describe('buildAgentPrompt', () => {
  it('names the base URL, project and credential, and offers sharing only when allowed', () => {
    const base = { api: 'https://example.test/api/agent', projectId: 'p1', token: 'gd_agent_x' };
    const prompt = buildAgentPrompt(base);
    expect(prompt).toContain('Base URL: https://example.test/api/agent');
    expect(prompt).toContain('graphId=p1');
    expect(prompt).toContain('Authorization: Bearer gd_agent_x');
    expect(prompt).toContain('cannot create sharing links');
    expect(buildAgentPrompt({ ...base, canShare: true })).toContain('POST /shares');
  });
});

describe('agentDiscovery', () => {
  it('lists /shares only for hosted builds and email enrollment only when enabled', () => {
    const paths = (hosted: boolean) => agentDiscovery(hosted).operations.map(op => `${op.method} ${op.path}`);
    expect(paths(false)).not.toContain('POST /shares');
    expect(paths(true)).toContain('POST /shares');
    expect(agentDiscovery(true).onboarding.mode).toBe('human-sign-in-and-token');
    expect(agentDiscovery(true, true).onboarding.mode).toBe('email-consent');
  });
});

describe('agentLimits', () => {
  const usage = (requestsUsed: number, updatesUsed: number, status = 'AVAILABLE') => ({
    status, used: { requests: 1 }, limit: { requests: 10 }, resetAt: 'later',
    agents: { used: { requests: requestsUsed, updates: updatesUsed }, limit: { requests: 5, updates: 2 } },
  });
  it('lets a collaborator work while both allowances remain', () => {
    const limits = agentLimits(usage(1, 0));
    expect(limits.actions).toMatchObject({ canRead: true, canWrite: true, next: 'WORK' });
    expect(limits.agent?.remaining).toEqual({ requests: 4, updates: 2 });
  });
  it('reads only once updates run out, and pauses once requests do or the account is not available', () => {
    expect(agentLimits(usage(1, 2)).actions.next).toBe('READ_ONLY_UNTIL_RESET');
    expect(agentLimits(usage(1, 0), 'read').actions.next).toBe('READ_ONLY');
    expect(agentLimits(usage(5, 0)).actions.next).toBe('PAUSE');
    expect(agentLimits(usage(0, 0, 'PAUSED')).actions.next).toBe('PAUSE');
  });
});
