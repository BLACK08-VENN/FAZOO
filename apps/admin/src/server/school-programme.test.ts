import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./storage', () => ({ signDownloadUrl: vi.fn(async () => 'https://signed.example/photo') }));

import { signDownloadUrl } from './storage';
import {
  JOB_SELECT,
  PROGRAMME_ROW_CEILING,
  agencyByJob,
  coverageByRegion,
  countVisitOutcomes,
  daysUntil,
  engagedOn,
  filterJobs,
  formatDay,
  hasFilters,
  loadProgramme,
  nextScheduledDate,
  nairobiCalendarDate,
  nairobiToday,
  outcomesByMonth,
  programmePhotoUrl,
  resolvedOn,
  scheduledItems,
  sortJobs,
  stageCounts,
  summarizeProgramme,
  type ProgrammeJob,
  type ProgrammeVisit,
} from './school-programme';

const TODAY = '2026-12-07';
const NO_FILTERS = { view: 'all', stage: null, region: null, from: null, to: null, query: null } as const;

function job(overrides: Partial<ProgrammeJob> = {}): ProgrammeJob {
  return {
    id: 'job-1',
    school_id: 'school-1',
    name: 'Sample Primary School',
    region: 'Nairobi',
    stage: 'engaged',
    is_per_grade: false,
    copies_requested: null,
    // 2026-12-07T05:30:00Z is 08:30 on 7 Dec in Nairobi.
    created_at: '2026-12-07T05:30:00.000Z',
    due_date: null,
    follow_up_date: null,
    latest_visit_id: null,
    approved_by_school_at: null,
    document_received_at: null,
    formatted_at: null,
    dispatched_at: null,
    received_at: null,
    completed_at: null,
    stage_updated_at: '2026-12-07T05:30:00.000Z',
    ...overrides,
  };
}

function visit(overrides: Partial<ProgrammeVisit> = {}): ProgrammeVisit {
  return {
    id: 'visit-1',
    school_id: 'school-1',
    visit_date: '2026-12-01',
    outcome: 'pending',
    follow_up_date: null,
    agency: 'veda',
    declined_reason_code: null,
    selfie_photo_path: null,
    contact_person_name: null,
    contact_person_role: null,
    ...overrides,
  };
}

describe('Nairobi calendar helpers', () => {
  it('uses the Africa/Nairobi date, not the UTC date', () => {
    expect(nairobiToday(new Date('2026-12-07T20:59:00Z'))).toBe('2026-12-07');
    expect(nairobiToday(new Date('2026-12-07T21:00:00Z'))).toBe('2026-12-08');
  });

  it('converts instants to Nairobi calendar dates and rejects unreadable ones', () => {
    expect(nairobiCalendarDate('2026-10-31T21:30:00Z')).toBe('2026-11-01');
    expect(nairobiCalendarDate(null)).toBeNull();
    expect(nairobiCalendarDate('not a date')).toBeNull();
  });

  it('formats and compares dates', () => {
    expect(formatDay('2026-09-12')).toBe('12 Sep 2026');
    expect(formatDay(null)).toBe('—');
    expect(formatDay('12/09/2026')).toBe('—');
    expect(daysUntil('2026-12-10', TODAY)).toBe(3);
    expect(daysUntil('2026-12-05', TODAY)).toBe(-2);
    expect(daysUntil('bad', TODAY)).toBeNull();
  });
});

describe('outcome bands', () => {
  it('treats completed, declined and cancelled as historical and everything else as active', () => {
    const historical = ['completed', 'declined', 'cancelled'];
    const active = [
      'engaged',
      'booklist_offered',
      'document_received',
      'formatted',
      'pending_school_approval',
      'school_approved',
      'in_production',
      'dispatched',
      'received',
      'on_hold',
    ];
    for (const stage of historical) {
      expect(filterJobs([job({ stage })], { ...NO_FILTERS, view: 'historical' })).toHaveLength(1);
      expect(filterJobs([job({ stage })], { ...NO_FILTERS, view: 'active' })).toHaveLength(0);
    }
    for (const stage of active) {
      expect(filterJobs([job({ stage })], { ...NO_FILTERS, view: 'active' })).toHaveLength(1);
      expect(filterJobs([job({ stage })], { ...NO_FILTERS, view: 'historical' })).toHaveLength(0);
    }
  });

  it('prefers a follow-up date over the delivery target and ignores malformed dates', () => {
    expect(nextScheduledDate(job({ follow_up_date: '2026-12-10', due_date: '2026-12-20' }))).toEqual({
      date: '2026-12-10',
      kind: 'follow_up',
    });
    expect(nextScheduledDate(job({ due_date: '2026-12-20' }))).toEqual({
      date: '2026-12-20',
      kind: 'due',
    });
    expect(nextScheduledDate(job({ follow_up_date: 'tomorrow', due_date: null }))).toBeNull();
  });

  it('lists dated active engagements soonest first and flags those past their date', () => {
    const items = scheduledItems(
      [
        job({ id: 'late', name: 'Late', stage: 'on_hold', follow_up_date: '2026-12-01' }),
        job({ id: 'soon', name: 'Soon', stage: 'on_hold', follow_up_date: '2026-12-08' }),
        job({ id: 'later', name: 'Later', stage: 'school_approved', due_date: '2026-12-15' }),
        job({ id: 'undated', name: 'Undated', stage: 'engaged' }),
        job({ id: 'done', name: 'Done', stage: 'completed', follow_up_date: '2026-12-09' }),
      ],
      TODAY,
    );
    expect(items.map((item) => item.job.id)).toEqual(['late', 'soon', 'later']);
    expect(items.map((item) => item.overdue)).toEqual([true, false, false]);
    expect(items.map((item) => item.kind)).toEqual(['follow_up', 'follow_up', 'due']);
  });
});

describe('summarizeProgramme', () => {
  it('counts distinct schools, outcomes, scheduled work and copies', () => {
    const summary = summarizeProgramme(
      [
        job({ id: 'a', school_id: 's1', stage: 'completed', copies_requested: 40, completed_at: '2026-11-20T10:00:00Z' }),
        job({ id: 'b', school_id: 's2', stage: 'declined' }),
        job({ id: 'c', school_id: 's3', stage: 'cancelled', copies_requested: 100 }),
        job({ id: 'd', school_id: 's4', stage: 'on_hold', follow_up_date: '2026-12-08', copies_requested: 60 }),
        job({ id: 'e', school_id: 's5', stage: 'on_hold', follow_up_date: TODAY, copies_requested: 20 }),
        job({ id: 'f', school_id: 's6', stage: 'on_hold', follow_up_date: '2026-12-03' }),
        job({ id: 'g', school_id: 's1', stage: 'engaged' }),
        job({ id: 'h', school_id: 's7', stage: 'in_production', due_date: '2026-12-25' }),
      ],
      [
        visit({ outcome: 'booklist_offered' }),
        visit({ id: 'v2', outcome: 'booklist_offered' }),
        visit({ id: 'v3', outcome: 'declined' }),
        visit({ id: 'v4', outcome: 'follow_up' }),
      ],
      TODAY,
    );

    // s1 is engaged twice but is one school.
    expect(summary.schoolsEngaged).toBe(7);
    expect(summary.historical).toBe(3);
    expect(summary.completed).toBe(1);
    expect(summary.declined).toBe(1);
    expect(summary.cancelled).toBe(1);
    expect(summary.active).toBe(5);
    // A date of today is still ahead; only a past date is overdue.
    expect(summary.scheduled).toBe(3);
    expect(summary.overdue).toBe(1);
    expect(summary.completionRate).toBe(33);
    // Copies a cancelled engagement asked for are not counted.
    expect(summary.copiesRequested).toBe(120);
    expect(summary.visits).toEqual({ total: 4, offered: 2, declined: 1, followUp: 1, pending: 0 });
  });

  it('reports an empty programme without dividing by zero', () => {
    expect(summarizeProgramme([], [], TODAY)).toEqual({
      schoolsEngaged: 0,
      historical: 0,
      completed: 0,
      declined: 0,
      cancelled: 0,
      active: 0,
      scheduled: 0,
      overdue: 0,
      completionRate: 0,
      copiesRequested: 0,
      visits: { total: 0, offered: 0, declined: 0, followUp: 0, pending: 0 },
    });
  });

  it('counts pending and unknown visit outcomes as having no answer yet', () => {
    expect(countVisitOutcomes([visit(), visit({ outcome: 'something-new' })])).toEqual({
      total: 2,
      offered: 0,
      declined: 0,
      followUp: 0,
      pending: 2,
    });
  });
});

describe('breakdowns', () => {
  it('orders the pipeline by journey and skips empty stages', () => {
    const counts = stageCounts([
      job({ stage: 'completed' }),
      job({ stage: 'completed' }),
      job({ stage: 'engaged' }),
      job({ stage: 'in_production' }),
    ]);
    expect(counts.map((entry) => entry.stage)).toEqual(['engaged', 'in_production', 'completed']);
    expect(counts.map((entry) => entry.count)).toEqual([1, 1, 2]);
    expect(counts.every((entry) => entry.label.length > 0)).toBe(true);
  });

  it('counts each school once per region and groups schools without a region', () => {
    const coverage = coverageByRegion([
      job({ school_id: 's1', region: 'Kiambu', stage: 'completed' }),
      job({ school_id: 's1', region: 'Kiambu', stage: 'engaged' }),
      job({ school_id: 's2', region: 'Kiambu', stage: 'engaged' }),
      job({ school_id: 's3', region: 'Nairobi', stage: 'completed' }),
      job({ school_id: 's4', region: '  ', stage: 'engaged' }),
      job({ school_id: 's5', region: null, stage: 'declined' }),
    ]);
    expect(coverage).toEqual([
      { region: 'Kiambu', schools: 2, completed: 1, active: 2 },
      { region: 'Region not recorded', schools: 2, completed: 0, active: 1 },
      { region: 'Nairobi', schools: 1, completed: 1, active: 0 },
    ]);
  });

  it('buckets starts and completions by Nairobi month for the twelve months to date', () => {
    const points = outcomesByMonth(
      [
        job({ id: 'dec', created_at: '2026-12-07T05:30:00Z', stage: 'completed', completed_at: '2026-12-07T05:30:00Z' }),
        // 31 Oct 22:30 UTC is already 1 Nov in Nairobi.
        job({ id: 'nov', created_at: '2026-10-31T22:30:00Z' }),
        job({ id: 'last-year', created_at: '2025-11-15T08:00:00Z' }),
        job({ id: 'future', created_at: '2027-01-02T08:00:00Z' }),
      ],
      TODAY,
    );
    expect(points).toHaveLength(12);
    expect(points[0]?.month).toBe('2026-01');
    expect(points[11]?.month).toBe('2026-12');
    const byMonth = new Map(points.map((point) => [point.month, point]));
    expect(byMonth.get('2026-11')).toMatchObject({ label: 'Nov', engaged: 1, completed: 0 });
    expect(byMonth.get('2026-12')).toMatchObject({ label: 'Dec', engaged: 1, completed: 1 });
    expect(byMonth.get('2026-10')).toMatchObject({ engaged: 0 });
  });

  it('resolves the covering agency from the visit each job points at', () => {
    const agencies = agencyByJob(
      [job({ id: 'a', latest_visit_id: 'v1' }), job({ id: 'b', latest_visit_id: 'missing' }), job({ id: 'c' })],
      [visit({ id: 'v1', agency: 'ael' })],
    );
    expect(agencies.get('a')).toBe('ael');
    expect(agencies.get('b')).toBeNull();
    expect(agencies.get('c')).toBeNull();
  });
});

describe('school list filtering and ordering', () => {
  const jobs = [
    job({ id: 'done', name: 'Alpha Primary', region: 'Nairobi', stage: 'completed', created_at: '2026-10-01T09:00:00Z', completed_at: '2026-11-01T09:00:00Z' }),
    job({ id: 'hold', name: 'Beta Academy', region: 'Kiambu', stage: 'on_hold', follow_up_date: '2026-12-09', created_at: '2026-10-02T09:00:00Z' }),
    job({ id: 'due', name: 'Gamma School', region: null, stage: 'school_approved', due_date: '2026-12-08', created_at: '2026-11-20T09:00:00Z' }),
    job({ id: 'open', name: 'Delta Secondary', region: 'Nairobi', stage: 'engaged', created_at: '2026-12-05T09:00:00Z' }),
  ];
  const none = { ...NO_FILTERS };

  it('keeps only dated active engagements in the scheduled view', () => {
    expect(filterJobs(jobs, { ...none, view: 'upcoming' }).map((row) => row.id)).toEqual([
      'hold',
      'due',
    ]);
  });

  it('applies stage, region, date and name filters together', () => {
    expect(filterJobs(jobs, { ...none, stage: 'engaged' }).map((row) => row.id)).toEqual(['open']);
    expect(filterJobs(jobs, { ...none, region: 'Region not recorded' }).map((row) => row.id)).toEqual([
      'due',
    ]);
    expect(filterJobs(jobs, { ...none, from: '2026-11-01' }).map((row) => row.id)).toEqual([
      'due',
      'open',
    ]);
    expect(filterJobs(jobs, { ...none, to: '2026-10-15' }).map((row) => row.id)).toEqual([
      'done',
      'hold',
    ]);
    expect(filterJobs(jobs, { ...none, query: '  aCaDeMy ' }).map((row) => row.id)).toEqual(['hold']);
    expect(
      filterJobs(jobs, { ...none, view: 'historical', region: 'Kiambu' }),
    ).toEqual([]);
  });

  it('reads scheduled work soonest first and other views most recent first', () => {
    const upcoming = filterJobs(jobs, { ...none, view: 'upcoming' });
    expect(sortJobs(upcoming, 'upcoming').map((row) => row.id)).toEqual(['due', 'hold']);
    // Ordering never widens the set: undated and finished work sorts after dated work.
    expect(sortJobs(jobs, 'upcoming').map((row) => row.id)).toEqual(['due', 'hold', 'done', 'open']);
    expect(sortJobs(jobs, 'all').map((row) => row.id)).toEqual(['open', 'due', 'hold', 'done']);
  });

  it('knows when any filter is narrowing the list', () => {
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, view: 'upcoming' })).toBe(true);
    expect(hasFilters({ ...NO_FILTERS, region: 'Nairobi' })).toBe(true);
  });

  it('reports when an engagement started and, once closed, when it was resolved', () => {    expect(engagedOn(job())).toBe('2026-12-07');
    expect(resolvedOn(job({ stage: 'engaged' }))).toBeNull();
    expect(resolvedOn(job({ stage: 'completed', completed_at: '2026-11-01T09:00:00Z' }))).toBe('2026-11-01');
    expect(
      resolvedOn(job({ stage: 'cancelled', stage_updated_at: '2026-11-02T09:00:00Z' })),
    ).toBe('2026-11-02');
  });
});

describe('loadProgramme', () => {
  type Row = Record<string, unknown>;

  function fakeClient(jobs: Row[], visits: Row[]) {
    const calls: Array<{ table: string; from: number; to: number }> = [];
    const paged = (table: string, rows: Row[]) => {
      const state = { table, from: 0, to: 0, error: null as null | { message: string } };
      const chain = {
        select: () => chain,
        order: () => chain,
        range: (from: number, to: number) => {
          calls.push({ table, from, to });
          return Promise.resolve({ data: rows.slice(from, to + 1), error: state.error });
        },
      };
      return chain;
    };
    return {
      calls,
      from: (table: string) => {
        if (table === 'booklist_jobs') return paged(table, jobs);
        if (table === 'school_visits') return paged(table, visits);
        throw new Error(`Unexpected table ${table}`);
      },
    };
  }

  const rawJob = (index: number): Row => ({
    id: `job-${index}`,
    school_id: `school-${index}`,
    stage: 'engaged',
    is_per_grade: false,
    copies_requested: null,
    created_at: '2026-12-01T00:00:00Z',
    due_date: null,
    follow_up_date: null,
    latest_visit_id: null,
    approved_by_school_at: null,
    document_received_at: null,
    formatted_at: null,
    dispatched_at: null,
    received_at: null,
    completed_at: null,
    stage_updated_at: '2026-12-01T00:00:00Z',
    veda_schools: { id: `school-${index}`, name: `School ${index}`, region: 'Nairobi' },
  });

  it('reads past the single-response cap by paging in a stable order', async () => {
    const rows = Array.from({ length: 1005 }, (_, index) => rawJob(index));
    const client = fakeClient(rows, []);
    const data = await loadProgramme(client as never);

    expect(data.jobs).toHaveLength(1005);
    expect(data.truncated).toBe(false);
    expect(data.jobs[0]).toMatchObject({ name: 'School 0', region: 'Nairobi' });
    expect(data.jobs[0]).not.toHaveProperty('veda_schools');
    expect(client.calls.filter((call) => call.table === 'booklist_jobs')).toEqual([
      { table: 'booklist_jobs', from: 0, to: 999 },
      { table: 'booklist_jobs', from: 1000, to: 1999 },
    ]);
  });

  it('flags, rather than hides, a programme larger than the row ceiling', async () => {
    const rows = Array.from({ length: PROGRAMME_ROW_CEILING + 1 }, (_, index) => rawJob(index));
    const client = fakeClient(rows, []);
    const data = await loadProgramme(client as never);

    expect(data.jobs).toHaveLength(PROGRAMME_ROW_CEILING);
    expect(data.truncated).toBe(true);
  });

  it('surfaces a failed read instead of reporting an empty programme', async () => {
    const client = {
      from: () => ({
        select: () => ({ order: () => ({ order: () => ({ range: () => Promise.resolve({ data: null, error: { message: 'permission denied' } }) }) }) }),
      }),
    };
    await expect(loadProgramme(client as never)).rejects.toThrow('permission denied');
  });

  it('selects only structured columns and never ambassador identity', () => {
    for (const column of ['brand_ambassador_id', 'owner_ba_id', 'follow_up_notes', 'notes', 'cancelled_reason']) {
      expect(JOB_SELECT).not.toContain(column);
    }
  });
});

describe('evidence', () => {
  it('signs a gate photo with the caller session so storage RLS still applies', async () => {
    const session = { marker: 'session' };
    const url = await programmePhotoUrl(session as never, 'org/user/selfie.jpg');
    expect(url).toBe('https://signed.example/photo');
    expect(signDownloadUrl).toHaveBeenCalledWith(
      'daily-log-photos',
      'org/user/selfie.jpg',
      { expiresInSeconds: 300 },
      session,
    );
  });
});
