import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { discoverExternalSessions, extractTranscriptPreview } from '../server/services/discovery.mjs';

test('discoverExternalSessions scans Antigravity SQLite, Claude JSONL, and Pi JSONL safely', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-disc-'));
  try {
    // Seed Antigravity DB
    const agyDir = path.join(tmp, '.gemini', 'antigravity');
    fs.mkdirSync(agyDir, { recursive: true });
    const db = new DatabaseSync(path.join(agyDir, 'conversation_summaries.db'));
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id text PRIMARY KEY,
        title text, preview text, step_count integer,
        last_modified_time text, workspace_uris text,
        status text, project_id text, parent_conversation_id text
      );
    `);
    db.prepare(`INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('agy-conv-1', 'Deploy Gateway', 'Deploy Gateway', 42, '2026-12-25T10:00:00Z', 'file:///home/jsyh/Projects/app', 'CASCADE_RUN_STATUS_IDLE', '', '');
    db.prepare(`INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('agy-child-1', 'Subagent', 'Subagent', 5, '2026-12-25T10:01:00Z', '', 'CASCADE_RUN_STATUS_IDLE', '', 'agy-conv-1');
    db.close();

    // Seed Claude JSONL
    const claudeDir = path.join(tmp, '.claude', 'projects', '-home-jsyh-demo');
    fs.mkdirSync(claudeDir, { recursive: true });
    const claudeFile = path.join(claudeDir, 'claude-123.jsonl');
    fs.writeFileSync(claudeFile, [
      JSON.stringify({ type: 'user', sessionId: 'claude-123', timestamp: '2026-12-25T09:00:00Z', message: { role: 'user', content: 'Fix auth bug' } }),
      JSON.stringify({ type: 'assistant', sessionId: 'claude-123', timestamp: '2026-12-25T09:01:00Z', message: { content: [{ type: 'text', text: 'Fixed auth bug.' }] } }),
    ].join('\n') + '\n');

    // Seed Pi JSONL
    const piDir = path.join(tmp, '.pi', 'agent', 'sessions', '--home-jsyh--');
    fs.mkdirSync(piDir, { recursive: true });
    fs.writeFileSync(path.join(piDir, 'pi-1.jsonl'), [
      JSON.stringify({ type: 'session', id: 'pi-sess-1', cwd: '/home/jsyh/repo' }),
      JSON.stringify({ type: 'model_change', modelId: 'najib' }),
      JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'Check CPU temp' }] } }),
    ].join('\n') + '\n');

    const res = discoverExternalSessions({ homeDir: tmp, limit: 20 });
    assert.equal(res.counts.antigravity, 1); // child subagent filtered out!
    assert.equal(res.counts.claude, 1);
    assert.equal(res.counts.pi, 1);
    assert.equal(res.sessions.length, 3);

    const agyItem = res.sessions.find((s) => s.source === 'antigravity');
    assert.equal(agyItem.externalId, 'agy-conv-1');
    assert.equal(agyItem.cwd, '/home/jsyh/Projects/app');

    const msgs = extractTranscriptPreview(claudeFile, 'claude');
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].role, 'user');
    assert.equal(msgs[1].text, 'Fixed auth bug.');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
