'use client';

import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { RewardSettingInput } from './reward-setting-input';
import { UnitPriceSettings } from './unit-price-settings';
import type { ProjectFieldDefinition } from '@/types/dynamic-fields';
import type { RewardSlots, RewardSetting } from '@/lib/reward-slots';
import type { CompanyShareConfig } from '@/lib/company-share';
import type { StatusDefinition } from '@/hooks/use-status-definitions';

// ============================================
// 型定義
// ============================================

type PaymentTiming = 'same' | 'next' | 'next2' | 'closing';

interface RewardConfig {
  defaults: RewardSlots;
  shotBaseField?: string | null;
  stockBaseField?: string | null;
  taxRate: number;
  paymentTiming: PaymentTiming;
  closingDay?: number | null;
  companyShare?: CompanyShareConfig;
  /** 自社取り分が無い事業（代理店へ払うだけ）。ダッシュボードに収益の区画を出さない */
  noCompanyShare?: boolean;
}

interface BusinessData {
  id: number;
  version: number;
  businessConfig: {
    projectFields?: ProjectFieldDefinition[];
    rewardConfig?: RewardConfig | null;
  } | null;
}

interface Props {
  entityId: number;
}

const DEFAULT_CONFIG: RewardConfig = {
  defaults: {},
  shotBaseField: null,
  stockBaseField: null,
  taxRate: 10,
  paymentTiming: 'same',
  closingDay: null,
  companyShare: {},
};

const PAYMENT_TIMING_LABELS: Record<PaymentTiming, string> = {
  same: '当月（確定と同じ月）',
  next: '翌月',
  next2: '翌々月',
  closing: '締め日基準',
};

// ============================================
// メインコンポーネント
// ============================================

export function RewardConfigSettings({ entityId }: Props) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isAdmin } = useAuth();
  const [saving, setSaving] = useState(false);
  const [config, setConfig] = useState<RewardConfig>(DEFAULT_CONFIG);

  const { data: businessData, isLoading } = useQuery({
    queryKey: ['business', entityId],
    queryFn: () => apiClient.get<BusinessData>(`/businesses/${entityId}`),
    enabled: !!entityId,
  });

  const { data: statusDefs = [] } = useQuery({
    queryKey: ['status-definitions', entityId],
    queryFn: () => apiClient.get<StatusDefinition[]>(`/businesses/${entityId}/status-definitions`),
    enabled: !!entityId,
  });

  useEffect(() => {
    if (!businessData) return;
    const rc = businessData.businessConfig?.rewardConfig;
    setConfig(rc ? { ...DEFAULT_CONFIG, ...rc } : DEFAULT_CONFIG);
  }, [businessData]);

  const projectFields: ProjectFieldDefinition[] = businessData?.businessConfig?.projectFields ?? [];
  const numberFields = projectFields.filter((f) => f.type === 'number' || f.type === 'formula');

  const updateSlot = (kind: 'shot' | 'stock', side: 'direct' | 'indirect', value: RewardSetting | undefined) => {
    setConfig((prev) => ({
      ...prev,
      defaults: {
        ...prev.defaults,
        [kind]: { ...prev.defaults[kind], [side]: value },
      },
    }));
  };

  const updateCompanyShare = (kind: 'shot' | 'stock', value: RewardSetting | undefined) => {
    setConfig((prev) => ({
      ...prev,
      companyShare: { ...prev.companyShare, [kind]: value },
    }));
  };

  const updateCompanyShareBaseField = (kind: 'shot' | 'stock', field: string | null) => {
    setConfig((prev) => ({
      ...prev,
      companyShare: {
        ...prev.companyShare,
        [kind === 'shot' ? 'shotBaseField' : 'stockBaseField']: field,
      },
    }));
  };

  const toggleCompanyShareStatus = (statusCode: string) => {
    setConfig((prev) => {
      const current = prev.companyShare?.statusFilter ?? [];
      const next = current.includes(statusCode)
        ? current.filter((c) => c !== statusCode)
        : [...current, statusCode];
      return {
        ...prev,
        companyShare: { ...prev.companyShare, statusFilter: next.length > 0 ? next : null },
      };
    });
  };

  const companyShare = config.companyShare ?? {};
  const companyShareStatuses = companyShare.statusFilter ?? [];

  const handleSave = async () => {
    if (!businessData) return;
    setSaving(true);
    try {
      await apiClient.patch(`/businesses/${entityId}`, {
        businessConfig: { rewardConfig: config },
        version: businessData.version,
      });
      queryClient.invalidateQueries({ queryKey: ['business', entityId] });
      toast({ message: '代理店支払手数料設定を保存しました', type: 'success' });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '保存に失敗しました';
      toast({ message: msg, type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) {
    return <div className="text-sm text-muted-foreground py-4">読み込み中...</div>;
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <UnitPriceSettings entityId={entityId} />

      <p className="text-sm text-muted-foreground">
        代理店への報酬の事業デフォルトを設定します。代理店ごと・案件ごとに個別の上書きが可能です。
      </p>

      <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
        <p>
          <strong className="text-foreground">担当代理店</strong>: 案件に紐づく担当代理店へ支払う分。
          通常はこちらに設定します。
        </p>
        <p>
          <strong className="text-foreground">上位代理店</strong>: 担当代理店の上位にある代理店へ支払う分。
          親をたどれる限り<strong className="text-foreground">最上位まで遡り</strong>、
          料率が設定されている段の分を全て合計します。未記入の段は0として素通りします。
        </p>
        <p>
          例: A（上位5%）→ B（担当10%）→ C（未記入）の階層で、案件に C が紐づいている場合は合計15%。
        </p>
        <p>
          ここで設定する事業デフォルトは<strong className="text-foreground">担当代理店にのみ</strong>
          適用されます。上位店の料率は代理店マスタの各代理店側で設定してください
          （階層が深いほど既定料率が段数ぶん積み上がるのを防ぐため）。
        </p>
        <p>
          代理店が紐づいていない案件（自社直営）は手数料が発生せず、売上がそのまま粗利になります。
        </p>
      </div>

      <div className="space-y-4">
        <div>
          <h4 className="text-sm font-medium mb-2">ショット手数料（契約確定時に1回）</h4>
          <div className="pl-2 space-y-1">
            <RewardSettingInput
              label="担当代理店"
              value={config.defaults.shot?.direct}
              onChange={(v) => updateSlot('shot', 'direct', v)}
            />
            <RewardSettingInput
              label="上位代理店"
              value={config.defaults.shot?.indirect}
              onChange={(v) => updateSlot('shot', 'indirect', v)}
            />
          </div>
        </div>

        <div>
          <h4 className="text-sm font-medium mb-2">ストック手数料（契約継続中は毎月）</h4>
          <div className="pl-2 space-y-1">
            <RewardSettingInput
              label="担当代理店"
              value={config.defaults.stock?.direct}
              onChange={(v) => updateSlot('stock', 'direct', v)}
            />
            <RewardSettingInput
              label="上位代理店"
              value={config.defaults.stock?.indirect}
              onChange={(v) => updateSlot('stock', 'indirect', v)}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 pt-2">
          <div>
            <label className="text-sm font-medium block mb-1">ショット手数料の基準金額フィールド</label>
            <select
              className="border rounded px-2 py-1 text-sm w-full"
              value={config.shotBaseField ?? ''}
              onChange={(e) => setConfig((prev) => ({ ...prev, shotBaseField: e.target.value || null }))}
            >
              <option value="">（未設定＝プライマリKPIを使用）</option>
              {numberFields.map((f) => (
                <option key={f.key} value={f.key}>{f.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-medium block mb-1">ストック手数料の基準金額フィールド（月額）</label>
            <select
              className="border rounded px-2 py-1 text-sm w-full"
              value={config.stockBaseField ?? ''}
              onChange={(e) => setConfig((prev) => ({ ...prev, stockBaseField: e.target.value || null }))}
            >
              <option value="">未設定</option>
              {numberFields.map((f) => (
                <option key={f.key} value={f.key}>{f.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium block mb-1">消費税率（%）</label>
            <input
              type="number"
              step="0.1"
              min="0"
              className="border rounded px-2 py-1 text-sm w-full"
              value={config.taxRate}
              onChange={(e) => setConfig((prev) => ({ ...prev, taxRate: Number(e.target.value) }))}
            />
          </div>
          <div>
            <label className="text-sm font-medium block mb-1">支払い対象月</label>
            <select
              className="border rounded px-2 py-1 text-sm w-full"
              value={config.paymentTiming}
              onChange={(e) => setConfig((prev) => ({ ...prev, paymentTiming: e.target.value as PaymentTiming }))}
            >
              {Object.entries(PAYMENT_TIMING_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
        </div>

        {config.paymentTiming === 'closing' && (
          <div>
            <label className="text-sm font-medium block mb-1">締め日（この日までの確定分は当月払い）</label>
            <input
              type="number"
              min="1"
              max="31"
              className="border rounded px-2 py-1 text-sm w-32"
              value={config.closingDay ?? ''}
              onChange={(e) => setConfig((prev) => ({ ...prev, closingDay: e.target.value ? Number(e.target.value) : null }))}
            />
            <span className="text-sm text-muted-foreground ml-2">日締め</span>
          </div>
        )}
      </div>

      {/* ── 自社取り分（レベニューシェア）── */}
      <div className="space-y-4 border-t pt-6">
        <div>
          <h4 className="text-sm font-medium">自社取り分（レベニューシェア）</h4>
          <p className="text-xs text-muted-foreground mt-1">
            取扱高（顧客が支払う総額）のうち、自社の売上になる割合を設定します。
            ダッシュボードの「自社売上」「粗利（自社売上 − 代理店支払手数料）」はこの設定で計算されます。
            案件ごとの個別条件は案件詳細の「報酬」タブで上書きできます。
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            未設定のままだと自社売上は計上されず、ダッシュボードに収益カードは表示されません。
          </p>
          <label className="flex items-start gap-2 mt-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={config.noCompanyShare === true}
              onChange={(e) => setConfig((prev) => ({ ...prev, noCompanyShare: e.target.checked }))}
            />
            <span>
              この事業には自社取り分が無い（代理店へ支払うだけ）
              <span className="block text-xs text-muted-foreground">
                チェックすると、この事業のダッシュボードに「収益（自社売上・粗利）」の区画を出しません。
              </span>
            </span>
          </label>
        </div>

        <div className="pl-2 space-y-1">
          <RewardSettingInput
            label="ショット（1回）"
            value={companyShare.shot}
            onChange={(v) => updateCompanyShare('shot', v)}
            unsetHint="未設定（自社売上に計上しません）"
          />
          <RewardSettingInput
            label="ストック（毎月）"
            value={companyShare.stock}
            onChange={(v) => updateCompanyShare('stock', v)}
            unsetHint="未設定（自社売上に計上しません）"
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium block mb-1">取り分の基準金額フィールド（ショット）</label>
            <select
              className="border rounded px-2 py-1 text-sm w-full"
              value={companyShare.shotBaseField ?? ''}
              onChange={(e) => updateCompanyShareBaseField('shot', e.target.value || null)}
            >
              <option value="">（未設定＝ショット手数料の基準と同じ）</option>
              {numberFields.map((f) => (
                <option key={f.key} value={f.key}>{f.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-medium block mb-1">取り分の基準金額フィールド（ストック）</label>
            <select
              className="border rounded px-2 py-1 text-sm w-full"
              value={companyShare.stockBaseField ?? ''}
              onChange={(e) => updateCompanyShareBaseField('stock', e.target.value || null)}
            >
              <option value="">（未設定＝ストック手数料の基準と同じ）</option>
              {numberFields.map((f) => (
                <option key={f.key} value={f.key}>{f.label}</option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          率（%）で設定する場合、基準フィールドが金額であることを確認してください。
          台数などの数量フィールドを基準にすると、率をかけた結果が金額になりません。
          その場合は固定額（円）を選ぶか、金額フィールドを基準に指定してください。
        </p>

        <div>
          <label className="text-sm font-medium block mb-1">収益の計上対象ステータス</label>
          <div className="rounded-md border border-input bg-background p-3">
            {statusDefs.filter((s) => s.statusIsActive).length === 0 ? (
              <p className="text-sm text-muted-foreground">ステータスが未定義です</p>
            ) : (
              <div className="flex flex-wrap gap-3">
                {statusDefs
                  .filter((s) => s.statusIsActive)
                  .map((s) => (
                    <label
                      key={s.statusCode}
                      className="flex items-center gap-1.5 text-sm cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={companyShareStatuses.includes(s.statusCode)}
                        onChange={() => {
                          if (!isAdmin) return;
                          toggleCompanyShareStatus(s.statusCode);
                        }}
                        disabled={!isAdmin}
                        className="rounded border-input"
                      />
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: s.statusColor ?? '#6b7280' }}
                      />
                      {s.statusLabel}
                    </label>
                  ))}
              </div>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            ダッシュボードの収益セクション（取扱高・自社売上・粗利）と案件一覧の収益列で、
            チェックしたステータスの案件だけを計上します。
            未選択のままだと売上KPI（プライマリKPI）の対象ステータスをそのまま使います。
            この設定は売上KPIカードの数字には影響しません。
          </p>
        </div>
      </div>

      {isAdmin && (
        <Button onClick={handleSave} disabled={saving}>
          {saving ? '保存中...' : '保存'}
        </Button>
      )}
    </div>
  );
}
