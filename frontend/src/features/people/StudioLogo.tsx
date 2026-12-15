import { useRef, useState } from 'react';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { apiClient, type LinkedStudioOut } from '../../lib/api/client';
import { deptColorHex } from '../departments/deptColors';
import { initials } from '../project/ProjectsPage';

/**
 * Square studio avatar: the studio's logo (set in the Studios menu) when there is one,
 * otherwise its colour with its initials.
 */
export function StudioLogo({
  studio,
  size = 'md',
}: {
  studio: Pick<LinkedStudioOut, 'id' | 'name' | 'color' | 'has_logo' | 'logo_version'>;
  size?: 'sm' | 'md' | 'lg' | 'fill';
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [broken, setBroken] = useState(false);
  useCssVarRef(ref, '--co-swatch', deptColorHex(studio.color));
  const url = broken ? null : apiClient.studioLogoUrl(studio);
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
        <span className="org-co-logo__code">{initials(studio.name)}</span>
      )}
    </span>
  );
}
