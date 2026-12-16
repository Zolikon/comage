// The skill is the plugin's interface to Claude: keep its frontmatter loadable and its commands real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const skill = readFileSync(join(ROOT, 'skills', 'rewriter', 'SKILL.md'), 'utf8');
// What a person reads: the README, which lists what the plugin has, and one guide for each part of it.
const GUIDES = ['rewriter', 'reviewers', 'reminder', 'status-line', 'sh'].map((g) => `guide/${g}.md`);
const DOCS = ['README.md', ...GUIDES];
const doc = (f) => readFileSync(join(ROOT, f), 'utf8');
const description = /^description: (.*)$/m.exec(skill)[1];

test('skill description leads with the triggers and stays valid frontmatter', () => {
  assert.ok(description.length <= 1024, `description is ${description.length} chars`);
  assert.ok(!description.includes(': '), 'a ": " would break the unquoted YAML value');
  assert.match(description, /^Use whenever a markdown or HTML document needs the user's review/);
  for (const phrase of ['right after you write', 'role-based reviewers', 'review it with a DBA and a security reviewer', '/rewriter', 'Not for READMEs']) {
    assert.ok(description.includes(phrase), `missing: ${phrase}`);
  }
});

test('every command in the skill table exists in the CLI, and the flow uses request.mode', () => {
  const help = spawnSync(process.execPath, [join(ROOT, 'rewriter.mjs'), 'help'], { encoding: 'utf8' }).stdout;
  const commands = [...skill.matchAll(/^\| `([a-z-]+) <doc>/gm)].map((x) => x[1]); // rows of the command table only
  assert.ok(commands.includes('request-review'));
  assert.ok(commands.includes('approve'));
  assert.ok(!commands.includes('reopen'), 'an approved review is removed: there is nothing to reopen');
  for (const c of commands) assert.match(help, new RegExp(`^  ${c}\\b`, 'm'), `skill documents "${c}", CLI help does not`);
  assert.match(skill, /request\.mode/);
  assert.doesNotMatch(skill, /Fix, then AI review|request\.aiReview/);
  // request-review ends the round, so a `wait` started earlier fires: the skill must say that is not a second request
  assert.match(skill, /`wait` you started earlier exits/);
});

test('the skill and the guides say what is different about a page of HTML', () => {
  assert.match(skill, /^## HTML documents/m);
  const section = skill.slice(skill.indexOf('## HTML documents')).split(/^## /m)[1];
  assert.match(section, /"kind": "element"/); // how a chart or an image is commented on
  assert.match(section, /self-contained/);
  assert.match(doc('guide/rewriter.md'), /^## HTML documents/m);
  assert.match(doc('guide/reminder.md'), /HTML/);
  assert.match(doc('README.md'), /markdown or HTML document/);
});

test('plugin and package versions match', () => {
  const v = (f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8')).version;
  assert.equal(v('.claude-plugin/plugin.json'), '2.0.0');
  assert.equal(v('package.json'), '2.0.0');
});

test('the skill is safe for parallel sessions: JSON goes over stdin, and a round held elsewhere is left alone', () => {
  // Fixed temp file names are shared by every session reviewing a document in the same folder.
  assert.doesNotMatch(skill, /tmp-[a-z*]/);
  const fileArgs = [...skill.matchAll(/--file (\S+)/g)].map((x) => x[1].replace(/[`.,)]+$/, ''));
  assert.ok(fileArgs.length >= 3);
  assert.deepEqual([...new Set(fileArgs)], ['-']);
  const commands = [...skill.matchAll(/^\| `([a-z-]+) <doc>/gm)].map((x) => x[1]);
  assert.ok(commands.includes('claim'));
  // the words the CLI uses when it refuses, so Claude can match the error to the instruction
  assert.match(skill, /another Claude session/);
  const refused = spawnSync(process.execPath, [join(ROOT, 'rewriter.mjs'), 'help'], { encoding: 'utf8' }).stdout;
  assert.match(refused, /another session/);
});

test('the skill treats approval as the end: nothing runs after it', () => {
  assert.match(skill, /roundStatus.{0,40}approved/);
  assert.match(skill, /do not run `next`, `publish`, `serve` or another `wait`/i);
  assert.match(skill, /`approve <doc>`/);
});

test('the skill does not let an approval start work nobody asked for', () => {
  assert.doesNotMatch(skill, /without asking/);
  assert.match(skill, /only asked to review/);
  assert.match(skill, /`held`/); // still how an AI review round reports the author's pending items
});

test('the skill knows where state lives and that approval removes it', () => {
  assert.match(skill, /<project root>\/\.rewriter\//);
  assert.doesNotMatch(skill, /`reopen/);
  assert.match(skill, /read what `wait` printed first/i);
  assert.match(skill, /roundStatus.{0,20}gone/);
  assert.match(skill, /no ReWriter review.{0,120}expected/is);
  assert.match(skill, /between `init` or `next` and `publish`/);
  // A session that missed the `wait` (resumed, or the approval came first) must not start the review over.
  assert.match(skill, /a review you had open[\s\S]{0,400}do not run\s+`init`/i); // the sentence wraps
  assert.doesNotMatch(skill, /next to the document/);
});

test('reviewers run as the plugin\'s own read-only agent, and the skill fills every placeholder of its prompt', () => {
  const agent = readFileSync(join(ROOT, 'agents', 'reviewer.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(agent)[1];
  assert.match(front, /^name: reviewer$/m);
  // the agent is addressed as <plugin name>:<agent name>
  const plugin = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).name;
  assert.ok(skill.includes(`subagent_type: "${plugin}:reviewer"`));
  const tools = /^tools: (.*)$/m.exec(front)[1].split(',').map((x) => x.trim());
  assert.deepEqual(tools, ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch']); // nothing that edits or runs
  assert.doesNotMatch(front, /^model:/m); // the reviewer's model is set per call; without one, the session's
  const agentDescription = /^description: (.*)$/m.exec(front)[1];
  assert.ok(!agentDescription.includes(': '), 'a ": " would break the unquoted YAML value');
  assert.match(agent, /Reply with \*\*only\*\* a JSON array/);
  for (const s of ['BLOCKER', 'MAJOR', 'MINOR', 'NITPICK']) assert.ok(agent.includes(`\`${s}\``));
  const prompt = readFileSync(join(ROOT, 'skills', 'rewriter', 'reviewer-prompt.md'), 'utf8');
  const placeholders = [...new Set([...prompt.matchAll(/\{\{[a-zA-Z]+\}\}/g)].map((x) => x[0]))];
  assert.ok(placeholders.length >= 7);
  for (const p of placeholders) assert.ok(skill.includes(p), `the skill does not say how to fill ${p}`);
});

test('no document or hint still names the old buttons', () => {
  for (const f of [...DOCS, 'skills/rewriter/SKILL.md', 'rewriter.mjs', 'lib/model.mjs', 'ui/index.html', 'ui/app.js']) {
    const text = readFileSync(join(ROOT, f), 'utf8');
    assert.doesNotMatch(text, /Submit round/, f);
    assert.doesNotMatch(text, /\*\*Approve\*\*(?! on)/, f); // the header button is "Approve document"
  }
  assert.match(readFileSync(join(ROOT, 'rewriter.mjs'), 'utf8'), /presses "Send to Claude", "AI review" or "Approve document"/);
});

test('the skill treats a closed UI as "not now": nothing runs, and it is not an approval', () => {
  const commands = [...skill.matchAll(/^\| `([a-z-]+) <doc>/gm)].map((x) => x[1]);
  assert.ok(commands.includes('close'));
  assert.match(skill, /^## ReWriter closed/m);
  const section = skill.slice(skill.indexOf('## ReWriter closed')).split(/^## /m)[1];
  assert.match(section, /uiClosedAt/);
  assert.match(section, /Do not run `next`, `publish`, `serve` or another `wait`/);
  assert.match(section, /not an approval/);
  assert.match(section, /`close <doc>`/); // asked for in chat
  assert.match(skill, /\[Close ReWriter\]/); // the status line, in the UI reference
  // A round published while ReWriter is shut is not shown by reopening it.
  assert.match(skill, /`publish` prints `uiClosedAt`/);
});

test('the guides tell the author about Close ReWriter and the new status line', () => {
  assert.match(doc('guide/rewriter.md'), /\*\*Close ReWriter\*\*/);
  assert.match(doc('guide/status-line.md'), /Review in progress: \[ReWriter\] has auth\.md opened \(round 2\) \| \[Close ReWriter\]/);
  for (const f of DOCS) assert.doesNotMatch(doc(f), /ReWriter · auth\.md http/, f); // the old footer line
  assert.match(doc('README.md'), /`footer\.tsx`/);
});

test('the README lists every part of the plugin and links its guide, and every link in them leads somewhere', () => {
  const readme = doc('README.md');
  for (const g of GUIDES) assert.ok(readme.includes(`](${g})`), `the README does not link ${g}`);
  for (const f of DOCS) {
    const text = doc(f);
    // The headings of a file, as the anchors a link names them by.
    const anchors = (t) => [...t.matchAll(/^#+ (.+)$/gm)].map((x) => x[1].toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-'));
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:/.test(target)) continue;
      const [path, anchor] = target.split('#');
      const to = path === '' ? f : join(dirname(f), path);
      assert.ok(existsSync(join(ROOT, to)), `${f} links ${target}: no such file`);
      if (anchor !== undefined) assert.ok(anchors(doc(to)).includes(anchor), `${f} links ${target}: no such heading`);
    }
    if (f !== 'README.md') assert.ok(text.includes('](../README.md)'), `${f} does not lead back to the README`);
  }
});

test('the /sh guide tells the author what it keeps from Claude, and what it does not', () => {
  const guide = doc('guide/sh.md');
  assert.match(guide, /\| what the command printed \| no \|/);
  assert.match(guide, /\| the line you typed \(`\/sh git status`\) \| yes/); // the one thing Claude does see
  assert.match(guide, /No terminal/);
  assert.match(doc('README.md'), /`sh\.ts`/); // in the layout
});

test('the skill says what each answer to a reviewer comment asks of Claude', () => {
  // Every `why` that `pending` can give for a reviewer comment has its instruction.
  for (const why of ['approved', 'fix', 'commented', 'declined', 'user-comment']) assert.match(skill, new RegExp(`^   - \`${why}\`: `, 'm'), why);
  assert.match(skill, /`commented`: [^]*?`comment\.decision\.note`/); // where the author's words are
  assert.match(skill, /\*\*Fix as you see fit\*\*/);
  // "Approve with comment" is gone, from the keys too.
  for (const f of [...DOCS, 'skills/rewriter/SKILL.md']) assert.doesNotMatch(doc(f), /a\/A|approve \(with comment\)|Approve \+ comment/, f);
  assert.match(skill, /`a` approve, `f` fix as you see fit, `m` comment/);
});
