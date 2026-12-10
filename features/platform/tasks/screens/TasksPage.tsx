import Link from 'next/link';
import { q, currentCommunity } from '../../lib/server';
import { label, when } from '../../lib/format';
import { NOT_FOR_ROLE } from '../../lib/clinical';
import { Page, Section, Row, Empty, Meta, Title, CommunityTabs, Tabs } from '../../components/ui';
import { ClinicalAction } from '../../components/ClinicalAction';

type Task = { id: string; kind: string; title: string; detail: string; status: string; ownerRole: string; dueAt: string | null; escalateAt: string | null; resident: { id: string; firstName: string; lastName: string } | null; assignee: { name: string } | null };

/** The staff inbox. Escalations and notifications are tasks here, never sent messages. */
export default async function TasksPage({ searchParams }: { searchParams?: Promise<{ community?: string; show?: string }> }) {
  const params = (await searchParams) ?? {};
  const { community, communities } = await currentCommunity(params.community);
  if (!community) return <Page title="Tasks"><Empty>No community is assigned to you yet.</Empty></Page>;
  // The inbox opens on your own work. Findings (raised by the checking rules) are kept apart so they never bury a nurse's tasks.
  const show = ['mine', 'care', 'findings', 'all'].includes(params.show ?? '') ? params.show! : 'mine';
  const me = (await q<{ authenticatedItem: { id: string } | null }>(`query Me { authenticatedItem { ... on User { id } } }`).catch(() => null))?.authenticatedItem?.id ?? '';
  const open = { community: { id: { equals: community.id } }, status: { in: ['open', 'in_progress'] } };
  const WHERE: Record<string, object> = {
    mine: { ...open, assignee: { id: { equals: me } }, kind: { not: { equals: 'finding' } } },
    care: { ...open, kind: { not: { equals: 'finding' } } },
    findings: { ...open, kind: { equals: 'finding' } },
    all: open,
  };
  const data = await q<{ tasks: Task[]; mine: number; care: number; findings: number; all: number }>(`query T($w: TaskWhereInput!, $mine: TaskWhereInput!, $care: TaskWhereInput!, $findings: TaskWhereInput!, $all: TaskWhereInput!) {
    tasks(where: $w, orderBy: [{ dueAt: asc }, { createdAt: asc }], take: 100) { id kind title detail status ownerRole dueAt escalateAt resident { id firstName lastName } assignee { name } }
    mine: tasksCount(where: $mine) care: tasksCount(where: $care) findings: tasksCount(where: $findings) all: tasksCount(where: $all)
  }`, { w: WHERE[show], ...WHERE }).catch(() => null);
  if (!data) return <Page title="Tasks"><Empty>{NOT_FOR_ROLE('the task inbox')}</Empty></Page>;
  const tz = community.timeZone;
  const now = Date.now();
  return (
    <Page title="Tasks">
      <CommunityTabs communities={communities} active={community.slug} path="/dashboard/platform/tasks" />
      <Tabs active={show} items={[['mine', 'Mine'], ['care', 'Everyone\'s tasks'], ['findings', 'Findings'], ['all', 'All']].map(([key, text]) => ({ key, label: text, href: `/dashboard/platform/tasks?community=${community.slug}&show=${key}`, count: (data as any)[key] as number }))} />
      <Section title={`${(data as any)[show]} open${(data as any)[show] > data.tasks.length ? ` · the ${data.tasks.length} due first` : ''}`}>
        {data.tasks.length ? data.tasks.map(t => {
          const late = t.dueAt && new Date(t.dueAt).getTime() < now;
          const escalated = t.escalateAt && new Date(t.escalateAt).getTime() < now;
          return (
            <Row key={t.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                <Title status={late ? 'overdue' : null}>{t.title}</Title>
                <Meta>{label(t.kind)}{t.resident ? <> · <Link className="underline" href={`/dashboard/platform/clinical/${t.resident.id}?community=${community.slug}`}>{t.resident.firstName} {t.resident.lastName}</Link></> : null}{t.dueAt ? ` · due ${when(t.dueAt, tz)}` : ''}{t.assignee ? ` · ${t.assignee.name}` : t.ownerRole ? ` · ${t.ownerRole}` : ''}{escalated ? ' · escalated to the owner role' : ''}</Meta>
                {t.detail ? <Meta>{t.detail}</Meta> : null}
              </div>
              <ClinicalAction op="task.complete" input={{ taskId: t.id }}>Done</ClinicalAction>
            </Row>
          );
        }) : <Empty>Nothing is waiting.</Empty>}
      </Section>
    </Page>
  );
}
