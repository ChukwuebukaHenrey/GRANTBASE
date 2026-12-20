const actions = {
  daily: null,
  draft: 'Review listing',
  in_review: 'Review listing',
  published: 'Review listing',
  quarantined: 'Review quarantined listings',
  registrations: 'Open registration checks',
  stale: 'Open re-check queue',
  rules: 'Open eligibility reviews',
  reports: 'Open reports',
  submissions: 'Open submissions',
  source_leads: 'Open collected leads',
  source_feeds: 'Open source feeds',
  hackathons: 'Review hackathons',
} as const;

type Queue = keyof typeof actions;
type Priority = 'high' | 'normal' | 'low';
type DailyItem = {
  kind: string;
  title: string;
  detail: string;
  queue: Queue;
  priority: Priority;
  cycle_id?: string;
  external_id?: string;
  due_at?: string;
};

const cycleId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const externalId = /^[a-zA-Z0-9_-]{1,128}$/;
const reviewTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const priorities = { high: 0, normal: 1, low: 2 };
const operations = new Set(['link', 'service', 'backup', 'monitoring', 'reports']);

function record(data: unknown): data is Record<string, unknown> {
  return data !== null && typeof data === 'object' && !Array.isArray(data);
}

function validDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function readItem(value: unknown): DailyItem | null {
  if (!record(value)) return null;
  const { kind, title, detail, queue, priority, cycle_id, external_id, due_at } = value;
  if (typeof kind !== 'string' || typeof title !== 'string' || !title.trim() || typeof detail !== 'string' ||
      typeof queue !== 'string' || !Object.hasOwn(actions, queue) ||
      (priority !== 'high' && priority !== 'normal' && priority !== 'low')) return null;
  if (cycle_id != null && (typeof cycle_id !== 'string' || !cycleId.test(cycle_id))) return null;
  if (external_id != null && (typeof external_id !== 'string' || !externalId.test(external_id))) return null;
  if (due_at != null && !validDate(due_at)) return null;
  return {
    kind, title, detail, queue: queue as Queue, priority,
    cycle_id: cycle_id?.toLowerCase(), external_id: external_id ?? undefined, due_at: due_at ?? undefined,
  };
}

export function readDailyReview(value: unknown) {
  if (!record(value) || !validDate(value.generated_at) || !Array.isArray(value.items)) return null;
  const items: DailyItem[] = [];
  for (const row of value.items) {
    const item = readItem(row);
    if (!item) return null;
    items.push(item);
  }
  return { generatedAt: value.generated_at, items };
}

function time(value: string) {
  const element = document.createElement('time');
  element.dateTime = value;
  element.textContent = reviewTime.format(Date.parse(value)) + ' WAT';
  return element;
}

export function renderDailyReview(
  box: HTMLElement,
  review: NonNullable<ReturnType<typeof readDailyReview>>,
  select: (item: DailyItem) => void,
) {
  const status = box.querySelector<HTMLElement>('[role=status]')!;
  const count = review.items.length;
  status.replaceChildren(count ? `${count} ${count === 1 ? 'item' : 'items'} to review.` : 'No items need review right now.',
    ' Updated ', time(review.generatedAt), '.');

  const groups = {
    reviews: { title: 'Listing reviews', items: [] as DailyItem[] },
    operations: { title: 'Alerts and operations', items: [] as DailyItem[] },
    leads: { title: 'New opportunities', items: [] as DailyItem[] },
  };
  for (const item of review.items) {
    if (item.cycle_id && !operations.has(item.kind)) groups.reviews.items.push(item);
    else if (['submissions', 'source_leads', 'hackathons'].includes(item.queue)) groups.leads.items.push(item);
    else groups.operations.items.push(item);
  }
  for (const [key, group] of Object.entries(groups)) {
    if (!group.items.length) continue;
    const section = document.createElement('section');
    section.className = 'daily-group';
    const heading = document.createElement('h2');
    heading.id = 'daily-' + key;
    heading.textContent = group.title;
    section.setAttribute('aria-labelledby', heading.id);
    const list = document.createElement('ul');
    list.className = 'daily-items';
    group.items.sort((a, b) => priorities[a.priority] - priorities[b.priority]);
    for (const item of group.items) {
      const card = document.createElement('li');
      card.className = 'daily-item';
      const name = document.createElement('h3');
      name.textContent = item.title;
      const content = document.createElement('div');
      content.append(name);
      if (item.priority === 'high') {
        const badge = Object.assign(document.createElement('span'), { className: 'daily-priority', textContent: 'High priority' });
        content.prepend(badge);
      }
      if (item.detail) content.append(Object.assign(document.createElement('p'), { textContent: item.detail }));
      if (item.due_at) {
        const due = document.createElement('p');
        due.append('Due ', time(item.due_at));
        content.append(due);
      }
      card.append(content);
      const action = item.cycle_id ? 'Review listing' : item.external_id && item.queue === 'hackathons' ? 'Review event' : actions[item.queue];
      if (action) {
        const button = Object.assign(document.createElement('button'), { type: 'button', className: 'btn secondary', textContent: action });
        button.setAttribute('aria-label', `${action} · ${item.title}`);
        button.onclick = () => select(item);
        card.append(button);
      }
      list.append(card);
    }
    section.append(heading);
    if (group.items.some(item => item.queue === 'hackathons')) {
      const source = document.createElement('p');
      source.className = 'daily-credit';
      const link = Object.assign(document.createElement('a'), {
        href: 'https://hackathons.hackclub.com/', textContent: 'Hack Club Hackathons', target:'_blank', rel:'noopener noreferrer',
      });
      source.append('Event leads from ', link, '.');
      section.append(source);
    }
    section.append(list);
    box.append(section);
  }
}
