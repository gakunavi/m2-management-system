'use client';

import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { FormFieldDef } from '@/types/config';

interface LinkWithDefaults {
  businessId: number;
  projectDefaultFields?: { key: string; value: string | null }[];
}

interface Props {
  id: string;
  field: FormFieldDef;
  value: string;
  onChange: (value: unknown) => void;
  formData: Record<string, unknown>;
}

/**
 * 代理店ごとの基本を初期値にする選択項目（報酬の型など）。
 *
 * 代理店を選ぶと、その代理店の基本の値が入る。別の値を選べば「この案件だけの設定」。
 * 保存時の最終的な判定はサーバー（src/lib/derived-fields.ts）がするので、
 * ここは初期値を入れることと、今どちらなのかを見せることだけをする。
 */
export function PartnerDefaultSelectField({ id, field, value, onChange, formData }: Props) {
  const rule = field.partnerDefault!;
  const partnerId = typeof formData.partnerId === 'number' ? formData.partnerId : null;
  const businessId = typeof formData.businessId === 'number' ? formData.businessId : null;

  const { data: links, isFetched } = useQuery<LinkWithDefaults[]>({
    queryKey: ['partner-business-links', partnerId],
    queryFn: async () => {
      const res = await fetch(`/api/v1/partners/${partnerId}/business-links`);
      if (!res.ok) throw new Error('代理店の設定の取得に失敗しました');
      const json = (await res.json()) as { data: LinkWithDefaults[] };
      return json.data;
    },
    enabled: partnerId !== null,
  });

  const ready = partnerId === null || isFetched;
  const base =
    partnerId === null
      ? null
      : links
          ?.find((l) => l.businessId === businessId)
          ?.projectDefaultFields?.find((f) => f.key === rule.fieldKey)?.value ?? null;

  // 代理店を選び直したときだけ基本の値を入れる。手で別の値にしてある案件は動かさない
  // （空、または前の代理店の基本のままのときだけ入れ替える）。
  // 開いた時点の代理店では入れない——編集画面を開いただけで値が変わらないように。
  const appliedPartner = useRef<number | null>(partnerId);
  const appliedBase = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (appliedPartner.current !== partnerId) {
      const followsBase = !value || value === appliedBase.current;
      if (followsBase && base && base !== value) onChange(base);
      appliedPartner.current = partnerId;
    }
    appliedBase.current = base;
  }, [ready, partnerId, base, value, onChange]);

  // 保存済みの印は「値を変えていない間」だけ効く。基本と同じ値で印が付いている案件
  // （手で選んだあとに代理店の基本が同じ値になった）を、一覧・詳細と同じ表示にするため
  const savedAsOverride = formData[rule.overrideFlagFormKey] === true;
  const isOverride = !!value && (value !== base || savedAsOverride);

  return (
    <div className="space-y-1">
      <Select
        value={value || undefined}
        onValueChange={(v) => onChange(v)}
        disabled={field.disabled === true}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder={field.placeholder ?? '選択してください'} />
        </SelectTrigger>
        <SelectContent>
          {field.options?.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {ready && partnerId !== null && (
        <p className="text-xs text-muted-foreground">
          {!base && '代理店の基本は未設定'}
          {base && !isOverride && '代理店の基本どおり'}
          {base && isOverride && (
            <>
              この案件だけの設定（代理店の基本: {base}）
              {value !== base && (
                <button
                  type="button"
                  className="ml-2 underline hover:text-foreground"
                  onClick={() => onChange(base)}
                >
                  基本に戻す
                </button>
              )}
            </>
          )}
        </p>
      )}
    </div>
  );
}
