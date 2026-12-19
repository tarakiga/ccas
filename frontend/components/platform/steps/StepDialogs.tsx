'use client'

/**
 * Opens the step dialogs (complete, skip, waiting, send back, reassign and
 * reopen) from anywhere in the shell.
 *
 * Stub: every opener does nothing yet. Task 17 replaces this file in place with
 * the real dialogs, keeping `StepDialogsProvider`, `useStepDialogs`,
 * `StepDialogsContext` and the opener signatures below. After a successful
 * action the dialogs invalidate `['ws', target.workspaceId]`, which refreshes
 * My work, the item page, the bell and the sidebar together.
 *
 * Callers decide which openers to offer with `stepActions` from
 * `lib/platform/permissions`; the dialogs do not check again, and the API's
 * 403, 409 and 422 replies are shown inside them.
 */
import { createContext, useContext, type ReactNode } from 'react'

/** The step instance a dialog acts on, with what the dialog shows about it. */
export interface StepDialogTarget {
  workspaceId: string
  itemId: string
  itemReference: string
  /** The item's branch. */
  branchId: string
  instanceId: string
  stepId: string
  stepKey: string
  stepName: string
  departmentName: string
  ownerName: string | null
  /** The instance's own step definition (its workflow version), not the published workflow's. */
  ownerRoleId: string
  alternateRoleId: string | null
  optional: boolean
  automatic: boolean
  kit: string | null
  /** The instance's lock version, sent back with the action so a stale dialog gets a 409. */
  lockVersion: number
}

export interface StepDialogs {
  /** Complete the step. `onBehalf` when an administrator completes it for the owner (asks for a reason). */
  openComplete(target: StepDialogTarget, options: { onBehalf: boolean }): void
  /** Skip an optional step. */
  openSkip(target: StepDialogTarget): void
  /** `waiting: true` starts waiting on an external party; `false` resumes the step. */
  openWaiting(target: StepDialogTarget, options: { waiting: boolean }): void
  /** Send the step back to the previous owner. */
  openSendBack(target: StepDialogTarget): void
  /** Give the step to someone else. */
  openReassign(target: StepDialogTarget): void
  /** Reopen a finished step. */
  openReopen(target: StepDialogTarget): void
}

const noop: StepDialogs = {
  openComplete: () => undefined,
  openSkip: () => undefined,
  openWaiting: () => undefined,
  openSendBack: () => undefined,
  openReassign: () => undefined,
  openReopen: () => undefined,
}

export const StepDialogsContext = createContext<StepDialogs>(noop)

export function StepDialogsProvider({ children }: { children: ReactNode }) {
  return <StepDialogsContext.Provider value={noop}>{children}</StepDialogsContext.Provider>
}

export function useStepDialogs(): StepDialogs {
  return useContext(StepDialogsContext)
}
