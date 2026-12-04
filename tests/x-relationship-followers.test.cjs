const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync('x-content.js', 'utf8');
function section(first, next) {
  const start = source.indexOf(first);
  const end = source.indexOf(next, start + first.length);
  assert.ok(start >= 0 && end > start, first);
  return source.slice(start, end);
}

test('reads the follow-back badge elsewhere in the profile header, not in timeline or suggestions', () => {
  const candidates = [];
  const header = { querySelectorAll: () => candidates, querySelector: () => ({}) };
  const identity = { closest: () => header };
  const context = vm.createContext({
    findXProfileIdentity: handle => handle === 'target' ? identity : null,
    isVisible: element => !element.hidden,
    TWEET_SELECTOR: 'article',
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 }
  });
  vm.runInContext(
    section('const X_FOLLOWS_BACK_LABELS', 'const LANG_LABELS')
      + section('function normalizeXProfileLabel', 'function getXRelationshipHandledPostIds'),
    context
  );
  const badge = (textContent, { label = '', excluded = false, beforePosts = true, hidden = false } = {}) => ({
    textContent, hidden,
    getAttribute: name => name === 'aria-label' ? label : null,
    closest: () => excluded ? {} : null,
    compareDocumentPosition: () => beforePosts ? 4 : 2
  });
  candidates.push(badge('Following'), badge('Follows you', { excluded: true }),
    badge('Читает вас', { beforePosts: false }), badge('Follows you', { hidden: true }));
  assert.equal(context.detectXFollowsBack('target'), false);
  candidates.push(badge('', { label: ' Читает вас · ' }));
  assert.equal(context.detectXFollowsBack('target'), true);
  assert.equal(context.detectXFollowsBack('someone_else'), false);
});

test('does not declare an author a non-follower while their profile badge is still loading', async () => {
  let now = 0;
  const context = vm.createContext({
    normalizeXHandle: value => value,
    readXProfileFollowing: () => false,
    detectXFollowsBack: () => now >= 900,
    getCurrentXProfileDisplayName: () => 'Target',
    Date: { now: () => now },
    async sleep(ms) { now += ms; }
  });
  vm.runInContext(section('async function inspectCurrentXProfileForCrm', 'async function trackXAuthor'), context);
  const result = await context.inspectCurrentXProfileForCrm('target');
  assert.equal(result.ready, true);
  assert.equal(result.followsBack, true);
  assert.ok(now >= 900);
});

test('skips a newly recognized follower before running any automatic action', async () => {
  const author = { id: 'target', handle: 'target', followsBack: false };
  const events = [];
  const context = vm.createContext({
    STATE: { settings: { xAgentEnabled: true, xRelationshipAutoFollow: true } },
    xRelationshipState: { session: { active: true, auto: true, startedAt: 'session' } },
    xRelationshipAutomationRunning: false,
    xRelationshipAutomationStopRequested: false,
    xRelationshipAutomationBlockedStep: '',
    isXRelationshipProfileScanPage: () => false,
    currentXRelationshipAuthor: () => author,
    currentXProfileHandle: () => 'target',
    getXRelationshipAutomationStep: () => 'step',
    findXProfileIdentity: () => ({}),
    currentXRelationshipPending: () => null,
    updateXAgentPanel() {},
    async refreshXRelationshipState() {},
    async inspectCurrentXProfileForCrm() { return { ready: true, followsBack: true }; },
    async refreshCurrentXRelationshipProfile(force, profile) {
      assert.equal(force, true);
      author.followsBack = profile.followsBack;
      events.push('checked');
    },
    async checkXRelationshipReplyAllowed(current) {
      assert.equal(current.followsBack, true);
      return { allowed: false, reason: 'followsBack' };
    },
    async skipXRelationshipFollower(current, step) {
      assert.equal(current, author);
      assert.equal(step, 'step');
      events.push('skipped');
      return true;
    },
    async followCurrentXRelationshipAuthor() { assert.fail('followed an excluded author'); },
    async findNextXRelationshipTarget() { assert.fail('looked up a post for an excluded author'); }
  });
  vm.runInContext(section('async function runXRelationshipAutomation', 'async function startXRelationshipSession'), context);
  await context.runXRelationshipAutomation();
  assert.deepEqual(events, ['checked', 'skipped']);
});

test('rechecks permission after waiting for the reply button and does not click if denied', async () => {
  let allowed = true;
  const context = vm.createContext({
    STATE: { settings: {} },
    xRelationshipAutomationStopRequested: false,
    xAgentRunning: false,
    async waitForSubmitButton() {
      allowed = false;
      return { click() { assert.fail('clicked submit after permission was revoked'); } };
    }
  });
  vm.runInContext(section('async function maybeSubmitReply', 'const X_SUBMISSION_ERROR_SELECTOR'), context);
  const sent = await context.maybeSubmitReply({}, 'draft', false, true, async () => allowed);
  assert.equal(sent, false);
});
