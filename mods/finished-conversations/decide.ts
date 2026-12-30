/**
 * The rule behind the finished-conversations banner: a pure decision over one thread's events.
 *
 * Werk's protocol types live in the app (werk.d.ts in the user mods folder), not in this repo, so the events are
 * typed by the fields this rule reads. Nothing here touches a thread or the interface.
 */

/** The fields of a Werk event this rule reads, besides `type`. */
export interface ModEvent {
  type: string;
  requestId?: string;
  agentId?: string;
  jobId?: string;
  state?: string;
  status?: string;
  text?: string;
}

/** Why the banner stays hidden. */
export type HideReason =
  | 'no-turn' // the thread never ran a turn
  | 'turn-not-completed' // the last turn is still running, or ended in anything but `completed`
  | 'approval-pending' // a card waits for the user
  | 'subagent-running'
  | 'job-running' // a background command outlived its turn
  | 'question-asked' // the agent's final reply asks something
  | 'bot-owned'; // the host's rule, not the events': a bot's conversation, or a thread a bot started, gets none

/** `show` with the rule that settled it: `idle` when nothing waits for the user. */
export type Verdict = {show: true; reason: 'idle'} | {show: false; reason: HideReason};

/**
 * Whether the banner may show for a thread, from its events alone.
 *
 * Only the last turn counts: a question, a card or a failure of an earlier turn says nothing about this one.
 * Background jobs are the exception — they outlive the turn that started them, and Werk keeps reporting them between
 * turns, so their last state is read over the whole thread.
 */
export function decide(events: readonly ModEvent[]): Verdict {
  const start = lastIndexWhere(events, e => e.type === 'turn.started');
  if (start < 0) return {show: false, reason: 'no-turn'};

  const turn = events.slice(start);
  const ended = turn[lastIndexWhere(turn, e => e.type === 'turn.finished')];
  if (ended?.status !== 'completed') return {show: false, reason: 'turn-not-completed'};

  if (hasOpen(turn, 'approval.request', 'approval.resolved', 'requestId'))
    return {show: false, reason: 'approval-pending'};

  if (hasOpen(turn, 'agent.started', 'agent.finished', 'agentId'))
    return {show: false, reason: 'subagent-running'};

  if (hasRunningJob(events)) return {show: false, reason: 'job-running'};

  // Deliberately crude: any question mark in the final reply keeps the banner off. A miss costs nothing, a wrong
  // banner would claim the conversation waits for nothing when it waits for an answer.
  // shortcut: any '?' in the final reply hides the banner; upgrade when a finished reply asks without one.
  if (finalReply(turn).includes('?')) return {show: false, reason: 'question-asked'};

  return {show: true, reason: 'idle'};
}

/** True when an event opened an id — a card, a subagent — that no later event closed. */
function hasOpen(events: readonly ModEvent[], open: string, close: string, key: 'requestId' | 'agentId'): boolean {
  const openIds = new Set<string>();

  for (const event of events) {
    const id = event[key];
    if (id === undefined) continue;

    if (event.type === open) openIds.add(String(id));
    else if (event.type === close) openIds.delete(String(id));
  }

  return openIds.size > 0;
}

/** The last state Werk reported for each background command of the thread, running or not. */
function hasRunningJob(events: readonly ModEvent[]): boolean {
  const seen = new Set<string>();

  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.type !== 'job.updated') continue;

    const id = String(event.jobId);
    if (seen.has(id)) continue;
    seen.add(id);

    if (event.state === 'running') return true;
  }

  return false;
}

/**
 * Events that add no transcript item of their own, or only update one in place: Werk keeps the assistant message
 * open across them, so a delta after one of them still belongs to the same reply. A delta joins the last assistant
 * item (transcript-reducer.ts:985-993), and job.updated (:1114), tool.output (:1076), tool.finished (:1157),
 * context.updated (:1192), model.status (:950), memory.recalled (:870), approval.resolved (:1245) and the agent.*
 * events (:1261-1325) only touch an item already there. Any other event appends an item — a message, a tool call, a
 * card, a notice — and starts a new one.
 */
const KEEPS_REPLY = new Set([
  'job.updated',
  'tool.output',
  'tool.finished',
  'context.updated',
  'model.status',
  'memory.recalled',
  'approval.resolved',
  'agent.started',
  'agent.tool',
  'agent.step',
  'agent.finished',
]);

/** The agent's final reply: the last message the transcript shows, read the way it joins one. */
function finalReply(turn: readonly ModEvent[]): string {
  let text = '';

  for (let i = turn.length - 1; i >= 0; i--) {
    const event = turn[i];

    if (event.type === 'assistant.delta') {
      text = String(event.text ?? '') + text;
      continue;
    }

    if (KEEPS_REPLY.has(event.type)) continue;

    // A real item: what stands before it is an earlier message, skipped when it holds no text of its own.
    if (text.trim() !== '') return text;
    text = '';
  }

  return text;
}

function lastIndexWhere<T>(list: readonly T[], match: (item: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (match(list[i])) return i;

  return -1;
}
