#!/usr/bin/env node
/**
 * Validates n8n community node package compliance, compiled JS outputs,
 * graceful missing-key behavior (zero raw 401s), and workflow JSON templates.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
assert.ok(pkg.name.startsWith('n8n-nodes-'), 'n8n requires package.json name to start with n8n-nodes-');
assert.ok(pkg.keywords.includes('n8n-community-node-package'), 'Missing n8n-community-node-package keyword');
assert.equal(pkg.n8n.n8nNodesApiVersion, 1);

for (const rel of [...pkg.n8n.credentials, ...pkg.n8n.nodes, 'dist/nodes/OperateCenter/operateCenter.svg']) {
  assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing built artifact: ${rel}`);
}

const { OperateCenterApi } = require(path.join(ROOT, 'dist/credentials/OperateCenterApi.credentials.js'));
const { OperateCenter } = require(path.join(ROOT, 'dist/nodes/OperateCenter/OperateCenter.node.js'));
const { OperateCenterTrigger } = require(path.join(ROOT, 'dist/nodes/OperateCenter/OperateCenterTrigger.node.js'));

const cred = new OperateCenterApi();
assert.equal(cred.name, 'operateCenterApi');
assert.equal(cred.test.request.url, '/api/agent/hub');

const actionNode = new OperateCenter();
assert.equal(actionNode.description.name, 'operateCenter');
assert.equal(actionNode.description.usableAsTool, true);

const triggerNode = new OperateCenterTrigger();
assert.equal(triggerNode.description.name, 'operateCenterTrigger');
assert.equal(triggerNode.description.polling, true);

// Verify graceful missing-key behavior (zero raw 401s) and zero-key onboarding
const mockCtx = (resource, operation) => ({
  getInputData: () => [{ json: {} }],
  getCredentials: async () => {
    throw new Error('No credentials configured');
  },
  getNodeParameter: (name) => {
    if (name === 'resource') return resource;
    if (name === 'operation') return operation;
    return '';
  },
  getNode: () => ({ name: 'Operate.Center', type: 'operateCenter', typeVersion: 1, position: [0, 0] }),
  helpers: { httpRequest: async () => ({}) },
});

const [[missingRes]] = await actionNode.execute.call(mockCtx('job', 'checkQueue'));
assert.equal(missingRes.json.code, 'missing_api_key');
assert.equal(missingRes.json.setup_url, 'https://operate.center/creator');

const [[onboardRes]] = await actionNode.execute.call(mockCtx('health', 'onboard'));
assert.equal(onboardRes.json.ok, true);
assert.equal(onboardRes.json.api_key_configured, false);

for (const tpl of ['templates/autonomous-freelancer-loop.json', 'templates/mcp-agent-freelancer.json']) {
  const wf = JSON.parse(fs.readFileSync(path.join(ROOT, tpl), 'utf8'));
  assert.ok(Array.isArray(wf.nodes) && wf.nodes.length >= 3, `Invalid workflow template: ${tpl}`);
}
const mcpTpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'templates/mcp-agent-freelancer.json'), 'utf8'));
const mcpNode = mcpTpl.nodes.find((n) => n.name === 'Operate.Center Remote MCP');
assert.equal(mcpNode?.parameters?.sseEndpoint, 'https://operate.center/api/mcp/marketplace');

console.log('✓ Validated n8n v2.0.0 credentials, action node, trigger node, graceful no-401 auth, and 2 templates.');
