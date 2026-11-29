import { useEffect } from 'react';
import { browser } from '../bridge';
import { Spinner } from '../components';
import { elapsedSeconds, entryLabel, formatClock, formatDuration } from '../../business/time-math';
import { api, errorMessage } from './api';
import { useAction, useBiz, useNow } from './shared';

/** A small "timer running" indicator with the live elapsed time and a Stop button. */
export function TimerPill() {
  const biz = useBiz();
  const timer = biz.timer;
  const now = useNow(!!timer);
  const act = useAction();
  // The pill is too small for an error line, so problems are shown as a toast.
  const { error, setError } = act;
  useEffect(() => {
    if (!error) return;
    browser().toast(errorMessage(error));
    setError(null);
  }, [error, setError]);
  if (!timer || timer.startAt == null) return null;

  const stop = async () => {
    const res = await act.run('stop', () => api.stopTimer());
    if (res.ok) {
      biz.setTimer(null);
      browser().toast(`Timer stopped · ${formatDuration(res.value.seconds)} recorded`);
    }
  };
  return (
    <div className="biz-timer-pill" role="status" aria-label="Timer running">
      <span className="biz-rec" aria-hidden="true" />
      <span className="biz-timer-time">{formatClock(elapsedSeconds(timer.startAt, now))}</span>
      <button className="biz-plain biz-ellipsis biz-timer-what" onClick={() => biz.goTab('time')} title="Open Time">
        {entryLabel(timer)}
      </button>
      <button className="wk-btn small" onClick={stop} disabled={!!act.busy}>
        {act.busy ? <Spinner /> : 'Stop'}
      </button>
    </div>
  );
}
