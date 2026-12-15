import { hasMyanmar, myanmarNrcPreview, nrcInput } from '../lib/nrc';
import { useT } from '../lib/i18n';

/** NRC input that accepts English (12/BAHANA(N)123456) or Myanmar script (၁၂/ဗဟန(နိုင်)၁၂၃၄၅၆). */
export function NrcInput({ value, onChange, disabled, style }: { value: string; onChange: (v: string) => void; disabled?: boolean; style?: React.CSSProperties }) {
  return <input value={value} disabled={disabled} onChange={(e) => onChange(nrcInput(e.target.value))} style={style} spellCheck={false} />;
}

/** Line under the NRC box: how a Myanmar NRC will be saved, or what format to use. */
export function NrcHint({ value }: { value: string }) {
  const t = useT();
  if (!value || !hasMyanmar(value)) return <span className="small muted">{t('e.g. 12/BAHANA(N)123456 or ၁၂/ဗဟန(နိုင်)၁၂၃၄၅၆')}</span>;
  const en = myanmarNrcPreview(value);
  return en
    ? <span className="small" style={{ color: 'var(--ok)' }}>{t('Will be saved as {nrc}', { nrc: en })}</span>
    : <span className="small" style={{ color: 'var(--warn)' }}>{t('Not complete yet: state/township(type)number, e.g. ၁၂/ဗဟန(နိုင်)၁၂၃၄၅၆')}</span>;
}
