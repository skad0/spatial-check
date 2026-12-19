#!/usr/bin/env node
// Agent helper: compute currently unblocked `agent:ready` issues across Milestones
// and trace which open Delivery Issues are impacted by a changing Decision (D-xxx).
//
// Usage:
//   node scripts/agent-queue.mjs                  # list unblocked ready issues (JSON or table)
//   node scripts/agent-queue.mjs --json           # machine-readable output
//   node scripts/agent-queue.mjs --decision D-003 # list open issues governed by D-003

import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const decIdx = args.indexOf('--decision');
const filterDecision = decIdx >= 0 ? args[decIdx + 1] : null;

const raw = execFileSync(
  'gh',
  ['issue', 'list', '--state', 'all', '--limit', '200', '--json', 'number,title,state,labels,milestone,body,url'],
  { encoding: 'utf8' },
);
const issues = JSON.parse(raw);
const closedSet = new Set(issues.filter((i) => i.state === 'CLOSED').map((i) => i.number));

function parseSection(body, heading) {
  const re = new RegExp(`##\\s+${heading}\\s*\\n([\\s\\S]*?)(?=\\n##\\s+|$)`, 'i');
  const m = re.exec(body || '');
  return m ? m[1] : '';
}

function parseDeps(body) {
  const sec = parseSection(body, 'Depends On');
  return [...sec.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
}

function parseDecisions(body) {
  const sec = parseSection(body, 'Governed By Decisions');
  return [...new Set([...sec.matchAll(/\bD-\d{3}\b/g)].map((m) => m[0]))];
}

const openDelivery = issues
  .filter((i) => i.state === 'OPEN' && i.labels.some((l) => l.name === 'type:delivery'))
  .map((i) => {
    const labelNames = i.labels.map((l) => l.name);
    const deps = parseDeps(i.body);
    const openDeps = deps.filter((d) => !closedSet.has(d));
    const decisions = parseDecisions(i.body);
    return {
      number: i.number,
      title: i.title,
      milestone: i.milestone?.title || 'None',
      milestoneNum: i.milestone?.number ?? 999,
      labels: labelNames,
      deps,
      openDeps,
      decisions,
      readyNow: labelNames.includes('agent:ready') && openDeps.length === 0,
      inProgress: labelNames.includes('agent:in-progress'),
      blockedHuman: labelNames.includes('agent:blocked-human'),
      url: i.url,
    };
  })
  .sort((a, b) => a.milestoneNum - b.milestoneNum || a.number - b.number);

if (filterDecision) {
  const impacted = openDelivery.filter((i) => i.decisions.includes(filterDecision));
  if (asJson) {
    console.log(JSON.stringify({ decision: filterDecision, impacted }, null, 2));
  } else {
    console.log(`Open delivery issues governed by ${filterDecision} (${impacted.length}):`);
    for (const i of impacted) {
      console.log(`  #${i.number} [${i.milestone}] ${i.title}`);
    }
  }
  process.exit(0);
}

const readyNow = openDelivery.filter((i) => i.readyNow);
const waitingDeps = openDelivery.filter((i) => !i.readyNow && !i.inProgress && !i.blockedHuman);
const inProgress = openDelivery.filter((i) => i.inProgress);
const blockedHuman = openDelivery.filter((i) => i.blockedHuman);

if (asJson) {
  console.log(JSON.stringify({ readyNow, inProgress, waitingDeps, blockedHuman }, null, 2));
} else {
  console.log(`=== UNBLOCKED & READY NOW (${readyNow.length}) ===`);
  for (const i of readyNow) {
    console.log(`  #${i.number} [${i.milestone}] ${i.title} (decisions: ${i.decisions.join(', ')})`);
  }
  if (inProgress.length) {
    console.log(`\n=== IN PROGRESS (${inProgress.length}) ===`);
    for (const i of inProgress) console.log(`  #${i.number} [${i.milestone}] ${i.title}`);
  }
  if (waitingDeps.length) {
    console.log(`\n=== WAITING ON DEPENDENCIES (${waitingDeps.length}) ===`);
    for (const i of waitingDeps) {
      console.log(`  #${i.number} [${i.milestone}] ${i.title} (waiting on: ${i.openDeps.map((d) => '#' + d).join(', ')})`);
    }
  }
  if (blockedHuman.length) {
    console.log(`\n=== BLOCKED ON HUMAN (${blockedHuman.length}) ===`);
    for (const i of blockedHuman) console.log(`  #${i.number} [${i.milestone}] ${i.title}`);
  }
}
