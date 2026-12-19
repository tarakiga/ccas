'use client'

import { CheckCircle2, Circle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useItemFormLauncher } from '@/components/platform/items/ItemFormLauncher'
import { workspaceBranches } from '@/components/platform/shell/BranchSwitcher'
import { PageHeader } from '@/components/platform/ui/PageHeader'
import { t } from '@/lib/platform/messages'
import { can, isLevel } from '@/lib/platform/permissions'
import { useSession } from '@/lib/platform/session/useSession'

interface ChecklistStep {
  id: string
  done: boolean
  title: string
  sub: string
  action: ReactNode
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-sm text-slate-500">{children}</p>
}

/** The names of the roles whose level may create items, as "A, B or C". */
function creatorRoles(roles: { name: string; level: string }[]): string | null {
  const names = roles.filter((r) => isLevel(r.level) && can(r.level, 'createItem')).map((r) => r.name)
  if (names.length === 0) return null
  return new Intl.ListFormat('en', { type: 'disjunction' }).format(names)
}

/** The Bottlenecks page of a workspace with no items yet (inventory §2.7). */
export function FirstRun() {
  const { organisation, workspace, departments, branches, roles, level } = useSession()
  const { openItemForm } = useItemFormLauncher()
  const isAdmin = can(level, 'admin')
  const adminNote = <Note>{isAdmin ? t('insights.firstRun.doneInAdmin') : t('insights.firstRun.doneByAdministrator')}</Note>
  const creators = creatorRoles(roles)

  const steps: ChecklistStep[] = [
    {
      id: 'setup',
      done: true,
      title: t('insights.firstRun.setup'),
      sub: t('insights.firstRun.setupSub', {
        workspace: workspace.name,
        departments: departments.length,
        branches: workspaceBranches(branches, workspace).length,
      }),
      action: null,
    },
    {
      id: 'invite',
      done: false,
      title: t('insights.firstRun.invite'),
      sub: t('insights.firstRun.inviteSub'),
      action: adminNote,
    },
    {
      id: 'workflow',
      done: false,
      title: t('insights.firstRun.workflow'),
      sub: t('insights.firstRun.workflowSub'),
      action: adminNote,
    },
    {
      id: 'create',
      done: false,
      title: t('insights.firstRun.create', { item: workspace.item_one }),
      sub: t('insights.firstRun.createSub'),
      action: can(level, 'createItem') ? (
        <button
          type="button"
          onClick={() => openItemForm({ mode: 'create' })}
          className="rounded-lg bg-[var(--brand,#0066FF)] px-4 py-2 text-sm font-medium text-[var(--brand-on,#FFFFFF)] hover:bg-[var(--brand-600,#0052CC)] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--brand,#0066FF)]"
        >
          {t('insights.firstRun.newItem', { item: workspace.item_one })}
        </button>
      ) : (
        <Note>
          {creators ? t('insights.firstRun.doneBy', { roles: creators }) : t('insights.firstRun.doneByAnAdministrator')}
        </Note>
      ),
    },
  ]

  const items = workspace.item_label.toLowerCase()

  return (
    <>
      <PageHeader
        title={t('insights.firstRun.title', { name: organisation.display_name })}
        description={t('insights.firstRun.description')}
      />
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <section aria-labelledby="first-run-checklist" className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 id="first-run-checklist" className="text-base font-semibold text-slate-900">
            {t('insights.firstRun.checklist')}
          </h2>
          <ol className="mt-4 space-y-4">
            {steps.map((step) => (
              <li key={step.id} className="flex flex-wrap items-start gap-3 border-b border-slate-100 pb-4 last:border-b-0 last:pb-0">
                {step.done ? (
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                ) : (
                  <Circle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-slate-900">
                    <span className="sr-only">
                      {step.done ? t('insights.firstRun.done') : t('insights.firstRun.todo')}:{' '}
                    </span>
                    <span>{step.title}</span>
                  </p>
                  <p className="mt-1 text-sm text-slate-600">{step.sub}</p>
                </div>
                {step.action ? <div className="shrink-0">{step.action}</div> : null}
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="first-run-preview" className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 id="first-run-preview" className="text-base font-semibold text-slate-900">
            {t('insights.firstRun.preview')}
          </h2>
          <p className="mt-2 text-sm text-slate-600">{t('insights.firstRun.previewSub', { items })}</p>
          <dl className="mt-4 space-y-3 text-sm">
            {(
              [
                ['q1', t('insights.firstRun.q1Sub')],
                ['q2', t('insights.firstRun.q2Sub')],
                ['q3', t('insights.firstRun.q3Sub', { item: workspace.item_one })],
              ] as const
            ).map(([key, sub]) => (
              <div key={key}>
                <dt className="font-medium text-slate-900">{t(`insights.firstRun.${key}`)}</dt>
                <dd className="text-slate-600">{sub}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </>
  )
}
