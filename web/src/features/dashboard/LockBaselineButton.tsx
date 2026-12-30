// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/libs/errors';
import { InferonApi } from '@/libs/InferonApi';

/**
 * ITEM-159: lock the current window as the workspace's baseline. The lock is
 * final, so the first click arms and the second confirms.
 */
export const LockBaselineButton = (props: { days: number; offset: number }) => {
  const t = useTranslations('StatementPage');
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lock = async () => {
    if (!armed) {
      setArmed(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await InferonApi.sameOrigin().lockSavingsBaseline(props.days, props.offset);
      router.refresh();
    } catch (cause) {
      setError(errorMessage(cause, t('lock_error')));
      setArmed(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy} onClick={lock}>
          {armed ? t('lock_confirm') : t('lock')}
        </Button>
        {armed && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setArmed(false)}>
            {t('lock_cancel')}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('lock_rule')}</p>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
};
