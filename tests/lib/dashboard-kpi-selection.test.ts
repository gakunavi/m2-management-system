import { describe, it, expect } from 'vitest';
import { resolveSelectedKpiKey } from '@/lib/dashboard-kpi-selection';

const LIGHT = [
  { key: 'revenue', isPrimary: true },
  { key: 'units', isPrimary: false },
];
const LOCA = [
  { key: 'units', isPrimary: false },
  { key: 'reward_amount', isPrimary: true },
  { key: 'expected_units_firm', isPrimary: false },
];

describe('resolveSelectedKpiKey', () => {
  it('何も選んでいなければ主 KPI', () => {
    expect(resolveSelectedKpiKey(LOCA, null, 7)).toBe('reward_amount');
  });

  it('主 KPI の印が無い事業では先頭', () => {
    expect(resolveSelectedKpiKey([{ key: 'a', isPrimary: false }, { key: 'b', isPrimary: false }], null, 1)).toBe('a');
  });

  it('同じ事業で選んだタブはそのまま効く', () => {
    expect(resolveSelectedKpiKey(LOCA, { businessId: 7, key: 'expected_units_firm' }, 7)).toBe('expected_units_firm');
  });

  it('事業を切り替えたら、切り替え先に無いキーは持ち越さず主 KPI にする', () => {
    expect(resolveSelectedKpiKey(LOCA, { businessId: 5, key: 'revenue' }, 7)).toBe('reward_amount');
  });

  it('切り替え先に同じキーがあっても、別の事業で選んだものは持ち越さない', () => {
    expect(resolveSelectedKpiKey(LOCA, { businessId: 5, key: 'units' }, 7)).toBe('reward_amount');
    expect(resolveSelectedKpiKey(LIGHT, { businessId: 7, key: 'units' }, 5)).toBe('revenue');
  });

  it('選んだあとで定義から消えたキーは主 KPI に戻す', () => {
    expect(resolveSelectedKpiKey(LOCA, { businessId: 7, key: 'gone' }, 7)).toBe('reward_amount');
  });

  it('KPI 定義が無い・まだ読み込めていないときは空', () => {
    expect(resolveSelectedKpiKey([], { businessId: 7, key: 'units' }, 7)).toBe('');
    expect(resolveSelectedKpiKey([], null, 7)).toBe('');
  });
});
