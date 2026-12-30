// SPDX-FileCopyrightText: 2026 Kane Mar
// SPDX-License-Identifier: AGPL-3.0-only

'use client';

import type { RepeatSettings } from '@/libs/InferonApi';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/libs/errors';
import { InferonApi } from '@/libs/InferonApi';
import { FIELD_INPUT } from './formStyles';

/**
 * ITEM-160: the per-workspace window and loop threshold for the repeated-call
 * finding. The server clamps both to their bounds.
 */
export const RepeatPanel = (props: { data: RepeatSettings }) => {
  const t = useTranslations('RoutingPage');
  const router = useRouter();
  const [windowSeconds, setWindowSeconds] = useState(String(props.data.window_seconds));
  const [threshold, setThreshold] = useState(String(props.data.loop_threshold));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canEdit = props.data.role === 'owner';

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const saved = await InferonApi.sameOrigin().updateRepeatSettings({
        window_seconds: Math.max(0, Math.round(Number(windowSeconds) || 0)),
        loop_threshold: Math.max(0, Math.round(Number(threshold) || 0)),
      });
      setWindowSeconds(String(saved.window_seconds));
      setThreshold(String(saved.loop_threshold));
      setSaved(true);
      router.refresh();
    } catch (cause) {
      setError(errorMessage(cause, t('error')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4">
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="
        grid gap-3
        sm:grid-cols-2
      "
      >
        <label className="block text-sm">
          <span className="text-muted-foreground">{t('repeat_window')}</span>
          <input
            className={FIELD_INPUT}
            inputMode="numeric"
            value={windowSeconds}
            disabled={!canEdit}
            onChange={event => setWindowSeconds(event.target.value)}
          />
        </label>
        <label className="block text-sm">
          <span className="text-muted-foreground">{t('repeat_loop')}</span>
          <input
            className={FIELD_INPUT}
            inputMode="numeric"
            value={threshold}
            disabled={!canEdit}
            onChange={event => setThreshold(event.target.value)}
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{t('repeat_hint')}</p>
      {canEdit
        ? (
            <div className="flex items-center gap-3">
              <Button type="submit" size="sm" disabled={busy}>
                {busy ? t('repeat_saving') : t('repeat_save')}
              </Button>
              {saved && <span className="text-sm text-success">{t('repeat_saved')}</span>}
            </div>
          )
        : (
            <p className="text-sm text-muted-foreground">{t('owner_only')}</p>
          )}
    </form>
  );
};
