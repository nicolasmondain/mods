import {decide, type Verdict} from './decide.ts';

const BANNER_ID = 'done';
const SETTLE_MS = 3_000; // A queued message starts the next turn within milliseconds: wait before claiming anything.
const MAX_BRANCH = 60;

// The owner's wording (French), kept as they wrote it: their sentence with the archive question dropped, since a mod
// cannot archive, and their line saying the conversation can be closed.
export const BANNER_TEXT = 'La discussion et les tâches sont terminées';
export const BANNER_DETAIL = 'Vous pouvez la fermer';

/** The detail line, naming the branch when the thread works in a worktree (Werk allows 120 characters). */
export function bannerDetail(branch?: string): string {
  if (!branch) return BANNER_DETAIL;

  const name = branch.length > MAX_BRANCH ? `${branch.slice(0, MAX_BRANCH - 1)}…` : branch;

  return `${BANNER_DETAIL} — branche ${name}`;
}

/** Events that mean the thread is at work again: a waiting check is dropped and the banner goes. */
function isActivity(event: any): boolean {
  switch (event?.type) {
    case 'turn.started':
    case 'turn.steered':
    case 'tool.started':
    case 'tool.finished':
    case 'approval.request':
    case 'agent.started':
    case 'agent.finished':
      return true;
    case 'job.updated':
      return event.state === 'running';
    default:
      return false;
  }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
// The thread the one banner is up for; null when none is.
let shown: string | null = null;
let api: any = null;

export default {
  onStart(host: any) {
    api = host;

    const cancel = (threadId: string) => {
      const timer = timers.get(threadId);
      if (timer === undefined) return;

      clearTimeout(timer);
      timers.delete(threadId);
    };

    const hide = (threadId: string) => {
      if (shown !== threadId) return;
      shown = null;

      try {
        api.ui.setComposerBanner(BANNER_ID, null);
      } catch (e) {
        api.log.warn('could not clear the banner', String(e));
      }
    };

    // The branch of the worktree the thread works in, when it works in one. No git command, and no claim about
    // commits or uncommitted changes: the name is all the mod reads.
    const branchOf = (threadId: string): string | undefined => {
      try {
        return api.workspace.threads().find((t: any) => t.id === threadId)?.branch;
      } catch (e) {
        api.log.warn('could not read the thread branch', String(e));

        return undefined;
      }
    };

    // The rule, plus what Werk knows of a thread beyond its events: a bot's conversation never gets a banner, and a
    // thread at work has no finished turn. The timer and the probe both read it through here.
    const verdictOf = (threadId: string): Verdict => {
      if (api.threads.owner(threadId)) return {show: false, reason: 'bot-owned'};
      if (api.threads.running(threadId)) return {show: false, reason: 'turn-not-completed'};

      return decide(api.threads.events(threadId));
    };

    const settle = (threadId: string) => {
      timers.delete(threadId);

      try {
        if (!verdictOf(threadId).show) return;

        api.ui.setComposerBanner(BANNER_ID, {
          text: BANNER_TEXT,
          detail: bannerDetail(branchOf(threadId)),
          icon: 'circle-check',
          tone: 'neutral',
          threadId,
        });
        shown = threadId;
      } catch (e) {
        api.log.warn('could not show the banner', String(e));
      }
    };

    // Werk runs both handlers through runSafe, which logs a throw and counts it against the mod: no catch here.
    api.onTurnFinished((threadId: string) => {
      // A bot's conversation, or a thread a bot started or owns: Werk never archives those, and the banner is not
      // drawn in a bot chat.
      if (api.threads.owner(threadId)) return;

      cancel(threadId);
      timers.set(threadId, setTimeout(() => settle(threadId), SETTLE_MS));
    });

    api.onThreadEvent((threadId: string, event: any) => {
      if (!isActivity(event)) return;

      // Nothing is re-armed here: the next finished turn arms it again.
      cancel(threadId);
      hide(threadId);
    });

    // Read-only probe of the rule, for werk_mods rpc: never sets a banner.
    api.rpc.handle('why', (payload: any) => {
      const threadId = String(payload?.threadId ?? '');
      const verdict = verdictOf(threadId);

      return {
        show: verdict.show,
        reason: verdict.reason,
        detail: verdict.show ? bannerDetail(branchOf(threadId)) : null,
      };
    });
  },

  onStop() {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    shown = null;

    try {
      api?.ui.setComposerBanner(BANNER_ID, null);
    } catch {
      /* the app is closing */
    }

    api = null;
  },
};
