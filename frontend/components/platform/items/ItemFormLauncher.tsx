'use client'

/**
 * Opens the create and edit item form from anywhere in the shell.
 *
 * Stub: `openItemForm` does nothing yet. Task 18 replaces this file in place
 * with the real form, keeping `ItemFormLauncherProvider`, `useItemFormLauncher`
 * and the `openItemForm(request)` signature.
 */
import { createContext, useContext, type ReactNode } from 'react'

/** The item being edited. Task 18 widens this to the full item. */
export interface ItemFormItem {
  id: string
}

/** `keyDate` opens the "Update {key date name}" dialog (Task 18's KeyDateDialog). */
export type ItemFormRequest =
  | { mode: 'create' }
  | { mode: 'edit'; item: ItemFormItem }
  | { mode: 'keyDate'; item: ItemFormItem }

export interface ItemFormLauncher {
  openItemForm(request: ItemFormRequest): void
}

const noop: ItemFormLauncher = { openItemForm: () => undefined }

export const ItemFormLauncherContext = createContext<ItemFormLauncher>(noop)

export function ItemFormLauncherProvider({ children }: { children: ReactNode }) {
  return <ItemFormLauncherContext.Provider value={noop}>{children}</ItemFormLauncherContext.Provider>
}

export function useItemFormLauncher(): ItemFormLauncher {
  return useContext(ItemFormLauncherContext)
}
