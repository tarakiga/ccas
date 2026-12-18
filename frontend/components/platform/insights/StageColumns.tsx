import type { StageLoad } from '@/lib/platform/api/endpoints/insights'
import { t } from '@/lib/platform/messages'

// Bar area height in pixels; the tallest stage fills it.
const BAR_HEIGHT = 140

export interface StageColumnsProps {
  stages: StageLoad[]
  /** The workspace's singular item word, for the sub-heading. */
  itemOne: string
}

/**
 * One column per stage, in workflow order: bar height is the number of steps
 * waiting there, the red part the overdue ones. Every count is written under
 * its bar, so the bars never carry meaning by colour alone.
 */
export function StageColumns({ stages, itemOne }: StageColumnsProps) {
  const max = Math.max(1, ...stages.map((s) => s.waiting))

  return (
    <section aria-labelledby="stages-title" className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="stages-title" className="text-base font-semibold text-slate-900">
            {t('insights.stages.title')}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{t('insights.stages.sub', { item: itemOne })}</p>
        </div>
        <ul aria-label={t('insights.stages.legend')} className="flex flex-wrap gap-4 text-xs text-slate-600">
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-3 rounded-sm bg-[var(--brand,#0066FF)] opacity-60" />
            {t('insights.stages.inside')}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-3 rounded-sm bg-red-600" />
            {t('insights.stages.overdueLegend')}
          </li>
        </ul>
      </div>

      {stages.length === 0 ? (
        <p className="mt-6 text-sm text-slate-600">{t('insights.stages.empty')}</p>
      ) : (
        <ol className="mt-6 grid gap-4" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
          {stages.map((stage) => {
            const total = Math.round((stage.waiting / max) * BAR_HEIGHT)
            const overdue = stage.waiting > 0 ? Math.round((Math.min(stage.overdue, stage.waiting) / stage.waiting) * total) : 0
            const inside = total - overdue
            return (
              <li key={stage.key} className="flex min-w-0 flex-col">
                <div aria-hidden="true" className="flex flex-col justify-end" style={{ height: BAR_HEIGHT }}>
                  <div className="mx-auto flex w-full max-w-16 flex-col gap-0.5">
                    {inside > 0 ? (
                      <div
                        className="rounded-t bg-[var(--brand,#0066FF)] opacity-60"
                        style={{ height: inside }}
                      />
                    ) : null}
                    {overdue > 0 ? (
                      <div className={'bg-red-600 ' + (inside > 0 ? '' : 'rounded-t')} style={{ height: overdue }} />
                    ) : null}
                  </div>
                </div>
                <div className="mt-2 border-t border-slate-200 pt-2 text-center text-sm [overflow-wrap:anywhere]">
                  <p className="font-semibold text-slate-900">{t('insights.stages.waiting', { count: stage.waiting })}</p>
                  <p className={stage.overdue > 0 ? 'font-medium text-red-700' : 'text-slate-600'}>
                    {stage.overdue > 0 ? t('insights.stages.overdue', { count: stage.overdue }) : t('insights.stages.onTime')}
                  </p>
                  <p className="mt-1 font-medium text-slate-900">{stage.name}</p>
                  {stage.department_names.length > 0 ? (
                    <p className="text-xs text-slate-500">{stage.department_names.join(', ')}</p>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
