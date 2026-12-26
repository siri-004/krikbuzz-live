import { BallRecord } from '../types';

export function formatBallLabel(ball: BallRecord): string {
  if (ball.isWicket) {
    return ball.totalRuns > 0 ? `${ball.totalRuns}W` : 'W';
  }
  if (ball.extraType === 'wide') {
    return ball.runsExtras === 1 ? 'Wd' : `Wd+${ball.runsExtras - 1}`;
  }
  if (ball.extraType === 'noball') {
    return ball.runsBat > 0 ? `Nb+${ball.runsBat}` : 'Nb';
  }
  if (ball.extraType === 'bye') {
    return `B${ball.runsExtras}`;
  }
  if (ball.extraType === 'legbye') {
    return `Lb${ball.runsExtras}`;
  }
  return String(ball.runsBat);
}

interface BallChipProps {
  ball: BallRecord;
  size?: 'sm' | 'md';
}

export function BallChip({ ball, size = 'md' }: BallChipProps) {
  const label = formatBallLabel(ball);
  let style: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface-alt)',
    color: 'var(--text-primary)',
    border: '1px solid var(--border-subtle)',
  };

  if (ball.isWicket) {
    style = {
      backgroundColor: 'var(--wicket-bg)',
      color: 'var(--wicket-text)',
      border: '1px solid transparent',
    };
  } else if (ball.runsBat === 6) {
    style = {
      backgroundColor: 'var(--boundary-six-bg)',
      color: 'var(--boundary-six-text)',
      border: '1px solid transparent',
    };
  } else if (ball.runsBat === 4) {
    style = {
      backgroundColor: 'var(--boundary-four-bg)',
      color: 'var(--boundary-four-text)',
      border: '1px solid transparent',
    };
  } else if (ball.extraType !== 'none') {
    style = {
      backgroundColor: 'var(--extra-bg)',
      color: 'var(--extra-text)',
      border: '1px solid transparent',
    };
  } else if (ball.runsBat === 0) {
    style = {
      backgroundColor: 'var(--bg-surface-alt)',
      color: 'var(--text-muted)',
      border: '1px solid var(--border-subtle)',
    };
  }

  const sizeClass =
    size === 'sm'
      ? 'min-w-[28px] h-7 px-1.5 text-[11px]'
      : 'min-w-[36px] h-9 px-2 text-xs';

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full font-bold tabular-nums shrink-0 ${sizeClass}`}
      style={style}
      title={
        ball.isWicket
          ? `Wicket (${ball.wicketType ?? 'out'})`
          : ball.extraType !== 'none'
            ? `${ball.extraType} (${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'})`
            : `${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'}`
      }
    >
      {label}
    </span>
  );
}
