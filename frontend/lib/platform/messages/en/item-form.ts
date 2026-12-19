/**
 * The item form (create and edit) and the key date dialog (inventory §6.4 and
 * §7). {item} is the workspace's `item_one`; {keyDate} is the key date
 * field's label, lower-cased.
 */
const itemForm = {
  // Create and edit
  'itemForm.create.title': 'New {item}',
  'itemForm.create.cta': 'Create {item}',
  'itemForm.edit.title': 'Edit {ref}',
  'itemForm.edit.titleLoading': 'Edit {item}',
  'itemForm.edit.cta': 'Save changes',
  'itemForm.sub': 'The fields on this form are set in Admin, under Item fields.',
  'itemForm.edit.foot': 'Every change is recorded in the audit trail with the value before and after.',
  'itemForm.details': '{one} details',
  'itemForm.reference': 'Reference',
  'itemForm.reference.assigned': 'Assigned when you save',
  'itemForm.branch': 'Branch',
  'itemForm.branch.editHint':
    'Set when the {item} is created. Moving it to another branch changes who owns its open steps, so it is not part of this form.',
  'itemForm.keyDate.createHint': 'Step targets can be counted from this date. Later changes are limited and audited.',
  'itemForm.keyDate.editHint': 'Changed with "Update {keyDate}", so that every change is counted and has a reason.',
  'itemForm.keyDate.notSet': 'Not set',
  'itemForm.money': '{label} ({currency})',
  'itemForm.emptyList': 'This list has no options yet. Add them in Admin, Option lists.',

  // Results
  'itemForm.created': '{ref} created. It is at the top of the list, and its first step is with {owner}.',
  'itemForm.createdNoStep': '{ref} created. It is at the top of the list.',
  'itemForm.noChanges': 'No changes to {ref}.',
  'itemForm.saved_one': '{ref} saved. {count} change recorded in the audit trail.',
  'itemForm.saved_other': '{ref} saved. {count} changes recorded in the audit trail.',

  // When the form cannot be used
  'itemForm.loading': 'Loading the form.',
  'itemForm.loadFailed': 'The form could not be loaded. Close this and try again.',
  'itemForm.locked.role': 'Your role cannot use this form.',
  'itemForm.locked.create': 'Creating needs permission level 2 or above.',
  'itemForm.locked.edit': 'Editing needs permission level 2 or above.',
  'itemForm.locked.closed': 'This {item} is no longer open, so it cannot be changed.',
  'itemForm.error.forbidden': 'You can no longer do this. The page has been refreshed.',
  'itemForm.close': 'Close',

  // Update {keyDate}
  'itemForm.keyDate.title': 'Update {keyDate}',
  'itemForm.keyDate.subtitle': '{ref} · currently {date}',
  'itemForm.keyDate.subtitleNotSet': '{ref} · not set yet',
  'itemForm.keyDate.newDate': 'New {keyDate}',
  'itemForm.keyDate.reason': 'Reason for the change',
  'itemForm.keyDate.placeholder': 'For example: the supplier confirmed a later date',
  'itemForm.keyDate.cta': 'Confirm change',
  'itemForm.keyDate.used_one': '{count} change so far.',
  'itemForm.keyDate.used_other': '{count} changes so far.',
  'itemForm.keyDate.left_one': '{count} change left for this {item}.',
  'itemForm.keyDate.left_other': '{count} changes left for this {item}.',
  'itemForm.keyDate.limitReached_one': 'The limit is reached: {count} change so far.',
  'itemForm.keyDate.limitReached_other': 'The limit is reached: {count} changes so far.',
  /** Two sentences of the count notice, in reading order. */
  'itemForm.keyDate.twoParts': '{first} {second}',
  'itemForm.keyDate.unlock':
    'As an administrator you can still make one more change. It needs a reason and is recorded in the audit trail.',
  'itemForm.keyDate.locked':
    'The limit keeps target dates honest. Only an administrator can change the {keyDate} now.',
  'itemForm.keyDate.notAllowed':
    'Only an administrator or the head of a department with a step on this {item} can change the {keyDate}.',
  'itemForm.keyDate.audit': 'The change, your name and your reason are recorded in the audit trail.',
  'itemForm.keyDate.none': 'This workflow has no key date to change.',
  'itemForm.keyDate.done': '{keyDate} for {ref} changed to {date}.',
}

export default itemForm
