import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// 代理店ユーザーが呼べる口の応答に、見せてはいけない設定・項目・値が入らないこと。
// 値は「応答のどこかに現れたら必ず分かる」ように、ほかと重ならない数字・文字にしている。

const { mockGetServerSession, mockPrisma, mockScope, mockBusinessIds, mockRewardEntries } = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockPrisma: {
    business: { count: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
    project: { count: vi.fn(), findMany: vi.fn() },
    businessStatusDefinition: { findMany: vi.fn() },
    movementTemplate: { findMany: vi.fn() },
    rewardStatement: { findMany: vi.fn() },
    partner: { findMany: vi.fn() },
  },
  mockScope: vi.fn(),
  mockBusinessIds: vi.fn(),
  mockRewardEntries: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: (...a: unknown[]) => mockGetServerSession(...a) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/prisma', () => ({ prisma: mockPrisma }));
vi.mock('@/lib/revenue-helpers', async () => ({
  ...(await vi.importActual<typeof import('@/lib/revenue-helpers')>('@/lib/revenue-helpers')),
  getBusinessPartnerScope: mockScope,
  getBusinessIdsForUser: mockBusinessIds,
}));
vi.mock('@/lib/reward-helpers', async () => ({
  ...(await vi.importActual<typeof import('@/lib/reward-helpers')>('@/lib/reward-helpers')),
  getRewardEntriesForPeriod: mockRewardEntries,
}));

import { GET as getBusinesses } from '@/app/api/v1/businesses/route';
import { GET as getSummary } from '@/app/api/v1/portal/summary/route';
import { GET as getPipeline } from '@/app/api/v1/portal/pipeline/route';
import { GET as getTrend } from '@/app/api/v1/portal/revenue-trend/route';
import { GET as getRanking } from '@/app/api/v1/portal/partner-ranking/route';
import { GET as getProjects } from '@/app/api/v1/portal/projects/route';
import { GET as getMovements } from '@/app/api/v1/portal/movements/route';
import { GET as getRewards } from '@/app/api/v1/portal/rewards/route';
import { GET as getReport } from '@/app/api/v1/reports/partner-monthly/route';

const MONTH = '2026-12';
const HIDDEN_VALUE = 7654321;
const HIDDEN_VALUE_2 = 8765432;

const businessConfig = {
  rewardConfig: {
    companyShare: { shotRate: 5.4321, shareBaseIsGmv: true, shotBaseField: 'secret_gmv' },
    defaults: { shot: { own: 3.2109 } },
  },
  projectFields: [
    { key: 'unit_count', label: '設置台数', type: 'number', sortOrder: 1, visibleToPartner: true, filterable: true },
    { key: 'secret_gmv', label: '秘密の取扱高', type: 'number', sortOrder: 2, visibleToPartner: false, filterable: true },
    { key: 'secret_folder', label: '秘密のフォルダ', type: 'url', sortOrder: 3 },
  ],
  customerFields: [{ key: 'secret_lo_no', label: '秘密の番号', type: 'text', sortOrder: 1, visibleToPartner: false }],
  kpiDefinitions: [
    { key: 'k_gmv', label: '秘密のKPI', unit: '円', aggregation: 'sum', sourceField: 'secret_gmv', statusFilter: null, dateField: 'projectExpectedCloseMonth', isPrimary: true, sortOrder: 0 },
    { key: 'k_units', label: '台数KPI', unit: '台', aggregation: 'sum', sourceField: 'unit_count', statusFilter: ['installed'], dateField: 'projectExpectedCloseMonth', isPrimary: false, sortOrder: 1 },
  ],
  revenueRecognition: { statusCode: 'installed', amountField: 'secret_gmv', dateField: 'projectExpectedCloseMonth' },
};

/** 応答に現れてはいけないもの（設定のキー・項目のキー・名前・値） */
const FORBIDDEN = [
  'businessConfig', 'rewardConfig', 'companyShare', 'shareBaseIsGmv', '5.4321', '3.2109',
  'secret_', '秘密の', 'k_gmv', String(HIDDEN_VALUE), String(HIDDEN_VALUE_2),
  String(HIDDEN_VALUE + HIDDEN_VALUE_2), 'sourceField', 'statusFilter',
];

const businessRow = {
  id: 3, businessCode: 'LOCA', businessName: 'ロケ営業', businessDescription: '社内向けの説明', businessConfig,
  businessIsActive: true, businessSortOrder: 1, version: 5,
  createdAt: new Date('2026-12-01T00:00:00Z'), updatedAt: new Date('2026-12-02T00:00:00Z'), createdBy: 1, updatedBy: 1,
};

const projectRow = (id: number, units: number, gmv: number) => ({
  id, businessId: 3, projectNo: `P-${id}`, partnerId: 100, projectAssignedUserId: 20,
  projectSalesStatus: 'installed', projectExpectedCloseMonth: MONTH, projectAssignedUserName: '担当',
  projectCustomData: { unit_count: units, secret_gmv: gmv, secret_folder: '秘密のURL' },
  updatedAt: new Date('2026-12-03T00:00:00Z'),
  business: { businessName: 'ロケ営業', businessConfig },
  customer: { customerName: '顧客' }, partner: { id: 100, partnerName: '代理店' }, assignedUser: { id: 20, userName: '担当' },
  movements: [
    {
      id: 1, movementStatus: 'pending', movementStartedAt: null, movementCompletedAt: null, movementNotes: null,
      template: { id: 9, stepNumber: 1, stepCode: 's1', stepName: '段階1' },
    },
  ],
});

const USERS = {
  partner_admin: { id: 10, role: 'partner_admin', partnerId: 100 },
  partner_staff: { id: 20, role: 'partner_staff', partnerId: 100 },
};
const login = (user: unknown) => mockGetServerSession.mockResolvedValue({ user });
const call = async (handler: (r: NextRequest) => Promise<Response>, url: string) => {
  const res = await handler(new NextRequest(new URL(url, 'http://localhost:3000')));
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) };
};
const expectNothingHidden = (text: string) => {
  for (const word of FORBIDDEN) expect(text, `「${word}」が応答に入っている`).not.toContain(word);
};

beforeEach(() => {
  vi.clearAllMocks();
  mockScope.mockResolvedValue([100]);
  mockBusinessIds.mockResolvedValue([3]);
  mockPrisma.business.count.mockResolvedValue(1);
  mockPrisma.business.findMany.mockResolvedValue([businessRow]);
  mockPrisma.business.findUnique.mockResolvedValue(businessRow);
  mockPrisma.project.count.mockResolvedValue(2);
  mockPrisma.project.findMany.mockImplementation(async () => [
    projectRow(1, 5, HIDDEN_VALUE),
    projectRow(2, 3, HIDDEN_VALUE_2),
  ]);
  mockPrisma.businessStatusDefinition.findMany.mockResolvedValue([
    { businessId: 3, statusCode: 'installed', statusLabel: '設置済', statusColor: '#000', statusSortOrder: 1, statusIsFinal: true, statusIsLost: false },
  ]);
  // 段階が、代理店に見せない項目に連動している場合
  mockPrisma.movementTemplate.findMany.mockResolvedValue([
    { id: 9, stepNumber: 1, stepCode: 's1', stepName: '段階1', stepLinkedFieldKey: 'secret_gmv' },
  ]);
  mockPrisma.rewardStatement.findMany.mockResolvedValue([]);
  mockPrisma.partner.findMany.mockResolvedValue([{ id: 100, partnerName: '代理店' }]);
  mockRewardEntries.mockResolvedValue([
    {
      projectNo: 'P-1', customerName: '顧客', partnerId: 100, sourcePartnerId: null, rewardKind: 'shot',
      entryType: 'direct', rewardAmount: 1000, baseAmount: HIDDEN_VALUE, rate: 3.2109,
    },
  ]);
});

const BOTH = ['partner_admin', 'partner_staff'] as const;
const ENDPOINTS: [string, (r: NextRequest) => Promise<Response>, string, readonly (keyof typeof USERS)[]][] = [
  ['businesses', getBusinesses, '/api/v1/businesses', BOTH],
  ['portal/summary', getSummary, `/api/v1/portal/summary?businessId=3&month=${MONTH}`, BOTH],
  ['portal/summary（全事業）', getSummary, `/api/v1/portal/summary?month=${MONTH}`, BOTH],
  ['portal/pipeline', getPipeline, `/api/v1/portal/pipeline?businessId=3&month=${MONTH}`, BOTH],
  ['portal/revenue-trend', getTrend, '/api/v1/portal/revenue-trend?businessId=3&year=2026', BOTH],
  ['portal/partner-ranking', getRanking, `/api/v1/portal/partner-ranking?businessId=3&month=${MONTH}`, ['partner_admin']],
  ['portal/projects', getProjects, '/api/v1/portal/projects?businessId=3', BOTH],
  ['portal/movements', getMovements, '/api/v1/portal/movements?businessId=3', BOTH],
  ['portal/rewards', getRewards, '/api/v1/portal/rewards?businessId=3', BOTH],
  ['reports/partner-monthly', getReport, `/api/v1/reports/partner-monthly?businessId=3&month=${MONTH}`, BOTH],
];

describe.each(ENDPOINTS)('代理店ユーザーの応答: %s', (_name, handler, url, roles) => {
  it.each(roles)('%s に、見せない設定・項目・値が入らない', async (role) => {
    login(USERS[role]);
    const { status, text } = await call(handler, url);
    expect(status).toBe(200);
    expectNothingHidden(text);
  });
});

describe('見せない KPI を名指ししても、集計値が出ない', () => {
  it.each([
    ['summary', getSummary, `/api/v1/portal/summary?businessId=3&month=${MONTH}&kpiKey=k_gmv`],
    ['pipeline', getPipeline, `/api/v1/portal/pipeline?businessId=3&month=${MONTH}&kpiKey=k_gmv`],
    ['partner-ranking', getRanking, `/api/v1/portal/partner-ranking?businessId=3&month=${MONTH}&kpiKey=k_gmv`],
    ['revenue-trend', getTrend, '/api/v1/portal/revenue-trend?businessId=3&year=2026&kpiKey=k_gmv'],
  ])('%s', async (_name, handler, url) => {
    login(USERS.partner_admin);
    const { status, text } = await call(handler, url);
    expect(status).toBe(200);
    expect(text).not.toContain(String(HIDDEN_VALUE + HIDDEN_VALUE_2));
    expect(text).not.toContain('秘密の');
  });
});

describe('見せる項目は今までどおり', () => {
  it('summary は見せる KPI の定義（画面が使う項目だけ）と集計値を返す', async () => {
    login(USERS.partner_admin);
    const { json } = await call(getSummary, `/api/v1/portal/summary?businessId=3&month=${MONTH}`);
    expect(json.data.kpiDefinitions).toEqual([{ key: 'k_units', label: '台数KPI', unit: '台', isPrimary: false, sortOrder: 1 }]);
    expect(json.data.kpiSummaries[0].current).toBe(8);
    expect(json.data.revenue.current).toBe(8);
  });

  it('projects は見せる項目の値を返す', async () => {
    login(USERS.partner_admin);
    const { json } = await call(getProjects, '/api/v1/portal/projects?businessId=3');
    expect(json.fieldDefinitions).toEqual([{ key: 'unit_count', label: '設置台数', type: 'number' }]);
    expect(json.data.map((p: { customFields: unknown }) => p.customFields)).toEqual([{ unit_count: 5 }, { unit_count: 3 }]);
  });
});

describe('絞り込みと並び替えは、見せる項目だけ受け付ける', () => {
  const filter = (key: string, value: string | number) => `filter%5BcustomField_${key}%5D=${value}`;
  const nos = (json: { data: { projectNo: string }[] }) => json.data.map((p) => p.projectNo);

  it('projects: 見せる項目では絞れる', async () => {
    login(USERS.partner_admin);
    const { json } = await call(getProjects, `/api/v1/portal/projects?businessId=3&${filter('unit_count', 5)}`);
    expect(nos(json)).toEqual(['P-1']);
    expect(json.meta.total).toBe(1);
  });

  it.each(['secret_gmv', 'secret_folder', 'not_defined'])('projects: %s での絞り込みは無視する', async (key) => {
    login(USERS.partner_admin);
    for (const value of [HIDDEN_VALUE, 999]) {
      const { json } = await call(getProjects, `/api/v1/portal/projects?businessId=3&${filter(key, value)}`);
      expect(json.meta.total).toBe(2);
    }
  });

  it('projects: 見せる項目では並び替えられる', async () => {
    login(USERS.partner_admin);
    const { json } = await call(getProjects, '/api/v1/portal/projects?businessId=3&sortBy=customData_unit_count&sortOrder=asc');
    expect(nos(json)).toEqual(['P-2', 'P-1']);
  });

  it.each(['asc', 'desc'])('projects: 見せない項目での並び替えは既定の順にする（%s）', async (order) => {
    login(USERS.partner_admin);
    const { json } = await call(getProjects, `/api/v1/portal/projects?businessId=3&sortBy=customData_secret_gmv&sortOrder=${order}`);
    expect(nos(json)).toEqual(['P-1', 'P-2']);
    expect(mockPrisma.project.findMany.mock.calls[0][0].orderBy).toEqual({ updatedAt: order });
  });

  it('projects: 同じキーでも、見せない事業の値は絞り込みに使わない', async () => {
    login(USERS.partner_admin);
    const other = {
      ...businessRow, id: 4,
      businessConfig: { projectFields: [{ key: 'secret_gmv', label: '別の事業では見せる', type: 'number', sortOrder: 1, visibleToPartner: true }] },
    };
    mockPrisma.business.findMany.mockResolvedValue([businessRow, other]);
    mockPrisma.project.findMany.mockResolvedValue([
      projectRow(1, 5, HIDDEN_VALUE),
      { ...projectRow(2, 3, HIDDEN_VALUE), businessId: 4, business: { businessName: '別', businessConfig: other.businessConfig } },
    ]);
    const { json } = await call(getProjects, `/api/v1/portal/projects?${filter('secret_gmv', HIDDEN_VALUE)}`);
    expect(nos(json)).toEqual(['P-2']);
  });

  it('movements: 見せる項目では絞れ、見せない項目での絞り込みは無視する', async () => {
    login(USERS.partner_admin);
    const total = async (q: string) => (await call(getMovements, `/api/v1/portal/movements?businessId=3&${q}`)).json.meta.total;
    expect(await total('customField_unit_count=5')).toBe(1);
    expect(await total(`customField_secret_gmv=${HIDDEN_VALUE}`)).toBe(2);
    expect(await total('customField_secret_gmv=999')).toBe(2);
  });
});

describe('社内ユーザーの応答は変えない', () => {
  it.each(['admin', 'staff'])('%s の businesses は設定ごと返す', async (role) => {
    login({ id: 1, role, partnerId: null });
    const { json } = await call(getBusinesses, '/api/v1/businesses');
    expect(json.data[0]).toEqual(JSON.parse(JSON.stringify(businessRow)));
  });

  it('admin の月次レポートは、代理店に見せない KPI も返す', async () => {
    login({ id: 1, role: 'admin', partnerId: null });
    const { json } = await call(getReport, `/api/v1/reports/partner-monthly?businessId=3&month=${MONTH}`);
    expect(json.data.kpiSummaries.map((k: { kpiKey: string }) => k.kpiKey)).toEqual(['k_gmv', 'k_units']);
    expect(json.data.totalAmount).toBe(HIDDEN_VALUE + HIDDEN_VALUE_2);
  });
});
