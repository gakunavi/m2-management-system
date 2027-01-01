import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  getPartnerKpiDefinitions,
  getPartnerVisibleFieldKeys,
  isPartnerSortableCustomField,
  pickPartnerVisibleData,
  resolvePartnerKpiDefinition,
  toPartnerBusiness,
  toPartnerKpiDefinition,
} from '@/lib/partner-view';

const kpi = (key: string, sourceField: string | null, extra = {}) => ({
  key,
  label: key,
  unit: '円',
  aggregation: sourceField ? 'sum' : 'count',
  sourceField,
  statusFilter: ['installed'],
  dateField: 'projectExpectedCloseMonth',
  isPrimary: false,
  sortOrder: 0,
  ...extra,
});

const config = {
  projectFields: [
    { key: 'shown', label: '見せる', type: 'number', sortOrder: 1, visibleToPartner: true },
    { key: 'hidden', label: '見せない', type: 'number', sortOrder: 2, visibleToPartner: false },
    { key: 'unmarked', label: '印なし', type: 'number', sortOrder: 3 },
  ],
  kpiDefinitions: [
    kpi('k_hidden', 'hidden', { isPrimary: true }),
    kpi('k_shown', 'shown', { sortOrder: 1, cardLabel: '見出し' }),
    kpi('k_unmarked', 'unmarked', { sortOrder: 2 }),
    kpi('k_count', null, { sortOrder: 3 }),
  ],
};

describe('partner-view', () => {
  it('事業は id・コード・名前だけを選んで返す（ほかのキーは増えても出ない）', () => {
    const row = { id: 1, businessCode: 'X', businessName: '事業X', businessConfig: config, version: 3 };
    expect(toPartnerBusiness(row)).toEqual({ id: 1, businessCode: 'X', businessName: '事業X' });
  });

  it('見せる印の無い項目は見せない', () => {
    expect(Array.from(getPartnerVisibleFieldKeys(config))).toEqual(['shown']);
    expect(getPartnerVisibleFieldKeys(null).size).toBe(0);
  });

  it('見せない項目を集計元にする KPI は除き、主 KPI は残った中から選ぶ', () => {
    expect(getPartnerKpiDefinitions(config).map((k) => k.key)).toEqual(['k_shown', 'k_count']);
    expect(resolvePartnerKpiDefinition(config, null)?.key).toBe('k_shown');
    expect(resolvePartnerKpiDefinition(config, 'k_hidden')).toBeNull();
    expect(resolvePartnerKpiDefinition(config, 'k_count')?.key).toBe('k_count');
  });

  it('旧形式（revenueRecognition）でも、見せない項目が集計元なら KPI を出さない', () => {
    const legacy = (amountField: string) => ({
      projectFields: config.projectFields,
      revenueRecognition: { statusCode: 'won', amountField, dateField: 'projectExpectedCloseMonth' },
    });
    expect(getPartnerKpiDefinitions(legacy('hidden'))).toEqual([]);
    expect(getPartnerKpiDefinitions(legacy('shown'))).toHaveLength(1);
  });

  it('KPI 定義は画面が使う項目だけ', () => {
    const [shown] = getPartnerKpiDefinitions(config);
    expect(toPartnerKpiDefinition(shown)).toEqual({
      key: 'k_shown', label: 'k_shown', unit: '円', isPrimary: false, sortOrder: 1, cardLabel: '見出し',
    });
  });

  it('カスタム項目の値と並び替えは、見せる項目だけ', () => {
    const keys = getPartnerVisibleFieldKeys(config);
    expect(pickPartnerVisibleData({ shown: 1, hidden: 2 }, keys)).toEqual({ shown: 1 });
    expect(pickPartnerVisibleData(null, keys)).toEqual({});
    expect(isPartnerSortableCustomField('customData_shown', keys)).toBe(true);
    expect(isPartnerSortableCustomField('customData_hidden', keys)).toBe(false);
    expect(isPartnerSortableCustomField('customerLink_shown', keys)).toBe(false);
  });
});

describe('ドリフト検知', () => {
  it('ポータルの口は KPI 定義を直接読まない（partner-view を通す）', () => {
    const root = join(process.cwd(), 'src/app/api/v1/portal');
    const files = readdirSync(root, { recursive: true, encoding: 'utf-8' }).filter((f) => f.endsWith('route.ts'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(join(root, file), 'utf-8');
      expect(source, file).not.toMatch(/\bget(Primary)?KpiDefinitions?\b/);
    }
  });
});
