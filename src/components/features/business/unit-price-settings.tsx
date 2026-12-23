'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ProjectFieldDefinition } from '@/types/dynamic-fields';

interface BusinessData {
  id: number;
  version: number;
  businessConfig: { projectFields?: ProjectFieldDefinition[] } | null;
}

interface Props {
  entityId: number;
}

/** 項目キー → 選択肢 → 入力中の文字列 */
type Draft = Record<string, Record<string, string>>;

function toDraft(fields: ProjectFieldDefinition[]): Draft {
  const draft: Draft = {};
  for (const field of fields) {
    if (!field.autoFill) continue;
    const source = fields.find((f) => f.key === field.autoFill!.sourceField);
    const row: Record<string, string> = {};
    for (const option of source?.options ?? Object.keys(field.autoFill.values)) {
      const value = field.autoFill.values[option];
      row[option] = typeof value === 'number' ? String(value) : '';
    }
    draft[field.key] = row;
  }
  return draft;
}

/**
 * 型ごとの単価（自動入力の表）の設定。
 *
 * 案件で型を選ぶと、ここの単価が案件の単価に入る。表を変えて保存すると
 * 未確定の案件だけ新しい単価に入れ直され、収益確定済みの案件は動かない。
 * 対象の項目（autoFill を持つ案件項目）が無い事業では何も表示しない。
 */
export function UnitPriceSettings({ entityId }: Props) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Draft>({});

  const { data: businessData } = useQuery({
    queryKey: ['business', entityId],
    queryFn: () => apiClient.get<BusinessData>(`/businesses/${entityId}`),
    enabled: !!entityId,
  });

  const projectFields: ProjectFieldDefinition[] = businessData?.businessConfig?.projectFields ?? [];
  const autoFillFields = projectFields.filter((f) => f.autoFill);

  useEffect(() => {
    if (!businessData) return;
    setDraft(toDraft(businessData.businessConfig?.projectFields ?? []));
  }, [businessData]);

  if (autoFillFields.length === 0) return null;

  const handleSave = async () => {
    if (!businessData) return;

    const nextFields: ProjectFieldDefinition[] = [];
    for (const field of projectFields) {
      if (!field.autoFill) {
        nextFields.push(field);
        continue;
      }
      const values: Record<string, number> = {};
      for (const [option, raw] of Object.entries(draft[field.key] ?? {})) {
        if (raw.trim() === '') continue;
        const num = Number(raw);
        if (!Number.isFinite(num) || num < 0) {
          toast({ message: `「${option}」の単価は 0 以上の数値で入力してください`, type: 'error' });
          return;
        }
        values[option] = num;
      }
      nextFields.push({ ...field, autoFill: { ...field.autoFill, values } });
    }

    setSaving(true);
    try {
      await apiClient.patch(`/businesses/${entityId}`, {
        businessConfig: { projectFields: nextFields },
        version: businessData.version,
      });
      queryClient.invalidateQueries({ queryKey: ['business', entityId] });
      // 未確定の案件の単価・金額が入れ直されるので、案件まわりの表示も取り直す
      queryClient.invalidateQueries({ predicate: (q) => ['projects', 'project', 'dashboard'].includes(String(q.queryKey[0])) });
      toast({ message: '単価を保存しました。未確定の案件に反映しました', type: 'success' });
    } catch (error) {
      toast({ message: error instanceof Error ? error.message : '保存に失敗しました', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 border-b pb-6">
      <div>
        <h4 className="text-sm font-medium">型ごとの単価</h4>
        <p className="text-xs text-muted-foreground mt-1">
          案件で型を選ぶと、ここの単価が案件に自動で入ります（案件の画面では入力しません）。
          単価を変えて保存すると、<strong className="text-foreground">未確定の案件だけ</strong>新しい単価に入れ直します。
          収益確定済みの案件の金額は変わりません。
        </p>
      </div>

      {autoFillFields.map((field) => {
        const source = projectFields.find((f) => f.key === field.autoFill!.sourceField);
        return (
          <div key={field.key} className="pl-2 space-y-2">
            <p className="text-sm">
              {field.label}
              <span className="text-xs text-muted-foreground ml-2">
                （{source?.label ?? field.autoFill!.sourceField} で決まる・税別）
              </span>
            </p>
            {Object.keys(draft[field.key] ?? {}).map((option) => (
              <div key={option} className="flex items-center gap-2">
                <label className="text-sm w-40 shrink-0" htmlFor={`unit-price-${field.key}-${option}`}>
                  {option}
                </label>
                <Input
                  id={`unit-price-${field.key}-${option}`}
                  type="number"
                  min={0}
                  className="w-40"
                  value={draft[field.key]?.[option] ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      [field.key]: { ...prev[field.key], [option]: e.target.value },
                    }))
                  }
                />
                <span className="text-sm text-muted-foreground">円</span>
              </div>
            ))}
          </div>
        );
      })}

      <Button onClick={handleSave} disabled={saving} size="sm">
        {saving ? '保存中...' : '単価を保存'}
      </Button>
    </div>
  );
}
