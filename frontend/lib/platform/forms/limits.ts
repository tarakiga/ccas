/**
 * Field limits shared by the item form and the complete dialog. The API holds
 * the same ones (`backend/app/platform/fields/validate.py`), and checks only
 * values an edit changes, so a value stored before a limit stays editable.
 */

/** The inventory's text limit (§7). */
export const TEXT_MAX = 80
/** The limit for long text. */
export const LONG_TEXT_MAX = 2000
/** Numbers and money are 0 or more. */
export const NUMBER_MIN = 0
