import type { ProjectFieldDefinition } from '@/types/dynamic-fields';

interface Props {
  projectFields: ProjectFieldDefinition[];
}

/**
 * 型ごとの単価（事業マスタの自動入力の表）をダッシュボードに出す。
 * 見込み・確定の金額がどの単価で計算されているかを、数字の近くで確かめられるようにする。
 * 対象の項目が無い事業では何も出さない。
 */
export function UnitPriceNote({ projectFields }: Props) {
  const autoFillFields = projectFields.filter((f) => f.autoFill);
  if (autoFillFields.length === 0) return null;

  return (
    <div className="rounded-lg border bg-card px-5 py-3 text-sm">
      {autoFillFields.map((field) => {
        const rule = field.autoFill!;
        const source = projectFields.find((f) => f.key === rule.sourceField);
        const options = (source?.options ?? Object.keys(rule.values)).filter(
          (option) => typeof rule.values[option] === 'number',
        );
        return (
          <div key={field.key} className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <span className="text-muted-foreground">
              {field.label}（{source?.label ?? rule.sourceField}ごと・税別）
            </span>
            {options.map((option) => (
              <span key={option}>
                {option}
                <span className="font-semibold ml-2">{rule.values[option].toLocaleString()}円</span>
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}
