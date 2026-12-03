import { useRef, useState } from 'react';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { apiClient, type CompanyOut } from '../../lib/api/client';
import { deptColorHex } from '../departments/deptColors';

/**
 * Square company avatar: the uploaded logo when there is one, otherwise the
 * company colour with its short code.
 */
export function CompanyLogo({
  company,
  projectUuid,
  size = 'md',
}: {
  company: Pick<CompanyOut, 'id' | 'name' | 'short_code' | 'color' | 'logo_file' | 'updated_at'>;
  projectUuid: string | null;
  size?: 'sm' | 'md' | 'lg' | 'fill';
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [broken, setBroken] = useState(false);
  useCssVarRef(ref, '--co-swatch', deptColorHex(company.color));
  const url = broken ? null : apiClient.companyLogoUrl(company, projectUuid);
  return (
    <span
      ref={ref}
      className="org-co-logo"
      data-size={size}
      data-has-logo={url ? 'true' : undefined}
      aria-hidden="true"
    >
      {url ? (
        <img src={url} alt="" loading="lazy" onError={() => setBroken(true)} />
      ) : (
        <span className="org-co-logo__code">{company.short_code.slice(0, 4)}</span>
      )}
    </span>
  );
}
