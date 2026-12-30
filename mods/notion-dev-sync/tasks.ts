// Where each task goes: to start or not, in which project, on which card. Nothing here calls Notion or n8n Werk.
import type {Action, Decision} from './host.ts';
import type {Settings} from './settings.ts';

export type Project = {id: string; name: string};
/** What is stored for a task. Without a project, it goes to the default one. */
export type Choice = {projectId?: string; projectName?: string; threadId?: string};
type Group = 'start' | 'board' | 'later' | 'closed' | 'gone' | 'check';
export type Task = {id: string; title: string; url: string; detail: string; projectId: string; projectName: string; missing: boolean; threadId?: string};

// n8n Werk draws three buttons for a mod, and one is kept for the default project.
const FREE_PLACES = 2;
// Cleaning a much longer title would freeze n8n Werk for seconds.
const MAX_TITLE = 2_000;
const GROUPS: Record<Action, Group> = {import: 'start', skip: 'later', archive: 'closed', pause: 'gone', wait: 'check'};

const cleanTitle = (t: string) => t.replace(/\\([^\w\s])|\\(_)/g, '$1$2').replace(/<\/?code>/g, '').replace(/\[([^\]]+)\]\(https?:[^)]*\)/g, '$1');
export const titleOf = (value: unknown) => cleanTitle(String(value ?? '').slice(0, MAX_TITLE)).trim() || 'Untitled';

export const noGroups = (): Record<Group, Task[]> => ({start: [], board: [], later: [], closed: [], gone: [], check: []});
export const defaultIn = (projects: Project[], {defaultProject}: Settings) => projects.find(p => p.name === defaultProject);

export function groupTasks(decisions: Decision[], choices: Record<string, Choice>, projects: Project[], threads: {id: string; workspaceId: string}[], settings: Settings) {
  const groups = noGroups();
  const byDefault = defaultIn(projects, settings);

  for (const {ticket, action, why} of decisions) {
    const choice = choices[ticket.id] ?? {};
    const card = threads.find(t => t.id === choice.threadId);
    const projectId = card?.workspaceId ?? choice.projectId ?? byDefault?.id ?? '';
    const project = projects.find(p => p.id === projectId);
    // On a card, the reason not to start says nothing: its status in Notion does.
    const state = card && action === 'skip' ? ticket.status || why : why;

    groups[card ? 'board' : GROUPS[action]].push({
      id: ticket.id,
      title: ticket.title,
      url: ticket.url,
      // A database just taken out of the settings has tasks here until the check ends.
      detail: `${settings.databases[ticket.kind]?.label ?? 'Task'} · ${state}`,
      projectId,
      projectName: project?.name ?? choice.projectName ?? settings.defaultProject,
      missing: !project,
      ...(card ? {threadId: card.id} : {}),
    });
  }

  return groups;
}

/** The buttons to draw, and who holds the free places: a project keeps its own until it has no task left. */
export function buttonsFor(start: Task[], held: string[], defaultId?: string) {
  const buttons = new Map<string, {name: string; count: number}>();

  for (const {projectId, projectName: name, missing} of start) {
    if (!missing) buttons.set(projectId, {name, count: (buttons.get(projectId)?.count ?? 0) + 1});
  }

  const others = [...buttons.keys()].filter(id => id !== defaultId);
  const places = [...held.filter(id => others.includes(id)), ...others.filter(id => !held.includes(id))].slice(0, FREE_PLACES);
  for (const id of others) if (!places.includes(id)) buttons.delete(id);
  return {places, buttons};
}
