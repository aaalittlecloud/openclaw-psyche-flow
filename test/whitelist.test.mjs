import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeInjection, authorizeTool } from '../src/whitelist.ts';
import { resolveConfig } from '../src/config.ts';

const cfg = (over = {}) => resolveConfig({ whitelist: ['main', 'alice'], ...over });

test('injection: rejects non-external provenance', () => {
  const d = authorizeInjection({ agentId: 'main', inputProvenance: { kind: 'subagent' } }, cfg());
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'deny-provenance');
});

test('injection: undefined provenance is allowed (host may omit it)', () => {
  const d = authorizeInjection({ agentId: 'main' }, cfg());
  assert.equal(d.allowed, true);
  assert.equal(d.agentId, 'main');
});

test('injection: whitelist gating and missing agentId', () => {
  assert.equal(authorizeInjection({ agentId: 'bob' }, cfg()).allowed, false);
  assert.equal(authorizeInjection({ agentId: 'bob' }, cfg()).reason, 'deny-not-admitted');
  assert.equal(authorizeInjection({ sessionKey: 'discord:main' }, cfg()).allowed, false, 'untrusted prefix rejected');
  const missing = authorizeInjection({}, cfg());
  assert.equal(missing.allowed, false);
  assert.equal(missing.reason, 'deny-no-agent');
});

test('injection: sessionKey agent: prefix resolves first segment', () => {
  const d = authorizeInjection({ sessionKey: 'agent:main:thread:42' }, cfg());
  assert.equal(d.allowed, true);
  assert.equal(d.agentId, 'main');
});

test('injection: host-validated external sender is admitted via trustHostSender', () => {
  // Non-whitelisted agent, but the host marked this turn external_user and resolved a sender.
  const ctx = {
    agentId: 'bob',
    inputProvenance: { kind: 'external_user' },
    senderId: 'host-allowlisted-user',
  };
  assert.equal(authorizeInjection(ctx, cfg()).allowed, true, 'trusted sender admitted');
  assert.equal(authorizeInjection(ctx, cfg()).reason, 'trustHostSender', 'reason names the admission path');
  assert.equal(authorizeInjection(ctx, cfg({ trustHostSender: false })).allowed, false, 'flag off requires whitelist');
  assert.equal(
    authorizeInjection({ agentId: 'bob', inputProvenance: { kind: 'external_user' } }, cfg()).allowed,
    false,
    'external_user without a sender is not trusted',
  );
  assert.equal(
    authorizeInjection({ ...ctx, channelContext: { sender: { id: 'nested-user' } }, senderId: undefined }, cfg()).allowed,
    true,
    'channelContext sender is accepted too',
  );
});

test('allSessions bypasses whitelist but still needs an agentId', () => {
  assert.equal(authorizeInjection({ agentId: 'bob' }, cfg({ allSessions: true })).allowed, true);
  assert.equal(authorizeInjection({}, cfg({ allSessions: true })).allowed, false);
});

test('tool gate ignores provenance but requires an agentId + whitelist', () => {
  assert.equal(authorizeTool({ agentId: 'main', inputProvenance: { kind: 'internal' } }, cfg()).allowed, true);
  assert.equal(authorizeTool({ agentId: 'bob' }, cfg()).allowed, false);
});
